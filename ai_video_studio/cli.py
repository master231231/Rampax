"""Command-line tools (same engine and library as the GUI).

    python -m ai_video_studio.cli hardware
    python -m ai_video_studio.cli recommend
    python -m ai_video_studio.cli download wan21-t2v-1.3b
    python -m ai_video_studio.cli generate "a red fox running through snow" --model wan21-t2v-1.3b
    python -m ai_video_studio.cli verify wan21-t2v-1.3b       # load model + short test render
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import threading
import time
import uuid


def _fmt_eta(s) -> str:
    if s is None:
        return "--:--"
    s = int(s)
    return f"{s // 3600}:{s // 60 % 60:02d}:{s % 60:02d}" if s >= 3600 else f"{s // 60:02d}:{s % 60:02d}"


def cmd_hardware(_a) -> int:
    from .core.hardware import detect

    r = detect()
    for k, v in r.summary_lines():
        print(f"  {k:18s} {v}")
    for n in r.notes:
        print("  note:", n)
    return 0


def cmd_recommend(_a) -> int:
    from .core.hardware import detect
    from .core.models import companion_i2v, recommend

    hw = detect()
    primary, results = recommend(hw)
    if not primary.usable:
        print("\nNo model is compatible with this computer:")
        for c in results:
            print(f"  {c.model.name:22s} {'; '.join(c.reasons)}")
        return 1
    print(f"\nRecommended: {primary.model.name}  [{primary.memory_mode}, start at {primary.best_resolution}]")
    for r in primary.reasons:
        print("   •", r)
    comp = companion_i2v(primary.model, results)
    if comp:
        print(f"\nFor image-to-video add: {comp.model.name} ({comp.level})")
    print("\nAll models:")
    for c in results:
        print(f"  {c.model.name:22s} {c.level:13s} {'; '.join(c.reasons)[:110]}")
    return 0


def cmd_download(a) -> int:
    from .core.paths import python_exe

    args = [python_exe(), "-m", "ai_video_studio.core.downloader"]
    if a.translator:
        args += ["--translator"]
    else:
        args += ["--llm", a.model] if a.llm else [a.model] + (["--i2v"] if a.i2v else [])
    p = subprocess.Popen(args, stdout=subprocess.PIPE, text=True)
    rc = 1
    for line in p.stdout:  # type: ignore[union-attr]
        e = json.loads(line)
        if e["event"] == "info":
            print(f"Downloading {e['label']} from huggingface.co/{e['repo_id']} ({e['total_bytes'] / 1e9:.1f} GB)")
            print(f"License: {e['license']} — {e['license_url']}")
        elif e["event"] == "progress":
            print(f"\r  {e['bytes'] / 1e9:6.2f} / {e['total_bytes'] / 1e9:.2f} GB  {e['speed'] / 1e6:6.1f} MB/s", end="", flush=True)
        elif e["event"] == "verifying":
            print("\n  verifying files…")
        elif e["event"] == "done":
            print(f"  installed to {e['path']}")
            rc = 0
        elif e["event"] == "error":
            print(f"\nERROR: {e['message']}")
    p.wait()
    return rc


def run_generation(req: dict, quiet: bool = False) -> tuple[bool, dict]:
    """Drive the engine worker process exactly like the GUI does."""
    from .core.models import get_model
    from .engine.client import EngineProcess
    from .library.db import Library

    lib = Library()
    finished = threading.Event()
    outcome: dict = {}

    def on_event(e: dict):
        ev = e.get("event")
        if ev == "status" and not quiet:
            print(f"\n[{e['stage']}] {e['message']}", flush=True)
        elif ev == "started" and not quiet:
            print("plan:", json.dumps(e["plan"]), flush=True)
        elif ev == "progress" and not quiet:
            print(f"\r  step {e['step']}/{e['total']}  elapsed {_fmt_eta(e.get('elapsed'))}  eta {_fmt_eta(e.get('eta'))}",
                  end="", flush=True)
        elif ev in ("done", "error", "cancelled", "exited") and not finished.is_set():
            outcome.update(e)
            finished.set()

    eng = EngineProcess(on_event, name="cli-engine")
    eng.start()
    spec = get_model(req["model_id"])
    lib.add_job(req["job_id"], req, spec.name)
    lib.set_status(req["job_id"], "running")
    eng.send({"cmd": "generate", "request": req})
    try:
        while not finished.wait(0.5):
            pass
    except KeyboardInterrupt:
        print("\ncancelling…")
        eng.send({"cmd": "cancel", "job_id": req["job_id"]})
        finished.wait(60)
    eng.shutdown()
    ev = outcome.get("event")
    if ev == "done":
        lib.complete(req["job_id"], outcome["result"], outcome.get("request"))
        return True, outcome
    lib.set_status(req["job_id"], "cancelled" if ev == "cancelled" else "failed", outcome.get("message"))
    return False, outcome


def cmd_generate(a) -> int:
    from .core.models import get_model
    from .core.settings import Settings
    from .prompt.enhancer import apply_direction, enhance

    s = Settings.load()
    spec = get_model(a.model)
    prompt, negative = a.prompt, a.negative if a.negative is not None else s.default_negative_prompt
    direction = {"camera": a.camera, "lighting": a.lighting}
    if a.enhance:
        res = enhance(a.prompt, direction, llm_id=s.prompt_llm)
        prompt, negative = res["prompt"], res["negative_prompt"]
        print("Enhanced prompt:", prompt)
    else:
        prompt = apply_direction(prompt, direction)
    req = {
        "job_id": uuid.uuid4().hex[:12], "model_id": spec.id, "mode": "i2v" if a.image else "t2v",
        "prompt": prompt, "user_prompt": a.prompt, "negative_prompt": negative, "image_path": a.image or "",
        "aspect": a.aspect, "resolution": a.resolution or "", "seconds": a.seconds,
        "num_frames": a.frames or 0, "steps": a.steps or 0, "guidance": a.guidance or 0.0,
        "seed": a.seed, "memory_mode": a.memory or s.memory_mode, "precision": s.precision,
        "vae_tiling": s.vae_tiling, "crf": s.video_crf, "output_fps": a.fps or 0,
        "upscale_height": a.upscale or 0, "direction": direction,
    }
    t0 = time.time()
    ok, out = run_generation(req)
    if ok:
        r = out["result"]
        print(f"\n\nDONE in {time.time() - t0:.0f}s → {r['video_path']}")
        print(f"   {r['width']}x{r['height']}, {r['num_frames']} frames @ {r['fps']} fps ({r['duration']} s), "
              f"device={r['device']} {r['precision']} {r['memory_mode']}")
        return 0
    print(f"\n\nFAILED: {out.get('event')} {out.get('message', '')}")
    if out.get("trace"):
        print(out["trace"])
    return 1


def cmd_verify(a) -> int:
    """Load the model and render a tiny clip: the installer's final check."""
    from .core.models import get_model

    spec = get_model(a.model)
    res = list(spec.resolutions)[0]
    req = {
        "job_id": "verify-" + uuid.uuid4().hex[:8], "model_id": spec.id, "mode": "t2v",
        "prompt": "A small sailboat drifting on a calm turquoise sea at sunset, gentle waves, cinematic.",
        "user_prompt": "Setup verification clip", "negative_prompt": "blurry, low quality, distorted",
        "resolution": res, "aspect": "16:9" if "16:9" in spec.resolutions[res] else next(iter(spec.resolutions[res])),
        "num_frames": spec.min_frames, "steps": a.steps, "seed": 42,
    }
    ok, out = run_generation(req)
    if ok:
        print(f"\nVerification OK: {out['result']['video_path']}")
        return 0
    print(f"\nVerification FAILED: {out.get('message')}\n{out.get('trace', '')}")
    return 1


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="ai_video_studio.cli")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("hardware").set_defaults(fn=cmd_hardware)
    sub.add_parser("recommend").set_defaults(fn=cmd_recommend)
    d = sub.add_parser("download")
    d.add_argument("model", nargs="?", default="")
    d.add_argument("--i2v", action="store_true")
    d.add_argument("--llm", action="store_true")
    d.add_argument("--translator", action="store_true", help="download the Hebrew → English prompt translator")
    d.set_defaults(fn=cmd_download)
    g = sub.add_parser("generate")
    g.add_argument("prompt")
    g.add_argument("--model", default="wan21-t2v-1.3b")
    g.add_argument("--image", help="reference image for image-to-video")
    g.add_argument("--negative")
    g.add_argument("--aspect", default="16:9")
    g.add_argument("--resolution")
    g.add_argument("--seconds", type=float, default=3.0)
    g.add_argument("--frames", type=int)
    g.add_argument("--steps", type=int)
    g.add_argument("--guidance", type=float)
    g.add_argument("--seed", type=int, default=-1)
    g.add_argument("--fps", type=float, help="output fps (motion-interpolated if above native)")
    g.add_argument("--upscale", type=int, help="upscale output to this height, e.g. 1080")
    g.add_argument("--memory", choices=["auto", "gpu", "model_offload", "sequential_offload", "cpu"])
    g.add_argument("--camera", default="auto")
    g.add_argument("--lighting", default="auto")
    g.add_argument("--enhance", action="store_true", help="expand the prompt with the prompt assistant")
    g.set_defaults(fn=cmd_generate)
    v = sub.add_parser("verify")
    v.add_argument("model")
    v.add_argument("--steps", type=int, default=8)
    v.set_defaults(fn=cmd_verify)
    a = ap.parse_args(argv)
    return a.fn(a)


if __name__ == "__main__":
    sys.exit(main())
