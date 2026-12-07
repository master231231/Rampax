"""Filesystem locations. Everything the studio writes lives under one local folder.

Default root: <Documents>/AI-Video-Studio/
    Generated/            finished MP4 videos (+ .json sidecar metadata)
    Generated/.thumbnails thumbnail images
    Models/               downloaded model weights, one folder per model
    Inputs/               copies of reference images used for image-to-video
    library.db            SQLite history / library
    settings.json         user settings
    logs/                 engine logs

Override the root with the AIVS_HOME environment variable.
"""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from .. import APP_ID


def _documents_dir() -> Path:
    home = Path.home()
    if sys.platform == "win32":
        try:
            import ctypes
            from ctypes import wintypes

            CSIDL_PERSONAL = 5
            buf = ctypes.create_unicode_buffer(wintypes.MAX_PATH)
            if ctypes.windll.shell32.SHGetFolderPathW(None, CSIDL_PERSONAL, None, 0, buf) == 0 and buf.value:
                return Path(buf.value)
        except Exception:
            pass
        return home / "Documents"
    if sys.platform.startswith("linux"):
        try:
            out = subprocess.run(["xdg-user-dir", "DOCUMENTS"], capture_output=True, text=True, timeout=3)
            p = out.stdout.strip()
            if out.returncode == 0 and p and Path(p) != home:
                return Path(p)
        except Exception:
            pass
    return home / "Documents"


def studio_root() -> Path:
    env = os.environ.get("AIVS_HOME")
    root = Path(env).expanduser() if env else _documents_dir() / APP_ID
    root.mkdir(parents=True, exist_ok=True)
    return root


def _sub(name: str) -> Path:
    p = studio_root() / name
    p.mkdir(parents=True, exist_ok=True)
    return p


def generated_dir() -> Path:
    from .settings import Settings

    custom = Settings.load().output_dir
    p = Path(custom).expanduser() if custom else studio_root() / "Generated"
    p.mkdir(parents=True, exist_ok=True)
    return p


def thumbnails_dir() -> Path:
    p = generated_dir() / ".thumbnails"
    p.mkdir(parents=True, exist_ok=True)
    return p


def models_dir() -> Path:
    from .settings import Settings

    custom = Settings.load().models_dir
    p = Path(custom).expanduser() if custom else studio_root() / "Models"
    p.mkdir(parents=True, exist_ok=True)
    return p


def inputs_dir() -> Path:
    return _sub("Inputs")


def logs_dir() -> Path:
    return _sub("logs")


def db_path() -> Path:
    return studio_root() / "library.db"


def settings_path() -> Path:
    return studio_root() / "settings.json"


def open_in_file_manager(path: Path) -> None:
    """Reveal a file (or open a folder) in the OS file manager."""
    path = Path(path)
    if sys.platform == "win32":
        if path.is_file():
            subprocess.Popen(["explorer", "/select,", str(path)])
        else:
            os.startfile(str(path))  # type: ignore[attr-defined]
    elif sys.platform == "darwin":
        subprocess.Popen(["open", "-R", str(path)] if path.is_file() else ["open", str(path)])
    else:
        subprocess.Popen(["xdg-open", str(path.parent if path.is_file() else path)])


def python_exe() -> str:
    """Interpreter for child processes (python.exe rather than pythonw.exe on Windows, so pipes work
    reliably; the window is suppressed with CREATE_NO_WINDOW)."""
    exe = Path(sys.executable)
    if exe.name.lower() == "pythonw.exe":
        cand = exe.with_name("python.exe")
        if cand.exists():
            return str(cand)
    return str(exe)
