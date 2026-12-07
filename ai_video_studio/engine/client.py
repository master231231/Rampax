"""Client side of the engine worker: spawns the process and exchanges JSON lines over pipes."""
from __future__ import annotations

import json
import subprocess
import sys
import threading
from pathlib import Path
from typing import Callable

from ..core.paths import logs_dir, python_exe

_CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


class EngineProcess:
    """Owns one worker process. `on_event` is called from a background thread for each event."""

    def __init__(self, on_event: Callable[[dict], None], name: str = "engine"):
        self.on_event = on_event
        self.name = name
        self.proc: subprocess.Popen | None = None
        self._lock = threading.Lock()
        self.ready = threading.Event()

    @property
    def running(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def start(self) -> None:
        if self.running:
            return
        self.ready.clear()
        log = open(logs_dir() / f"{self.name}.log", "a", encoding="utf-8", buffering=1)
        root = str(Path(__file__).resolve().parents[2])
        self.proc = subprocess.Popen(
            [python_exe(), "-u", "-m", "ai_video_studio.engine.worker"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log, cwd=root,
            text=True, encoding="utf-8", bufsize=1, creationflags=_CREATE_NO_WINDOW,
        )
        threading.Thread(target=self._read, args=(self.proc,), daemon=True).start()

    def _read(self, proc: subprocess.Popen) -> None:
        assert proc.stdout is not None
        for line in proc.stdout:
            line = line.strip()
            if not line:
                continue
            try:
                evt = json.loads(line)
            except json.JSONDecodeError:
                continue
            if evt.get("event") == "ready":
                self.ready.set()
            try:
                self.on_event(evt)
            except Exception:
                pass
        code = proc.wait()
        if proc is self.proc:
            self.on_event({"event": "exited", "code": code})

    def send(self, msg: dict) -> None:
        if not self.running:
            self.start()
        with self._lock:
            assert self.proc and self.proc.stdin
            self.proc.stdin.write(json.dumps(msg) + "\n")
            self.proc.stdin.flush()

    def kill(self) -> None:
        """Hard stop (frees all memory immediately). The next send() starts a fresh worker."""
        if self.proc and self.proc.poll() is None:
            self.proc.kill()
            try:
                self.proc.wait(timeout=10)
            except Exception:
                pass
        self.proc = None

    def shutdown(self) -> None:
        if self.running:
            try:
                self.send({"cmd": "shutdown"})
                self.proc.wait(timeout=5)  # type: ignore[union-attr]
            except Exception:
                self.kill()
        self.proc = None
