"""Registry of supported open-weight video models, their capabilities and hardware needs,
plus the recommendation logic that maps a HardwareReport to the best compatible model.

Adding a model = adding one ModelSpec here (plus, if it is a new family, a small adapter in
engine/pipelines.py). The GUI only exposes the controls a spec says the model supports.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

from ..i18n import tr
from .hardware import HardwareReport

ASPECTS = ["16:9", "9:16", "1:1", "3:2"]


@dataclass(frozen=True)
class ModelSpec:
    id: str
    name: str
    family: str                       # wan | ltx | cogvideox | hunyuan
    repo_id: str                      # official Hugging Face repository
    description: str
    license_name: str
    license_url: str
    download_gb: float
    params: str
    modes: tuple[str, ...]            # ("t2v",) / ("t2v", "i2v")
    native_fps: int
    frame_rule: tuple[int, int]       # frames must be k*a + b  (e.g. (4, 1) => 4k+1)
    max_frames: int
    min_frames: int
    resolutions: dict                 # label -> {aspect: (w, h)}
    default_resolution: str
    default_steps: int
    default_guidance: float
    guidance_range: tuple[float, float]
    steps_range: tuple[int, int] = (4, 80)
    supports_negative: bool = True
    min_vram_gb: float = 8.0          # with CPU offload
    rec_vram_gb: float = 16.0         # fully on GPU at default resolution
    min_ram_gb: float = 16.0
    cpu_feasible: bool = False        # small enough to run (slowly) on CPU
    allow_patterns: tuple[str, ...] = ("model_index.json", "scheduler/*", "text_encoder/*",
                                       "tokenizer/*", "transformer/*", "vae/*")
    i2v_repo_id: str = ""             # separate repo for image-to-video, if any
    i2v_allow_patterns: tuple[str, ...] = ()
    extra: dict = field(default_factory=dict)
    quality: int = 3                  # 1..5 subjective ranking for recommendation
    speed: int = 3                    # 1..5 (5 = fastest)

    def frames_for_seconds(self, seconds: float) -> int:
        a, b = self.frame_rule
        target = max(self.min_frames, min(self.max_frames, round(seconds * self.native_fps)))
        k = max(0, round((target - b) / a))
        n = k * a + b
        while n > self.max_frames:
            n -= a
        while n < self.min_frames:
            n += a
        return n

    def max_seconds(self) -> float:
        return self.max_frames / self.native_fps

    def aspects(self) -> list[str]:
        out = []
        for res in self.resolutions.values():
            for a in res:
                if a not in out:
                    out.append(a)
        return [a for a in ASPECTS if a in out]


WAN_NEG_NOTE = "Wan models respond strongly to negative prompts."

MODELS: list[ModelSpec] = [
    ModelSpec(
        id="wan21-t2v-1.3b",
        name="Wan 2.1 T2V 1.3B",
        family="wan",
        repo_id="Wan-AI/Wan2.1-T2V-1.3B-Diffusers",
        description="Compact text-to-video model from Alibaba's Wan team. Very good motion and "
                    "prompt following for its size; runs on 8 GB GPUs with offloading and is the "
                    "only high-quality model practical on CPU-only machines. Image-to-video is added "
                    "with the official Wan 2.1 VACE 1.3B weights (+7 GB, first-frame animation).",
        license_name="Apache 2.0",
        license_url="https://huggingface.co/Wan-AI/Wan2.1-T2V-1.3B-Diffusers",
        download_gb=28.9, params="1.3B (+5.7B umT5 text encoder)",
        modes=("t2v", "i2v"), native_fps=16, frame_rule=(4, 1), max_frames=81, min_frames=9,
        resolutions={
            "Draft": {"16:9": (480, 272), "9:16": (272, 480), "1:1": (352, 352)},
            "480p": {"16:9": (832, 480), "9:16": (480, 832), "1:1": (624, 624)},
            "720p (experimental)": {"16:9": (1280, 720), "9:16": (720, 1280), "1:1": (960, 960)},
        },
        default_resolution="480p", default_steps=30, default_guidance=5.0, guidance_range=(1.0, 10.0),
        min_vram_gb=8.0, rec_vram_gb=12.0, min_ram_gb=12.0, cpu_feasible=True,
        i2v_repo_id="Wan-AI/Wan2.1-VACE-1.3B-diffusers",
        i2v_allow_patterns=("model_index.json", "scheduler/*", "transformer/*"),
        extra={"flow_shift": {"Draft": 3.0, "480p": 3.0, "720p (experimental)": 5.0},
               "i2v_pipeline": "vace", "i2v_download_gb": 7.1},
        quality=3, speed=4,
    ),
    ModelSpec(
        id="wan22-ti2v-5b",
        name="Wan 2.2 TI2V 5B",
        family="wan",
        repo_id="Wan-AI/Wan2.2-TI2V-5B-Diffusers",
        description="Wan 2.2 hybrid text+image-to-video model. Native 720p at 24 fps with a "
                    "high-compression VAE; cinematic lighting and camera language. Best quality "
                    "per GB of VRAM for consumer GPUs (RTX 4090/3090 class).",
        license_name="Apache 2.0",
        license_url="https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B-Diffusers",
        download_gb=34.2, params="5B (+5.7B umT5 text encoder)",
        modes=("t2v", "i2v"), native_fps=24, frame_rule=(4, 1), max_frames=121, min_frames=9,
        resolutions={
            "480p": {"16:9": (832, 480), "9:16": (480, 832), "1:1": (640, 640)},
            "720p": {"16:9": (1280, 704), "9:16": (704, 1280), "1:1": (960, 960)},
        },
        default_resolution="720p", default_steps=40, default_guidance=5.0, guidance_range=(1.0, 10.0),
        min_vram_gb=16.0, rec_vram_gb=24.0, min_ram_gb=24.0,
        extra={"flow_shift": {"480p": 5.0, "720p": 5.0}, "vae_fp32": True},
        quality=4, speed=3,
    ),
    ModelSpec(
        id="ltx-video",
        name="LTX-Video 2B",
        family="ltx",
        repo_id="Lightricks/LTX-Video",
        description="Lightricks' real-time DiT video model. Fastest model here; strong "
                    "image-to-video that preserves the reference image well. Good partner for "
                    "Wan 2.1 1.3B on 8–16 GB GPUs.",
        license_name="LTX-Video Open Weights License",
        license_url="https://huggingface.co/Lightricks/LTX-Video/blob/main/LICENSE",
        download_gb=28.4, params="2B (+4.7B T5-XXL text encoder)",
        modes=("t2v", "i2v"), native_fps=24, frame_rule=(8, 1), max_frames=161, min_frames=9,
        resolutions={
            "Draft": {"16:9": (512, 288), "9:16": (288, 512), "1:1": (384, 384)},
            "480p": {"16:9": (704, 480), "9:16": (480, 704), "1:1": (512, 512)},
            "720p": {"16:9": (1216, 704), "9:16": (704, 1216), "1:1": (768, 768)},
        },
        default_resolution="480p", default_steps=40, default_guidance=3.0, guidance_range=(1.0, 6.0),
        min_vram_gb=8.0, rec_vram_gb=16.0, min_ram_gb=16.0, cpu_feasible=True,
        extra={"decode_timestep": 0.03, "decode_noise_scale": 0.025},
        quality=2, speed=5,
    ),
    ModelSpec(
        id="cogvideox-5b",
        name="CogVideoX 5B",
        family="cogvideox",
        repo_id="THUDM/CogVideoX-5b",
        description="Zhipu AI's CogVideoX. Stable, coherent 6-second clips at 720×480 / 8 fps. "
                    "Fixed resolution and length; separate image-to-video checkpoint.",
        license_name="CogVideoX License",
        license_url="https://huggingface.co/THUDM/CogVideoX-5b/blob/main/LICENSE",
        download_gb=21.5, params="5B (+4.7B T5-XXL text encoder)",
        modes=("t2v", "i2v"), native_fps=8, frame_rule=(48, 1), max_frames=49, min_frames=49,
        resolutions={"480p": {"3:2": (720, 480)}},
        default_resolution="480p", default_steps=50, default_guidance=6.0, guidance_range=(1.0, 10.0),
        min_vram_gb=10.0, rec_vram_gb=24.0, min_ram_gb=24.0,
        i2v_repo_id="THUDM/CogVideoX-5b-I2V",
        quality=3, speed=2,
    ),
    ModelSpec(
        id="hunyuanvideo",
        name="HunyuanVideo 13B",
        family="hunyuan",
        repo_id="hunyuanvideo-community/HunyuanVideo",
        description="Tencent's 13B video model. Highest realism and cinematic quality of the "
                    "open models listed, but needs a workstation GPU (48 GB+ recommended).",
        license_name="Tencent Hunyuan Community License (not licensed in the EU, UK, South Korea)",
        license_url="https://huggingface.co/tencent/HunyuanVideo/blob/main/LICENSE",
        download_gb=41.9, params="13B (+Llava-Llama-3 8B text encoder)",
        modes=("t2v",), native_fps=24, frame_rule=(4, 1), max_frames=129, min_frames=9,
        resolutions={
            "540p": {"16:9": (960, 544), "9:16": (544, 960), "1:1": (720, 720)},
            "720p": {"16:9": (1280, 720), "9:16": (720, 1280), "1:1": (960, 960)},
        },
        default_resolution="540p", default_steps=30, default_guidance=6.0, guidance_range=(1.0, 10.0),
        supports_negative=False,
        allow_patterns=("model_index.json", "scheduler/*", "text_encoder/*", "text_encoder_2/*",
                        "tokenizer/*", "tokenizer_2/*", "transformer/*", "vae/*"),
        min_vram_gb=24.0, rec_vram_gb=60.0, min_ram_gb=48.0,
        quality=5, speed=1,
    ),
]

PROMPT_LLMS = [
    {
        "id": "qwen2.5-1.5b-instruct",
        "name": "Qwen2.5 1.5B Instruct",
        "repo_id": "Qwen/Qwen2.5-1.5B-Instruct",
        "download_gb": 3.1,
        "license_name": "Apache 2.0",
        "license_url": "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct",
        "allow_patterns": ("*.json", "*.safetensors", "merges.txt", "vocab.json", "tokenizer*"),
        "description": "Small local language model used to rewrite prompts. Runs on CPU in seconds.",
    },
]

_BY_ID = {m.id: m for m in MODELS}


def get_model(model_id: str) -> ModelSpec:
    return _BY_ID[model_id]


def get_llm(llm_id: str) -> dict | None:
    return next((l for l in PROMPT_LLMS if l["id"] == llm_id), None)


def model_path(model_id: str, i2v: bool = False) -> Path:
    from .paths import models_dir

    return models_dir() / (f"{model_id}-i2v" if i2v else model_id)


def _marker(p: Path) -> Path:
    return p / ".aivs_complete.json"


def is_installed(model_id: str, i2v: bool = False) -> bool:
    return _marker(model_path(model_id, i2v)).exists()


def installed_modes(spec: ModelSpec) -> list[str]:
    """Which modes of a model are usable right now (weights present)."""
    if not is_installed(spec.id):
        return []
    modes = [m for m in spec.modes if m == "t2v" or not spec.i2v_repo_id]
    if "i2v" in spec.modes and spec.i2v_repo_id and is_installed(spec.id, i2v=True):
        modes.append("i2v")
    return modes


def mark_installed(model_id: str, info: dict, i2v: bool = False) -> None:
    p = model_path(model_id, i2v)
    _marker(p).write_text(json.dumps(info, indent=2), encoding="utf-8")


# --------------------------------------------------------------------------------------
# Compatibility & recommendation
# --------------------------------------------------------------------------------------

@dataclass
class Compatibility:
    model: ModelSpec
    level: str                 # recommended | good | limited | slow | incompatible
    memory_mode: str           # gpu | model_offload | sequential_offload | cpu
    reasons: list[str]
    best_resolution: str
    score: float = 0.0

    @property
    def usable(self) -> bool:
        return self.level != "incompatible"


def assess(spec: ModelSpec, hw: HardwareReport) -> Compatibility:
    reasons: list[str] = []
    vram = hw.vram_gb
    accel = hw.accelerator
    ram = hw.ram_gb
    res = spec.default_resolution
    if accel in ("cuda", "rocm"):
        if vram >= spec.rec_vram_gb:
            level, mode = "good", "gpu"
            reasons.append(tr("{v:.0f} GB VRAM ≥ {r:.0f} GB recommended: runs fully on GPU.").format(v=vram, r=spec.rec_vram_gb))
        elif vram >= spec.min_vram_gb:
            level, mode = "good", "model_offload"
            reasons.append(tr("{v:.0f} GB VRAM: runs with model CPU offload (slightly slower).").format(v=vram))
            if ram < spec.min_ram_gb:
                reasons.append(tr("System RAM {a:.0f} GB is below {b:.0f} GB; text encoding will be staged.").format(a=ram, b=spec.min_ram_gb))
        elif vram >= spec.min_vram_gb * 0.6:
            level, mode = "limited", "sequential_offload"
            reasons.append(tr("{v:.0f} GB VRAM is below the {m:.0f} GB minimum; sequential offload works but is much slower.").format(v=vram, m=spec.min_vram_gb))
            lower = list(spec.resolutions)[0]
            res = lower
        elif spec.cpu_feasible and ram >= spec.min_ram_gb:
            level, mode = "slow", "cpu"
            res = list(spec.resolutions)[0]
            reasons.append(tr("The GPU's {v:.0f} GB VRAM is too small for this model, so it runs on the CPU instead (slow: minutes per short draft clip).").format(v=vram))
        else:
            return Compatibility(spec, "incompatible", "cpu",
                                 [tr("Needs at least {m:.0f} GB VRAM; this GPU has {v:.0f} GB.").format(m=spec.min_vram_gb, v=vram)], res)
    elif accel == "mps":
        mem = vram  # unified memory available to Metal
        if mem >= spec.rec_vram_gb + 8:
            level, mode = "good", "gpu"
            reasons.append(tr("Apple Silicon with ~{m:.0f} GB GPU-addressable memory.").format(m=mem))
        elif mem >= spec.min_vram_gb and spec.cpu_feasible:
            level, mode = "limited", "gpu"
            reasons.append(tr("Fits in unified memory at reduced resolution; expect long render times."))
            res = list(spec.resolutions)[0]
        else:
            return Compatibility(spec, "incompatible", "cpu",
                                 [tr("Not enough unified memory ({m:.0f} GB usable) for this model.").format(m=mem)], res)
    else:
        if not spec.cpu_feasible:
            return Compatibility(spec, "incompatible", "cpu",
                                 [tr("No supported GPU detected and this model is too large for CPU inference.")], res)
        if ram < spec.min_ram_gb:
            return Compatibility(spec, "incompatible", "cpu",
                                 [tr("CPU inference needs at least {m:.0f} GB RAM; {r:.0f} GB present.").format(m=spec.min_ram_gb, r=ram)], res)
        level, mode = "slow", "cpu"
        res = list(spec.resolutions)[0]
        reasons.append(tr("No usable GPU: runs on CPU. A short draft clip takes many minutes; 480p clips can take hours."))
        if hw.cpu_bf16:
            reasons.append(tr("CPU supports BF16/AMX, which roughly doubles CPU throughput."))

    if not is_installed(spec.id) and hw.disk_free_gb and hw.disk_free_gb < spec.download_gb + 5:
        reasons.append(tr("Hardware fits, but the download needs ~{d:.0f} GB of disk and only {f:.0f} GB is free.").format(d=spec.download_gb, f=hw.disk_free_gb))
        return Compatibility(spec, "incompatible", mode, reasons, res)
    level_score = {"good": 3, "limited": 1.5, "slow": 1}[level]
    score = level_score * 10 + spec.quality * 2 + spec.speed
    if mode == "gpu" and accel != "mps":
        score += spec.quality * 2   # plenty of VRAM: weight quality over speed
    return Compatibility(spec, level, mode, reasons, res, score)


def recommend(hw: HardwareReport) -> tuple[Compatibility, list[Compatibility]]:
    """Return (primary recommendation, all assessments sorted best first)."""
    results = sorted((assess(m, hw) for m in MODELS), key=lambda c: (c.usable, c.score), reverse=True)
    usable = [c for c in results if c.usable]
    if not usable:
        return results[0], results
    primary = usable[0]
    primary.level = "recommended"
    primary.reasons.insert(0, _why(primary, hw))
    return primary, results


def _why(c: Compatibility, hw: HardwareReport) -> str:
    m = c.model
    if hw.accelerator == "cpu":
        return tr("{m} is the highest-quality open video model small enough to run on this computer without a GPU.").format(m=m.name)
    return tr("{m} gives the best balance of visual quality, realistic motion and speed that fits in {v:.0f} GB of GPU memory.").format(m=m.name, v=hw.vram_gb)


def companion_i2v(primary: ModelSpec, all_results: list[Compatibility]) -> Compatibility | None:
    """If the primary model cannot do image-to-video, suggest a compatible one that can."""
    if "i2v" in primary.modes:
        return None
    for c in all_results:
        if c.usable and "i2v" in c.model.modes and c.model.id != primary.id:
            return c
    return None
