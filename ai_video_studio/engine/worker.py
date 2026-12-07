"""Engine worker process.

The GUI starts this as a child process (`python -m ai_video_studio.engine.worker`) and talks to it
over stdin/stdout using one JSON object per line. No sockets, no HTTP, no ports.

Commands (stdin):   {"cmd": "generate", "request": {...}}   {"cmd": "cancel", "job_id": ...}
                    {"cmd": "pause"}  {"cmd": "resume"}  {"cmd": "unload"}  {"cmd": "ping"}
                    {"cmd": "enhance", "job_id": ..., "text": ..., "llm_id": ..., "direction": {...}}
                    {"cmd": "shutdown"}
Events (stdout):    ready, started, status, progress, paused, resumed, done, error, cancelled,
                    enhanced, log, pong
"""
from __future__ import annotations

import os

# Hard guarantee: inference never touches the network. Weights are read from local folders only.
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ["HF_DATASETS_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["DO_NOT_TRACK"] = "1"
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")

import json  # noqa: E402
import queue  # noqa: E402
import sys  # noqa: E402
import threading  # noqa: E402
import warnings  # noqa: E402

_out = sys.stdout
_out_lock = threading.Lock()
# Libraries print to stdout; keep the protocol channel clean by sending everything else to stderr.
sys.stdout = sys.stderr
warnings.filterwarnings("ignore")


def emit(evt: dict) -> None:
    line = json.dumps(evt, default=str)
    with _out_lock:
        _out.write(line + "\n")
        _out.flush()


def main() -> None:
    from .pipelines import ControlState, Engine, GenerationCancelled, GenerationRequest, format_exc

    control = ControlState()
    engine = Engine(emit, control)
    jobs: "queue.Queue[dict]" = queue.Queue()
    enhancer_holder: dict = {}

    def reader():
        for raw in sys.stdin:
            raw = raw.strip()
            if not raw:
                continue
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                emit({"event": "log", "message": f"bad command: {raw[:200]}"})
                continue
            cmd = msg.get("cmd")
            if cmd == "cancel":
                if msg.get("job_id") in (None, control.job_id):
                    control.cancel.set()
                    control.pause.clear()
                else:
                    jobs.put({"cmd": "_drop", "job_id": msg.get("job_id")})
            elif cmd == "pause":
                control.pause.set()
            elif cmd == "resume":
                control.pause.clear()
            elif cmd == "ping":
                emit({"event": "pong"})
            else:
                jobs.put(msg)
        jobs.put({"cmd": "shutdown"})

    threading.Thread(target=reader, daemon=True).start()
    emit({"event": "ready", "pid": os.getpid()})

    dropped: set[str] = set()
    while True:
        msg = jobs.get()
        cmd = msg.get("cmd")
        if cmd == "shutdown":
            break
        if cmd == "_drop":
            dropped.add(msg["job_id"])
            continue
        if cmd == "unload":
            engine.unload()
            enhancer_holder.clear()
            emit({"event": "unloaded"})
            continue
        if cmd == "device":
            emit({"event": "device", "info": engine.device_info()})
            continue
        if cmd == "enhance":
            job_id = msg.get("job_id")
            try:
                from ..prompt.enhancer import enhance

                res = enhance(msg.get("text", ""), direction=msg.get("direction") or {},
                              llm_id=msg.get("llm_id") or "", holder=enhancer_holder,
                              model_family=msg.get("model_family", "wan"))
                emit({"event": "enhanced", "job_id": job_id, "result": res})
            except Exception as e:
                emit({"event": "error", "job_id": job_id, "message": str(e), "trace": format_exc(e)})
            continue
        if cmd == "generate":
            req = GenerationRequest.from_dict(msg["request"])
            if req.job_id in dropped:
                emit({"event": "cancelled", "job_id": req.job_id})
                continue
            control.cancel.clear()
            control.pause.clear()
            control.job_id = req.job_id
            try:
                result = engine.generate(req)
                emit({"event": "done", "job_id": req.job_id, "result": result,
                      "request": {**msg["request"], "prompt": req.prompt, "negative_prompt": req.negative_prompt,
                                  "direction_pending": False, "seed": req.seed, "width": req.width, "height": req.height,
                                  "num_frames": req.num_frames, "steps": req.steps,
                                  "guidance": req.guidance, "resolution": req.resolution, "aspect": req.aspect}})
            except GenerationCancelled:
                emit({"event": "cancelled", "job_id": req.job_id})
            except Exception as e:
                emit({"event": "error", "job_id": req.job_id, "message": str(e) or type(e).__name__,
                      "trace": format_exc(e)})
                if "memory" in str(e).lower():
                    engine.unload()
            finally:
                control.job_id = None
                if not msg.get("keep_loaded", True):
                    engine.unload()
            continue
        emit({"event": "log", "message": f"unknown command {cmd}"})


if __name__ == "__main__":
    main()
