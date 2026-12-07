"""Downloads model weights from their official Hugging Face repositories.

Run as a separate process by the GUI so it can be cancelled and never blocks the interface:
    python -m ai_video_studio.core.downloader <model_id> [--i2v]
    python -m ai_video_studio.core.downloader --llm <llm_id>
Prints one JSON object per line: {"event": "info"|"progress"|"verifying"|"done"|"error", ...}

This is the only part of the application that uses the network, and only when you ask it to.
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import os
import shutil
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
# Slow or flaky home connections: give each request more time before treating it as failed.
os.environ.setdefault("HF_HUB_ETAG_TIMEOUT", "60")
os.environ.setdefault("HF_HUB_DOWNLOAD_TIMEOUT", "60")
ATTEMPTS = 6


def emit(evt: dict) -> None:
    sys.stdout.write(json.dumps(evt) + "\n")
    sys.stdout.flush()


def _dir_bytes(p: Path) -> int:
    total = 0
    for root, _dirs, files in os.walk(p):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(root, f))
            except OSError:
                pass
    return total


def download(repo_id: str, target: Path, patterns: list[str], label: str, license_name: str,
             license_url: str) -> dict:
    from huggingface_hub import HfApi, snapshot_download

    api = HfApi()
    info = api.model_info(repo_id, files_metadata=True)
    files = [s for s in info.siblings if any(fnmatch.fnmatch(s.rfilename, p) for p in patterns)]
    total = sum(s.size or 0 for s in files)
    target.mkdir(parents=True, exist_ok=True)
    free = shutil.disk_usage(target).free
    existing = _dir_bytes(target)
    if total - existing > free - 2e9:
        raise RuntimeError(f"Not enough disk space: need {(total - existing) / 1e9:.1f} GB, "
                           f"{free / 1e9:.1f} GB free at {target}.")
    emit({"event": "info", "repo_id": repo_id, "revision": info.sha, "files": len(files),
          "total_bytes": total, "license": license_name, "license_url": license_url, "label": label})

    done = threading.Event()
    err: list[BaseException] = []

    def run():
        # A dropped connection makes snapshot_download fail ("cannot find the requested files in the
        # local cache"). Finished files are kept, so simply try again a few times, waiting longer each time.
        try:
            for attempt in range(1, ATTEMPTS + 1):
                try:
                    snapshot_download(repo_id, revision=info.sha, local_dir=str(target),
                                      allow_patterns=patterns, max_workers=4)
                    return
                except KeyboardInterrupt:
                    raise
                except Exception as e:  # noqa: BLE001
                    if attempt == ATTEMPTS:
                        raise
                    emit({"event": "retry", "attempt": attempt, "message": str(e)[:200]})
                    time.sleep(min(60, 5 * attempt))
        except BaseException as e:  # noqa: BLE001
            err.append(e)
        finally:
            done.set()

    threading.Thread(target=run, daemon=True).start()
    last_b, last_t = existing, time.time()
    speed = 0.0
    while not done.wait(0.7):
        b = _dir_bytes(target)
        now = time.time()
        inst = (b - last_b) / max(1e-3, now - last_t)
        speed = inst if speed == 0 else speed * 0.7 + inst * 0.3
        last_b, last_t = b, now
        emit({"event": "progress", "bytes": min(b, total), "total_bytes": total, "speed": max(0.0, speed)})
    if err:
        raise err[0]

    emit({"event": "verifying"})
    missing = []
    for s in files:
        fp = target / s.rfilename
        if not fp.exists() or (s.size and fp.stat().st_size != s.size):
            missing.append(s.rfilename)
    if missing:
        raise RuntimeError(f"Download incomplete/corrupt: {', '.join(missing[:5])}")
    cache = target / ".cache"
    if cache.exists():
        shutil.rmtree(cache, ignore_errors=True)
    return {"repo_id": repo_id, "revision": info.sha, "bytes": total, "license": license_name,
            "license_url": license_url, "installed": datetime.now().isoformat(timespec="seconds")}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("model_id", nargs="?")
    ap.add_argument("--i2v", action="store_true", help="download the separate image-to-video checkpoint")
    ap.add_argument("--llm", help="download a prompt-assistant language model")
    ap.add_argument("--translator", action="store_true", help="download the Hebrew → English prompt translator")
    ap.add_argument("--doc", action="store_true", help="download the documentary tools (voice, images, translator)")
    ap.add_argument("--doc-auto", action="store_true", help="download the tools that write narration from photos")
    ap.add_argument("--doc-hebrew", action="store_true", help="download the reader for Hebrew text on photos")
    a = ap.parse_args(argv)
    try:
        from .models import get_llm, get_model, mark_installed, model_path
        from .paths import models_dir

        if a.doc_hebrew:
            from ..doc.assets import HEBREW_ASSET as asset, asset_dir

            target = asset_dir(asset["id"])
            res = download(asset["repo_id"], target, list(asset["patterns"]), asset["name"], asset["license_name"],
                           asset["license_url"])
            (target / ".aivs_complete.json").write_text(json.dumps(res, indent=2))
        elif a.doc_auto:
            from ..doc.assets import AUTO_ASSETS, asset_dir, asset_installed

            res = {}
            for asset in AUTO_ASSETS:
                if asset_installed(asset["id"]):
                    continue
                target = asset_dir(asset["id"])
                res = download(asset["repo_id"], target, list(asset["patterns"]), asset["name"],
                               asset["license_name"], asset["license_url"])
                (target / ".aivs_complete.json").write_text(json.dumps(res, indent=2))
            target = asset_dir("")
        elif a.doc:
            from ..doc.assets import DOC_ASSETS, asset_dir, asset_installed
            from ..prompt.translate import TRANSLATOR as t, translator_dir, translator_installed

            res = {}
            if not translator_installed():
                target = translator_dir()
                res = download(t["repo_id"], target, list(t["allow_patterns"]), t["name"], t["license_name"],
                               t["license_url"])
                (target / ".aivs_complete.json").write_text(json.dumps(res, indent=2))
            for asset in DOC_ASSETS:
                if asset_installed(asset["id"]):
                    continue
                target = asset_dir(asset["id"])
                res = download(asset["repo_id"], target, list(asset["patterns"]), asset["name"],
                               asset["license_name"], asset["license_url"])
                (target / ".aivs_complete.json").write_text(json.dumps(res, indent=2))
            target = asset_dir("")
        elif a.translator:
            from ..prompt.translate import TRANSLATOR as t, translator_dir

            target = translator_dir()
            res = download(t["repo_id"], target, list(t["allow_patterns"]), t["name"], t["license_name"], t["license_url"])
            (target / ".aivs_complete.json").write_text(json.dumps(res, indent=2))
        elif a.llm:
            llm = get_llm(a.llm)
            if not llm:
                raise ValueError(f"unknown LLM {a.llm}")
            target = models_dir() / "llm" / llm["id"]
            res = download(llm["repo_id"], target, list(llm["allow_patterns"]), llm["name"],
                           llm["license_name"], llm["license_url"])
            (target / ".aivs_complete.json").write_text(json.dumps(res, indent=2))
        else:
            spec = get_model(a.model_id)
            i2v_sep = a.i2v and bool(spec.i2v_repo_id)
            repo = spec.i2v_repo_id if i2v_sep else spec.repo_id
            target = model_path(spec.id, i2v=i2v_sep)
            patterns = list(spec.i2v_allow_patterns) if (i2v_sep and spec.i2v_allow_patterns) else list(spec.allow_patterns)
            res = download(repo, target, patterns, spec.name + (" (image-to-video)" if i2v_sep else ""),
                           spec.license_name, spec.license_url)
            mark_installed(spec.id, res, i2v=i2v_sep)
        emit({"event": "done", "path": str(target), **res})
        return 0
    except KeyboardInterrupt:
        emit({"event": "error", "message": "cancelled"})
        return 1
    except Exception as e:  # noqa: BLE001
        msg = str(e)
        if "403" in msg or "ProxyError" in msg or "ConnectionError" in type(e).__name__ or "resolve" in msg.lower():
            msg = f"Could not reach huggingface.co ({type(e).__name__}): {msg[:300]}"
        emit({"event": "error", "message": msg})
        return 1


if __name__ == "__main__":
    sys.exit(main())
