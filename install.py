#!/usr/bin/env python3
"""AI Video Studio installer.

    python install.py                 # detect hardware, create .venv, install the right PyTorch + deps
    python install.py --model auto    # …then download the recommended model and run a test render
    python install.py --model wan21-t2v-1.3b --skip-test

Steps: 1) detect hardware  2) check GPU compatibility  3) check disk space  4) recommend a model
5) download weights from the official source (license shown)  6) install dependencies
7) verify the model loads  8) run a short test generation.
Steps 5, 7 and 8 can also be done from the app's first-launch setup wizard.
"""
from __future__ import annotations

import argparse
import os
import platform
import shutil
import subprocess
import sys
import venv
from pathlib import Path

ROOT = Path(__file__).resolve().parent
VENV = ROOT / ".venv"
PY_BIN = VENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def say(msg: str = "", color: str = "") -> None:
    codes = {"g": "\033[92m", "y": "\033[93m", "r": "\033[91m", "b": "\033[94m", "": ""}
    if not sys.stdout.isatty() or os.name == "nt" and "WT_SESSION" not in os.environ:
        print(msg)
    else:
        print(f"{codes[color]}{msg}\033[0m" if color else msg)


def run(cmd: list[str], **kw) -> None:
    say("  $ " + " ".join(str(c) for c in cmd), "b")
    subprocess.check_call([str(c) for c in cmd], **kw)


def torch_index(hw) -> tuple[str | None, str]:
    """Pick the PyTorch wheel index for this machine."""
    g = hw.best_gpu
    if sys.platform == "darwin":
        return None, "macOS (Metal/MPS build from PyPI)"
    if g and g.vendor == "nvidia":
        try:
            drv = float(hw.cuda_driver_version or 0)
        except ValueError:
            drv = 0
        if drv >= 12.8 or drv == 0:
            return "https://download.pytorch.org/whl/cu128", "NVIDIA CUDA 12.8"
        if drv >= 12.6:
            return "https://download.pytorch.org/whl/cu126", "NVIDIA CUDA 12.6"
        if drv >= 11.8:
            return "https://download.pytorch.org/whl/cu118", "NVIDIA CUDA 11.8"
        say(f"  NVIDIA driver supports only CUDA {drv}; update your driver for GPU acceleration.", "y")
    if g and g.vendor == "amd" and sys.platform.startswith("linux"):
        return "https://download.pytorch.org/whl/rocm6.3", "AMD ROCm 6.3"
    if g and g.vendor == "amd":
        say("  AMD GPUs are only supported by PyTorch on Linux (ROCm). Installing the CPU build.", "y")
    return "https://download.pytorch.org/whl/cpu", "CPU only"


def install_app_deps() -> None:
    run([PY_BIN, "-m", "pip", "install", "-r", ROOT / "requirements.txt"])
    # Hebrew phonemizer for the documentary narrator. Pure Python; its metadata caps the Python version
    # below 3.13 and lists extras we don't use, so install the pinned release on its own.
    run([PY_BIN, "-m", "pip", "install", "--no-deps", "--ignore-requires-python", "phonikud==0.4.1"])


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", help="model id to download after installing, or 'auto' for the recommended one")
    ap.add_argument("--skip-test", action="store_true", help="don't run the test render")
    ap.add_argument("--cpu", action="store_true", help="force the CPU PyTorch build")
    ap.add_argument("--deps-only", action="store_true",
                    help="update the Python packages of an existing installation (used by START.bat after an update)")
    a = ap.parse_args()
    if a.deps_only and PY_BIN.exists():
        say("Updating packages…", "g")
        install_app_deps()
        return 0

    say("\nAI Video Studio — installer\n", "g")
    if sys.version_info < (3, 10) or sys.version_info >= (3, 14):
        say(f"Python {platform.python_version()} is not supported. Use Python 3.10 – 3.13.", "r")
        return 1

    sys.path.insert(0, str(ROOT))
    from ai_video_studio.core.hardware import detect

    say("[1/8] Detecting hardware…", "g")
    hw = detect()
    for k, v in hw.summary_lines():
        say(f"      {k:18s} {v}")
    say("[2/8] GPU compatibility…", "g")
    index, label = (("https://download.pytorch.org/whl/cpu", "CPU only (forced)") if a.cpu else torch_index(hw))
    say(f"      PyTorch build: {label}")
    say("[3/8] Disk space…", "g")
    free = shutil.disk_usage(str(Path.home())).free / 1e9
    say(f"      {free:.0f} GB free (models need 20–45 GB each)")
    if free < 35:
        say("      Warning: less than 35 GB free. Free up space or choose another Models folder in Settings.", "y")

    say("[6/8] Installing dependencies into .venv …", "g")
    if not PY_BIN.exists():
        venv.EnvBuilder(with_pip=True, upgrade_deps=True).create(VENV)
    run([PY_BIN, "-m", "pip", "install", "--upgrade", "pip", "wheel"])
    torch_cmd = [PY_BIN, "-m", "pip", "install", "torch", "torchvision"]
    if index:
        torch_cmd += ["--index-url", index]
    run(torch_cmd)
    install_app_deps()
    run([PY_BIN, "-c", "import torch;print('torch', torch.__version__, '| CUDA:', torch.cuda.is_available(), "
                       "'| MPS:', getattr(torch.backends,'mps',None) is not None and torch.backends.mps.is_available())"])

    say("[4/8] Recommending a model…", "g")
    subprocess.call([PY_BIN, "-m", "ai_video_studio.cli", "recommend"], cwd=ROOT)

    if a.model:
        model = a.model
        if model == "auto":
            out = subprocess.run([PY_BIN, "-c", "from ai_video_studio.core.hardware import detect;"
                                  "from ai_video_studio.core.models import recommend;"
                                  "p,_=recommend(detect());print(p.model.id if p.usable else '')"],
                                 cwd=ROOT, capture_output=True, text=True)
            model = out.stdout.strip().splitlines()[-1] if out.stdout.strip() else ""
            if not model:
                say("No compatible model for this computer (see above).", "r")
                return 1
        say(f"[5/8] Downloading {model} from its official repository…", "g")
        if subprocess.call([PY_BIN, "-m", "ai_video_studio.cli", "download", model], cwd=ROOT) != 0:
            say("Download failed.", "r")
            return 1
        if not a.skip_test:
            say("[7-8/8] Loading the model and running a short local test render…", "g")
            if subprocess.call([PY_BIN, "-m", "ai_video_studio.cli", "verify", model], cwd=ROOT) != 0:
                say("Test generation failed — see the message above.", "r")
                return 1
    else:
        say("[5,7,8] Model download and test render: done by the setup wizard on first launch "
            "(or re-run with --model auto).", "y")

    launcher = "run.bat" if os.name == "nt" else "./run.sh"
    say(f"\nDone. Launch the studio with:  {launcher}\n", "g")
    return 0


if __name__ == "__main__":
    sys.exit(main())
