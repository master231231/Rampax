"""Local SQLite library: every generation (successful, failed or cancelled) with full settings."""
from __future__ import annotations

import json
import sqlite3
import threading
from datetime import datetime
from pathlib import Path

from ..core.paths import db_path

SCHEMA = """
CREATE TABLE IF NOT EXISTS generations (
    id            TEXT PRIMARY KEY,
    created       TEXT NOT NULL,
    finished      TEXT,
    status        TEXT NOT NULL,           -- queued | running | done | failed | cancelled
    mode          TEXT NOT NULL,           -- t2v | i2v
    model_id      TEXT NOT NULL,
    model_name    TEXT,
    user_prompt   TEXT,
    prompt        TEXT,
    negative      TEXT,
    image_path    TEXT,
    width         INTEGER,
    height        INTEGER,
    aspect        TEXT,
    resolution    TEXT,
    num_frames    INTEGER,
    fps           REAL,
    duration      REAL,
    steps         INTEGER,
    guidance      REAL,
    seed          INTEGER,
    video_path    TEXT,
    thumbnail_path TEXT,
    seconds_taken REAL,
    error         TEXT,
    request_json  TEXT,
    favorite      INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_gen_created ON generations(created DESC);
"""


class Library:
    def __init__(self, path: Path | None = None):
        self.path = Path(path or db_path())
        self._lock = threading.Lock()
        self.conn = sqlite3.connect(str(self.path), check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.executescript(SCHEMA)
        self.conn.commit()

    def _exec(self, sql: str, args=()):
        with self._lock:
            cur = self.conn.execute(sql, args)
            self.conn.commit()
            return cur

    def add_job(self, job_id: str, req: dict, model_name: str) -> None:
        self._exec(
            """INSERT OR REPLACE INTO generations
               (id, created, status, mode, model_id, model_name, user_prompt, prompt, negative, image_path,
                aspect, resolution, steps, guidance, seed, request_json)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (job_id, datetime.now().isoformat(timespec="seconds"), "queued", req.get("mode", "t2v"),
             req["model_id"], model_name, req.get("user_prompt") or req.get("prompt"), req.get("prompt"),
             req.get("negative_prompt"), req.get("image_path"), req.get("aspect"), req.get("resolution"),
             req.get("steps"), req.get("guidance"), req.get("seed"), json.dumps(req)))

    def set_status(self, job_id: str, status: str, error: str | None = None) -> None:
        fin = datetime.now().isoformat(timespec="seconds") if status in ("done", "failed", "cancelled") else None
        self._exec("UPDATE generations SET status=?, error=COALESCE(?, error), finished=COALESCE(?, finished) WHERE id=?",
                   (status, error, fin, job_id))

    def complete(self, job_id: str, result: dict, request: dict | None = None) -> None:
        r = request or {}
        self._exec(
            """UPDATE generations SET status='done', finished=?, video_path=?, thumbnail_path=?, width=?, height=?,
               num_frames=?, fps=?, duration=?, seconds_taken=?, seed=COALESCE(?, seed), steps=COALESCE(?, steps),
               guidance=COALESCE(?, guidance), resolution=COALESCE(?, resolution), aspect=COALESCE(?, aspect),
               request_json=COALESCE(?, request_json), prompt=COALESCE(?, prompt) WHERE id=?""",
            (datetime.now().isoformat(timespec="seconds"), result["video_path"], result.get("thumbnail_path"),
             result.get("width"), result.get("height"), result.get("num_frames"), result.get("fps"),
             result.get("duration"), result.get("seconds_taken"), r.get("seed"), r.get("steps"),
             r.get("guidance"), r.get("resolution"), r.get("aspect"), json.dumps(r) if r else None, r.get("prompt"), job_id))

    def get(self, job_id: str) -> dict | None:
        with self._lock:
            row = self.conn.execute("SELECT * FROM generations WHERE id=?", (job_id,)).fetchone()
        return dict(row) if row else None

    def videos(self, search: str = "") -> list[dict]:
        q = "SELECT * FROM generations WHERE status='done' AND video_path IS NOT NULL"
        args: list = []
        if search:
            q += " AND (user_prompt LIKE ? OR prompt LIKE ? OR model_name LIKE ?)"
            args += [f"%{search}%"] * 3
        q += " ORDER BY created DESC"
        with self._lock:
            rows = [dict(r) for r in self.conn.execute(q, args)]
        return [r for r in rows if Path(r["video_path"]).exists()]

    def history(self, limit: int = 500) -> list[dict]:
        with self._lock:
            return [dict(r) for r in self.conn.execute(
                "SELECT * FROM generations ORDER BY created DESC LIMIT ?", (limit,))]

    def delete(self, job_id: str, delete_files: bool = True) -> None:
        row = self.get(job_id)
        if row and delete_files:
            for k in ("video_path", "thumbnail_path"):
                if row.get(k):
                    p = Path(row[k])
                    p.unlink(missing_ok=True)
                    if k == "video_path":
                        p.with_suffix(".json").unlink(missing_ok=True)
        self._exec("DELETE FROM generations WHERE id=?", (job_id,))

    def mark_interrupted(self) -> None:
        """Jobs left queued/running by a previous session (crash/close) become 'failed'."""
        self._exec("UPDATE generations SET status='failed', error='Interrupted (application closed)' "
                   "WHERE status IN ('queued','running')")

    def import_sidecars(self, folder: Path) -> int:
        """Re-import videos found on disk (e.g. after deleting library.db)."""
        n = 0
        for js in Path(folder).glob("*.json"):
            try:
                data = json.loads(js.read_text(encoding="utf-8"))
                req, res = data["request"], data["result"]
                existing = self.get(req["job_id"])
                if (existing and existing["status"] == "done") or not Path(res["video_path"]).exists():
                    continue
                if not existing:
                    self.add_job(req["job_id"], req, res.get("model_name", req["model_id"]))
                self.complete(req["job_id"], res, req)
                self._exec("UPDATE generations SET created=? WHERE id=?", (data.get("created"), req["job_id"]))
                n += 1
            except Exception:
                continue
        return n
