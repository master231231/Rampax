"""Local inference engine built on 🤗 Diffusers + PyTorch.

Runs inside the engine worker process (see worker.py), never in the GUI process, so a crash or
an out-of-memory error can't take the interface down and cancelling can always free memory.

Memory strategies
-----------------
gpu                 everything on the GPU (fastest)
model_offload       components moved to the GPU one at a time (enable_model_cpu_offload)
sequential_offload  layer-by-layer streaming to the GPU (lowest VRAM, slowest)
cpu                 pure CPU inference (bf16 when the CPU has AVX512-BF16/AMX, else fp32)

"Staged" prompt encoding loads only the big text encoder, encodes the prompt, frees it, and then
loads the video transformer + VAE. That keeps peak RAM at roughly max(text encoder, transformer)
instead of their sum, which is what makes 7B-parameter pipelines run on 16 GB machines.
"""
from __future__ import annotations

import gc
import json
import os
import re
import threading
import time
import traceback
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Callable

from ..core import media
from ..core.models import ModelSpec, get_model, is_installed, model_path
from ..i18n import tr

Emit = Callable[[dict], None]


class GenerationCancelled(Exception):
    pass


@dataclass
class GenerationRequest:
    job_id: str
    model_id: str
    prompt: str
    mode: str = "t2v"                  # t2v | i2v
    negative_prompt: str = ""
    image_path: str = ""
    aspect: str = "16:9"
    resolution: str = ""
    width: int = 0
    height: int = 0
    num_frames: int = 0
    seconds: float = 0.0
    output_fps: float = 0.0            # 0 = native
    upscale_height: int = 0            # 0 = none, e.g. 1080
    steps: int = 0
    guidance: float = 0.0
    seed: int = -1
    memory_mode: str = "auto"
    precision: str = "auto"
    vae_tiling: bool = True
    crf: int = 16
    output_dir: str = ""
    user_prompt: str = ""              # the prompt as typed, before direction/enhancement
    direction: dict = field(default_factory=dict)
    direction_pending: bool = False    # apply direction text after translating a Hebrew prompt
    translate: bool = True

    @classmethod
    def from_dict(cls, d: dict) -> "GenerationRequest":
        known = cls.__dataclass_fields__.keys()
        return cls(**{k: v for k, v in d.items() if k in known})

    def resolve(self, spec: ModelSpec) -> None:
        """Fill defaults from the model spec and snap sizes to what the model accepts."""
        if not self.resolution or self.resolution not in spec.resolutions:
            self.resolution = spec.default_resolution
        sizes = spec.resolutions[self.resolution]
        if self.aspect not in sizes:
            self.aspect = next(iter(sizes))
        if not (self.width and self.height):
            self.width, self.height = sizes[self.aspect]
        if not self.num_frames:
            self.num_frames = spec.frames_for_seconds(self.seconds or 3.0)
        a, b = spec.frame_rule
        self.num_frames = max(spec.min_frames, min(spec.max_frames, ((self.num_frames - b) // a) * a + b))
        self.steps = self.steps or spec.default_steps
        self.guidance = self.guidance or spec.default_guidance
        if self.seed is None or self.seed < 0:
            self.seed = int.from_bytes(os.urandom(4), "little") & 0x7FFFFFFF
        if self.mode not in spec.modes:
            raise ValueError(tr("{m} does not support image-to-video.").format(m=spec.name) if self.mode == "i2v" else tr("{m} does not support text-to-video.").format(m=spec.name))
        if self.mode == "i2v" and not (self.image_path and Path(self.image_path).exists()):
            raise ValueError(tr("Image-to-video needs a reference image."))


class ControlState:
    """Thread-safe pause / cancel flags shared with the stdin reader thread."""

    def __init__(self):
        self.cancel = threading.Event()
        self.pause = threading.Event()
        self.job_id: str | None = None

    def checkpoint(self, emit: Emit | None = None) -> float:
        """Raise if cancelled; block while paused. Returns seconds spent paused."""
        if self.cancel.is_set():
            raise GenerationCancelled()
        paused = 0.0
        if self.pause.is_set():
            t0 = time.time()
            if emit:
                emit({"event": "paused", "job_id": self.job_id})
            while self.pause.is_set():
                if self.cancel.is_set():
                    raise GenerationCancelled()
                time.sleep(0.15)
            paused = time.time() - t0
            if emit:
                emit({"event": "resumed", "job_id": self.job_id})
        return paused


def _slug(text: str, n: int = 40) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", text.lower()).strip("-")
    return (s[:n].rstrip("-") or "video")


class Engine:
    def __init__(self, emit: Emit, control: ControlState):
        self.emit = emit
        self.control = control
        self.pipe = None
        self.pipe_key: tuple | None = None
        self._torch = None
        self._embed_cache: dict = {}
        self._mt: dict = {}

    # ------------------------------------------------------------------ environment
    @property
    def torch(self):
        if self._torch is None:
            import torch

            self._torch = torch
            if not torch.cuda.is_available():
                try:
                    import psutil

                    torch.set_num_threads(max(1, psutil.cpu_count(logical=False) or os.cpu_count() or 1))
                except Exception:
                    pass
        return self._torch

    def device_info(self) -> dict:
        t = self.torch
        if t.cuda.is_available():
            p = t.cuda.get_device_properties(0)
            return {"device": "cuda", "name": p.name, "vram_gb": p.total_memory / 1e9,
                    "bf16": t.cuda.is_bf16_supported()}
        if getattr(t.backends, "mps", None) and t.backends.mps.is_available():
            return {"device": "mps", "name": "Apple GPU", "vram_gb": 0, "bf16": True}
        from ..core.hardware import _cpu_bf16

        return {"device": "cpu", "name": "CPU", "vram_gb": 0, "bf16": _cpu_bf16()}

    def _plan(self, spec: ModelSpec, req: GenerationRequest) -> dict:
        """Decide device, dtypes, memory strategy and whether to stage prompt encoding."""
        t = self.torch
        info = self.device_info()
        try:
            import psutil

            ram = psutil.virtual_memory().total / 1e9
        except Exception:
            ram = 16.0
        dev = info["device"]
        mode = req.memory_mode
        if mode == "auto":
            if dev == "cuda":
                v = info["vram_gb"]
                mode = "gpu" if v >= spec.rec_vram_gb else "model_offload" if v >= spec.min_vram_gb else "sequential_offload"
            elif dev == "mps":
                mode = "gpu"
            else:
                mode = "cpu"
        if mode in ("gpu", "model_offload", "sequential_offload") and dev == "cpu":
            mode = "cpu"
        if mode == "cpu":
            dev = "cpu"

        prec = req.precision
        if prec == "auto":
            if dev == "cuda":
                prec = "bf16" if info["bf16"] else "fp16"
            elif dev == "mps":
                prec = "bf16"
            else:
                prec = "bf16" if info["bf16"] else "fp32"
        dtype = {"bf16": t.bfloat16, "fp16": t.float16, "fp32": t.float32}[prec]
        # Text encoders are always loaded in half precision to save memory (fp16 overflows in T5).
        te_dtype = t.bfloat16 if (dev != "cuda" or info["bf16"]) else t.float16
        staged = spec.family in ("wan", "ltx", "cogvideox") and (
            mode in ("cpu", "sequential_offload") or ram < spec.min_ram_gb * 1.6)
        return {"device": dev, "mode": mode, "dtype": dtype, "precision": prec,
                "te_dtype": te_dtype, "staged": staged, "ram_gb": ram, "gpu": info}

    # ------------------------------------------------------------------ loading
    @staticmethod
    def _is_vace(spec: ModelSpec, mode: str) -> bool:
        return mode == "i2v" and spec.extra.get("i2v_pipeline") == "vace"

    def _pipeline_class(self, spec: ModelSpec, mode: str):
        import diffusers as d

        if self._is_vace(spec, mode):
            return d.WanVACEPipeline

        table = {
            ("wan", "t2v"): d.WanPipeline, ("wan", "i2v"): d.WanImageToVideoPipeline,
            ("ltx", "t2v"): d.LTXPipeline, ("ltx", "i2v"): d.LTXImageToVideoPipeline,
            ("cogvideox", "t2v"): d.CogVideoXPipeline, ("cogvideox", "i2v"): d.CogVideoXImageToVideoPipeline,
            ("hunyuan", "t2v"): d.HunyuanVideoPipeline,
        }
        return table[(spec.family, mode)]

    def _weights_path(self, spec: ModelSpec, mode: str) -> Path:
        i2v_sep = mode == "i2v" and bool(spec.i2v_repo_id)
        if not is_installed(spec.id, i2v=i2v_sep):
            raise RuntimeError(tr("{m} is not installed. Open the Models page to download it.").format(
                m=spec.name + (tr(" (image-to-video weights)") if i2v_sep else "")))
        return model_path(spec.id, i2v=i2v_sep)

    def unload(self) -> None:
        self.pipe = None
        self.pipe_key = None
        gc.collect()
        t = self._torch
        if t is not None and t.cuda.is_available():
            t.cuda.empty_cache()

    def _status(self, req: GenerationRequest, stage: str, message: str) -> None:
        self.emit({"event": "status", "job_id": req.job_id, "stage": stage, "message": message})

    def _encode_staged(self, spec: ModelSpec, req: GenerationRequest, plan: dict, path: Path, cls) -> dict:
        key = (spec.id, req.mode, req.prompt, req.negative_prompt, req.guidance > 1.0)
        if key in self._embed_cache:
            return self._embed_cache[key]
        # Free the resident transformer first so encoder + transformer never coexist in RAM.
        if plan["mode"] == "cpu" or plan["ram_gb"] < 24:
            self.unload()
        self._status(req, "encoding", tr("Loading text encoder…"))
        t = self.torch
        skip = {"transformer": None, "vae": None}
        if spec.family == "wan":
            skip["transformer_2"] = None
            if req.mode == "i2v" and not self._is_vace(spec, req.mode):
                skip.update({"image_encoder": None})
        if self._is_vace(spec, req.mode):
            # VACE shares the umT5 text encoder with the base model: encode with the base folder.
            import diffusers

            cls, path = diffusers.WanPipeline, model_path(spec.id)
        t0 = time.time()
        enc = cls.from_pretrained(str(path), torch_dtype=plan["te_dtype"], **skip)
        self.control.checkpoint(self.emit)
        te_device = "cpu"
        if plan["device"] == "cuda" and plan["gpu"]["vram_gb"] >= 14:
            te_device = "cuda"
        enc.text_encoder.to(te_device)
        self._status(req, "encoding", tr("Encoding prompt on {d}… (encoder loaded in {t:.0f}s)").format(d=te_device.upper(), t=time.time() - t0))
        cfg = req.guidance > 1.0
        with t.inference_mode():
            kw = dict(prompt=req.prompt, do_classifier_free_guidance=cfg, device=te_device, dtype=plan["te_dtype"])
            if spec.supports_negative:
                kw["negative_prompt"] = req.negative_prompt or ""
            out = enc.encode_prompt(**kw)
        if spec.family == "ltx":
            pe, pm, ne, nm = out
            res = {"prompt_embeds": pe, "prompt_attention_mask": pm,
                   "negative_prompt_embeds": ne, "negative_prompt_attention_mask": nm}
        else:
            pe, ne = out
            res = {"prompt_embeds": pe, "negative_prompt_embeds": ne}
        res = {k: (v.to("cpu") if v is not None else None) for k, v in res.items()}
        del enc, out
        gc.collect()
        if t.cuda.is_available():
            t.cuda.empty_cache()
        self._embed_cache = {key: res}   # keep only the latest (retries / re-renders are instant)
        return res

    def _load(self, spec: ModelSpec, req: GenerationRequest, plan: dict, path: Path, cls):
        key = (spec.id, req.mode, plan["mode"], plan["precision"], plan["staged"], req.resolution if spec.family == "wan" else "")
        if self.pipe is not None and self.pipe_key == key:
            return self.pipe
        self.unload()
        t = self.torch
        self._status(req, "loading", tr("Loading {m} ({p}, {mode})…").format(m=spec.name, p=plan['precision'], mode=tr(plan['mode'].replace('_', ' '))))
        t0 = time.time()
        kwargs = {"torch_dtype": plan["dtype"]}
        if plan["staged"]:
            kwargs.update({"text_encoder": None, "tokenizer": None})
        if spec.family == "wan":
            from diffusers import AutoencoderKLWan

            base = model_path(spec.id) if self._is_vace(spec, req.mode) else path
            # Wan's VAE is recommended in fp32 for clean decoding.
            kwargs["vae"] = AutoencoderKLWan.from_pretrained(str(base), subfolder="vae", torch_dtype=t.float32)
            if self._is_vace(spec, req.mode) and not plan["staged"]:
                from transformers import AutoTokenizer, UMT5EncoderModel

                kwargs["tokenizer"] = AutoTokenizer.from_pretrained(str(base), subfolder="tokenizer")
                kwargs["text_encoder"] = UMT5EncoderModel.from_pretrained(str(base), subfolder="text_encoder",
                                                                          torch_dtype=plan["te_dtype"])
        pipe = cls.from_pretrained(str(path), **kwargs)
        if spec.family == "wan":
            from diffusers import UniPCMultistepScheduler

            fs = spec.extra.get("flow_shift", {}).get(req.resolution, 3.0)
            pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config, flow_shift=fs)
        if req.vae_tiling and hasattr(pipe, "vae") and hasattr(pipe.vae, "enable_tiling"):
            try:
                pipe.vae.enable_tiling()
            except Exception:
                pass
        mode = plan["mode"]
        if mode == "gpu":
            pipe.to(plan["device"])
        elif mode == "model_offload":
            pipe.enable_model_cpu_offload()
        elif mode == "sequential_offload":
            pipe.enable_sequential_cpu_offload()
        else:
            pipe.to("cpu")
        pipe.set_progress_bar_config(disable=True)
        self.pipe, self.pipe_key = pipe, key
        self._status(req, "loading", tr("Model ready in {t:.0f}s").format(t=time.time() - t0))
        return pipe

    # ------------------------------------------------------------------ generation
    def _prepare_image(self, req: GenerationRequest):
        from PIL import Image, ImageOps

        img = ImageOps.exif_transpose(Image.open(req.image_path)).convert("RGB")
        return ImageOps.fit(img, (req.width, req.height), Image.LANCZOS, centering=(0.5, 0.5))

    def _translate(self, req: GenerationRequest) -> None:
        from ..prompt.enhancer import apply_direction
        from ..prompt.translate import has_hebrew, translate_he_en, translator_installed

        if req.translate and (has_hebrew(req.prompt) or has_hebrew(req.negative_prompt)):
            if translator_installed():
                self._status(req, "translating", tr("Translating the prompt from Hebrew to English…"))
                req.prompt = translate_he_en(req.prompt, self._mt)
                req.negative_prompt = translate_he_en(req.negative_prompt, self._mt)
                self.emit({"event": "log", "job_id": req.job_id, "message": "translated: " + req.prompt})
            else:
                self._status(req, "translating", tr("Hebrew translator not installed: the prompt is sent in Hebrew "
                                                    "(lower quality). Install it on the Models page."))
        if req.direction_pending:
            req.prompt = apply_direction(req.prompt, req.direction or {})
            req.direction_pending = False

    def generate(self, req: GenerationRequest) -> dict:
        spec = get_model(req.model_id)
        req.resolve(spec)
        self._translate(req)
        t = self.torch
        plan = self._plan(spec, req)
        path = self._weights_path(spec, req.mode)
        cls = self._pipeline_class(spec, req.mode)
        started = time.time()
        self.emit({"event": "started", "job_id": req.job_id, "plan": {
            "device": plan["device"], "memory_mode": plan["mode"], "precision": plan["precision"],
            "staged": plan["staged"], "width": req.width, "height": req.height,
            "num_frames": req.num_frames, "steps": req.steps, "seed": req.seed}})

        embeds = None
        if plan["staged"]:
            if self.pipe_key and self.pipe_key[4] is False:
                self.unload()
            embeds = self._encode_staged(spec, req, plan, path, cls)
        self.control.checkpoint(self.emit)
        pipe = self._load(spec, req, plan, path, cls)
        self.control.checkpoint(self.emit)

        exec_device = "cuda" if plan["device"] == "cuda" else plan["device"]
        gen = t.Generator(device="cpu").manual_seed(int(req.seed))
        kw: dict = dict(height=req.height, width=req.width, num_frames=req.num_frames,
                        num_inference_steps=req.steps, guidance_scale=req.guidance,
                        generator=gen, output_type="np")
        if embeds is not None:
            for k, v in embeds.items():
                if v is not None:
                    kw[k] = v.to(exec_device, dtype=plan["dtype"]) if v.is_floating_point() else v.to(exec_device)
        else:
            kw["prompt"] = req.prompt
            if spec.supports_negative:
                kw["negative_prompt"] = req.negative_prompt or None
        if req.mode == "i2v" and self._is_vace(spec, req.mode):
            # First-frame-to-video: frame 0 is the reference image (kept), the rest are generated.
            from PIL import Image

            img = self._prepare_image(req)
            gray = Image.new("RGB", (req.width, req.height), (128, 128, 128))
            kw["video"] = [img] + [gray] * (req.num_frames - 1)
            kw["mask"] = [Image.new("L", (req.width, req.height), 0)] + \
                         [Image.new("L", (req.width, req.height), 255)] * (req.num_frames - 1)
        elif req.mode == "i2v":
            kw["image"] = self._prepare_image(req)
        if spec.family == "ltx":
            kw.update(frame_rate=spec.native_fps, decode_timestep=spec.extra["decode_timestep"],
                      decode_noise_scale=spec.extra["decode_noise_scale"])
        elif spec.family == "cogvideox":
            kw.update(use_dynamic_cfg=True)

        total = req.steps
        state = {"t0": time.time(), "paused": 0.0}
        self._status(req, "denoising", tr("Generating {n} frames at {w}×{h}…").format(n=req.num_frames, w=req.width, h=req.height))
        self.emit({"event": "progress", "job_id": req.job_id, "step": 0, "total": total, "eta": None})

        def on_step(_pipe, i, _t, cb_kwargs):
            state["paused"] += self.control.checkpoint(self.emit)
            done = i + 1
            elapsed = time.time() - state["t0"] - state["paused"]
            eta = elapsed / done * (total - done)
            self.emit({"event": "progress", "job_id": req.job_id, "step": done, "total": total,
                       "eta": eta, "elapsed": elapsed})
            if done >= total:
                self._status(req, "decoding", tr("Decoding frames with the VAE…"))
            return cb_kwargs

        kw["callback_on_step_end"] = on_step
        try:
            with t.inference_mode():
                out = pipe(**kw)
        except t.cuda.OutOfMemoryError as e:  # type: ignore[attr-defined]
            self.unload()
            raise RuntimeError(tr("Out of GPU memory. Lower the resolution or duration, or set Memory mode "
                                  "to 'Sequential offload' in Settings.")) from e
        frames = out.frames[0]
        self.control.checkpoint(self.emit)

        self._status(req, "encoding_video", tr("Encoding MP4 with FFmpeg…"))
        from ..core.paths import generated_dir

        out_dir = Path(req.output_dir) if req.output_dir else generated_dir()
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        # Hebrew text can't make an ASCII file name; fall back to the (translated) English prompt.
        name_src = req.user_prompt if _slug(req.user_prompt or "") != "video" else req.prompt
        base = f"{stamp}_{_slug(name_src)}_{req.seed}"
        video = out_dir / f"{base}.mp4"
        target_fps = req.output_fps if req.output_fps and req.output_fps > spec.native_fps else None
        media.write_mp4(frames, video, fps=spec.native_fps, crf=req.crf, target_fps=target_fps,
                        upscale_height=req.upscale_height or None)
        thumb = media.write_thumbnail(frames, out_dir / ".thumbnails" / f"{base}.jpg")
        took = time.time() - started
        fps_out = target_fps or spec.native_fps
        result = {
            "video_path": str(video), "thumbnail_path": str(thumb), "seconds_taken": round(took, 1),
            "width": req.width, "height": req.height, "num_frames": req.num_frames,
            "native_fps": spec.native_fps, "fps": fps_out,
            "duration": round(req.num_frames / spec.native_fps, 2),
            "device": plan["device"], "memory_mode": plan["mode"], "precision": plan["precision"],
            "upscaled_to": req.upscale_height or None, "model_name": spec.name,
        }
        sidecar = {"request": asdict(req), "result": result, "created": datetime.now().isoformat(timespec="seconds")}
        video.with_suffix(".json").write_text(json.dumps(sidecar, indent=2), encoding="utf-8")
        return result


def format_exc(e: BaseException) -> str:
    return "".join(traceback.format_exception(type(e), e, e.__traceback__))[-4000:]
