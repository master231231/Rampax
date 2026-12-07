"""Job manager: GUI-side queue on top of the engine worker process, plus the prompt assistant
and model download processes. All communication is via child-process pipes (no network)."""
from __future__ import annotations

import json
import sys
import time
import uuid
from pathlib import Path

from PySide6.QtCore import QObject, QProcess, QTimer, Signal

from ..core.models import get_model
from ..i18n import tr
from ..core.settings import Settings
from ..engine.client import EngineProcess
from ..library.db import Library


class Job:
    def __init__(self, req: dict):
        self.id: str = req["job_id"]
        self.req = req
        self.status = "queued"        # queued | running | paused | done | failed | cancelled
        self.stage = "queued"
        self.message = "Waiting in queue…"
        self.step = 0
        self.total = req.get("steps") or 0
        self.eta: float | None = None
        self.elapsed: float | None = None
        self.result: dict | None = None
        self.error: str = ""
        self.trace: str = ""
        self.plan: dict = {}
        self.started_at = 0.0


class JobManager(QObject):
    jobAdded = Signal(str)
    jobUpdated = Signal(str)
    jobFinished = Signal(str, str)          # job_id, status
    engineState = Signal(str)               # idle | busy | starting | crashed
    enhanceDone = Signal(str, dict)         # request id, result
    enhanceFailed = Signal(str, str)
    _evt = Signal(dict)
    _aevt = Signal(dict)

    def __init__(self, library: Library):
        super().__init__()
        self.lib = library
        self.jobs: dict[str, Job] = {}
        self.order: list[str] = []
        self.current: str | None = None
        self._evt.connect(self._on_event)
        self._aevt.connect(self._on_assistant_event)
        self.engine = EngineProcess(lambda e: self._evt.emit(e), name="engine")
        self.assistant = EngineProcess(lambda e: self._aevt.emit(e), name="assistant")
        self._cancel_timer = QTimer(self)
        self._cancel_timer.setSingleShot(True)
        self._cancel_timer.timeout.connect(self._force_cancel)

    # ------------------------------------------------------------------ queue
    def submit(self, req: dict) -> str:
        req = dict(req)
        req["job_id"] = req.get("job_id") or uuid.uuid4().hex[:12]
        s = Settings.load()
        req.setdefault("memory_mode", s.memory_mode)
        req.setdefault("precision", s.precision)
        req.setdefault("vae_tiling", s.vae_tiling)
        req.setdefault("crf", s.video_crf)
        job = Job(req)
        self.jobs[job.id] = job
        self.order.append(job.id)
        self.lib.add_job(job.id, req, get_model(req["model_id"]).name)
        self.jobAdded.emit(job.id)
        self._pump()
        return job.id

    def retry(self, job_id: str, new_seed: bool = False) -> str | None:
        job = self.jobs.get(job_id)
        req = dict(job.req) if job else None
        if req is None:
            row = self.lib.get(job_id)
            if not row or not row.get("request_json"):
                return None
            req = json.loads(row["request_json"])
        req["job_id"] = ""
        if new_seed:
            req["seed"] = -1
        return self.submit(req)

    def queued(self) -> list[Job]:
        return [self.jobs[j] for j in self.order if self.jobs[j].status == "queued"]

    def _pump(self) -> None:
        if self.current:
            return
        nxt = next((self.jobs[j] for j in self.order if self.jobs[j].status == "queued"), None)
        if not nxt:
            self.engineState.emit("idle")
            return
        self.current = nxt.id
        nxt.status = "running"
        nxt.stage = "starting"
        nxt.message = "Starting local engine…" if not self.engine.running else "Preparing…"
        nxt.started_at = time.time()
        self.lib.set_status(nxt.id, "running")
        self.jobUpdated.emit(nxt.id)
        self.engineState.emit("busy")
        msg = {"cmd": "generate", "request": nxt.req, "keep_loaded": Settings.load().keep_model_loaded}
        try:
            self.engine.send(msg)
        except Exception as e:  # pragma: no cover
            self._finish(nxt, "failed", tr("Could not start the engine: {e}").format(e=e))

    def pause(self) -> None:
        if self.current:
            self.engine.send({"cmd": "pause"})

    def resume(self) -> None:
        if self.current:
            self.engine.send({"cmd": "resume"})

    def cancel(self, job_id: str) -> None:
        job = self.jobs.get(job_id)
        if not job:
            return
        if job.status == "queued":
            self._finish(job, "cancelled")
            return
        if job_id == self.current:
            job.message = "Cancelling…"
            self.jobUpdated.emit(job_id)
            self.engine.send({"cmd": "cancel", "job_id": job_id})
            # Loading weights can't be interrupted cooperatively; stop the worker if it doesn't yield.
            self._cancel_timer.start(15000)

    def _force_cancel(self) -> None:
        if self.current:
            job = self.jobs[self.current]
            self.engine.kill()
            self._finish(job, "cancelled")

    def _finish(self, job: Job, status: str, error: str = "") -> None:
        job.status = status
        job.error = error
        if status == "cancelled":
            job.message = "Cancelled"
        elif status == "failed":
            job.message = error
        if status != "done":
            self.lib.set_status(job.id, status, error or None)
        if self.current == job.id:
            self.current = None
            self._cancel_timer.stop()
        self.jobUpdated.emit(job.id)
        self.jobFinished.emit(job.id, status)
        QTimer.singleShot(0, self._pump)

    # ------------------------------------------------------------------ events
    def _on_event(self, e: dict) -> None:
        ev = e.get("event")
        jid = e.get("job_id") or self.current
        job = self.jobs.get(jid) if jid else None
        if ev == "exited":
            if self.current:
                j = self.jobs[self.current]
                if j.status not in ("done", "cancelled", "failed"):
                    if j.message == "Cancelling…":
                        self._finish(j, "cancelled")
                    else:
                        self._finish(j, "failed", tr("The engine process stopped unexpectedly (exit code {c}). This is usually running out of memory; "
                                        "try a lower resolution or duration. Details: logs/engine.log").format(c=e.get('code')))
            self.engineState.emit("idle")
            return
        if not job:
            return
        if ev == "started":
            job.plan = e.get("plan", {})
            job.total = job.plan.get("steps", job.total)
        elif ev == "status":
            job.stage, job.message = e["stage"], e["message"]
        elif ev == "progress":
            job.step, job.total = e["step"], e["total"]
            job.eta, job.elapsed = e.get("eta"), e.get("elapsed")
            if job.stage not in ("denoising", "decoding"):
                job.stage = "denoising"
        elif ev == "paused":
            job.status = "paused"
            job.message = "Paused — the model stays loaded in memory"
        elif ev == "resumed":
            job.status = "running"
            job.message = "Resumed"
        elif ev == "done":
            job.result = e["result"]
            self.lib.complete(job.id, e["result"], e.get("request"))
            job.req.update({k: v for k, v in (e.get("request") or {}).items() if k in ("seed", "width", "height", "num_frames")})
            from .widgets import fmt_duration

            job.message = tr("Finished in {t}").format(t=fmt_duration(e['result']['seconds_taken']))
            self._finish(job, "done")
            return
        elif ev == "cancelled":
            self._finish(job, "cancelled")
            return
        elif ev == "error":
            job.trace = e.get("trace", "")
            self._finish(job, "failed", e.get("message", "Unknown error"))
            return
        self.jobUpdated.emit(job.id)

    # ------------------------------------------------------------------ prompt assistant
    def enhance(self, text: str, direction: dict, llm_id: str, family: str) -> str:
        rid = uuid.uuid4().hex[:8]
        self.assistant.send({"cmd": "enhance", "job_id": rid, "text": text, "direction": direction,
                             "llm_id": llm_id, "model_family": family})
        return rid

    def _on_assistant_event(self, e: dict) -> None:
        if e.get("event") == "enhanced":
            self.enhanceDone.emit(e["job_id"], e["result"])
        elif e.get("event") == "error":
            self.enhanceFailed.emit(e.get("job_id", ""), e.get("message", "error"))

    def unload(self) -> None:
        if self.engine.running and not self.current:
            self.engine.send({"cmd": "unload"})

    def shutdown(self) -> None:
        self.engine.kill() if self.current else self.engine.shutdown()
        self.assistant.shutdown()


class Downloader(QObject):
    """Runs the downloader module in a child process and reports JSON progress."""
    progress = Signal(str, float, float, float)   # key, bytes, total, speed
    info = Signal(str, dict)
    finished = Signal(str, bool, str)             # key, ok, message

    def __init__(self):
        super().__init__()
        self.procs: dict[str, QProcess] = {}

    def start(self, key: str, args: list[str]) -> None:
        if key in self.procs:
            return
        p = QProcess(self)
        from ..core.paths import python_exe

        p.setProgram(python_exe())
        p.setArguments(["-u", "-m", "ai_video_studio.core.downloader", *args])
        p.setWorkingDirectory(str(Path(__file__).resolve().parents[2]))
        buf = {"data": "", "ok": False, "msg": ""}

        def read():
            buf["data"] += bytes(p.readAllStandardOutput()).decode(errors="replace")
            while "\n" in buf["data"]:
                line, buf["data"] = buf["data"].split("\n", 1)
                try:
                    e = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if e["event"] == "progress":
                    self.progress.emit(key, e["bytes"], e["total_bytes"], e["speed"])
                elif e["event"] == "info":
                    self.info.emit(key, e)
                elif e["event"] == "verifying":
                    self.info.emit(key, {"verifying": True})
                elif e["event"] == "done":
                    buf["ok"] = True
                elif e["event"] == "error":
                    buf["msg"] = e["message"]

        def done(_code, _status):
            read()
            self.procs.pop(key, None)
            self.finished.emit(key, buf["ok"], buf["msg"] or ("" if buf["ok"] else "Download stopped."))

        p.readyReadStandardOutput.connect(read)
        p.finished.connect(done)
        self.procs[key] = p
        p.start()

    def cancel(self, key: str) -> None:
        p = self.procs.get(key)
        if p:
            p.kill()

    def busy(self, key: str) -> bool:
        return key in self.procs
