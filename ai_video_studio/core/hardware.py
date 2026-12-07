"""Hardware inspection: OS, CPU, GPU, VRAM, RAM, disk, CUDA/ROCm/MPS compatibility.

Works without torch installed (falls back to nvidia-smi / rocm-smi / system_profiler) so the
installer can use it before deciding which PyTorch build to install.
"""
from __future__ import annotations

import json
import os
import platform
import re
import shutil
import subprocess
import sys
from dataclasses import asdict, dataclass, field
from pathlib import Path

from ..i18n import tr


@dataclass
class GPUInfo:
    name: str
    vendor: str              # nvidia | amd | apple | intel | unknown
    vram_gb: float           # total dedicated memory (unified memory for Apple)
    backend: str             # cuda | rocm | mps | none
    compute_capability: str = ""
    driver: str = ""
    bf16: bool = False
    usable: bool = False     # usable by the installed torch build


@dataclass
class HardwareReport:
    os_name: str
    os_version: str
    arch: str
    python: str
    cpu_name: str
    cpu_cores: int
    cpu_threads: int
    cpu_bf16: bool
    ram_gb: float
    ram_available_gb: float
    disk_free_gb: float
    disk_path: str
    gpus: list[GPUInfo] = field(default_factory=list)
    torch_version: str = ""
    torch_cuda: str = ""
    torch_backend: str = "cpu"   # cuda | rocm | mps | cpu
    cuda_driver_version: str = ""
    notes: list[str] = field(default_factory=list)

    @property
    def best_gpu(self) -> GPUInfo | None:
        usable = [g for g in self.gpus if g.usable] or self.gpus
        return max(usable, key=lambda g: g.vram_gb) if usable else None

    @property
    def accelerator(self) -> str:
        g = self.best_gpu
        if g and g.usable:
            return g.backend
        return "cpu"

    @property
    def vram_gb(self) -> float:
        g = self.best_gpu
        return g.vram_gb if g and g.usable else 0.0

    def to_dict(self) -> dict:
        d = asdict(self)
        d["accelerator"] = self.accelerator
        d["vram_gb"] = self.vram_gb
        return d

    @classmethod
    def from_dict(cls, d: dict) -> "HardwareReport":
        d = dict(d)
        d.pop("accelerator", None)
        d.pop("vram_gb", None)
        gpus = [GPUInfo(**g) for g in d.pop("gpus", [])]
        return cls(gpus=gpus, **d)

    def summary_lines(self) -> list[tuple[str, str]]:
        g = self.best_gpu
        gpu = tr("None detected")
        if g:
            gpu = f"{g.name} — {g.vram_gb:.1f} GB" + (tr(" (unified)") if g.vendor == "apple" else " VRAM")
            if not g.usable:
                gpu += "  " + tr("[not usable by installed PyTorch]")
        accel = {
            "cuda": f"NVIDIA CUDA {self.torch_cuda}".strip(),
            "rocm": "AMD ROCm",
            "mps": "Apple Metal (MPS)",
            "cpu": tr("CPU only"),
        }[self.accelerator]
        return [
            ("Operating system", f"{self.os_name} {self.os_version} ({self.arch})"),
            ("CPU", f"{self.cpu_name} — " + tr("{c} cores / {t} threads").format(c=self.cpu_cores, t=self.cpu_threads)
                    + (" — BF16/AMX" if self.cpu_bf16 else "")),
            ("System RAM", tr("{a:.1f} GB ({b:.1f} GB free)").format(a=self.ram_gb, b=self.ram_available_gb)),
            ("GPU", gpu),
            ("Acceleration", accel),
            ("PyTorch", self.torch_version or tr("not installed")),
            ("Free disk", tr("{g:.0f} GB at {p}").format(g=self.disk_free_gb, p=self.disk_path)),
        ]


def _run(cmd: list[str], timeout: float = 8) -> str:
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return out.stdout if out.returncode == 0 else ""
    except Exception:
        return ""


def _cpu_name() -> str:
    if sys.platform.startswith("linux"):
        try:
            for line in Path("/proc/cpuinfo").read_text().splitlines():
                if line.startswith("model name"):
                    return line.split(":", 1)[1].strip()
        except Exception:
            pass
    elif sys.platform == "darwin":
        n = _run(["sysctl", "-n", "machdep.cpu.brand_string"]).strip()
        if n:
            return n
    elif sys.platform == "win32":
        try:
            import winreg

            k = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0")
            return winreg.QueryValueEx(k, "ProcessorNameString")[0].strip()
        except Exception:
            pass
    return platform.processor() or platform.machine()


def _cpu_bf16() -> bool:
    if sys.platform.startswith("linux"):
        try:
            flags = Path("/proc/cpuinfo").read_text()
            return "avx512_bf16" in flags or "amx_bf16" in flags
        except Exception:
            return False
    if sys.platform == "darwin" and platform.machine() == "arm64":
        return True
    return False


def _memory() -> tuple[float, float]:
    try:
        import psutil

        vm = psutil.virtual_memory()
        return vm.total / 1e9, vm.available / 1e9
    except Exception:
        pass
    if sys.platform.startswith("linux"):
        info = {}
        for line in Path("/proc/meminfo").read_text().splitlines():
            k, v = line.split(":", 1)
            info[k] = int(v.split()[0]) * 1024
        return info["MemTotal"] / 1e9, info.get("MemAvailable", 0) / 1e9
    return 0.0, 0.0


def _nvidia_smi() -> tuple[list[GPUInfo], str]:
    exe = shutil.which("nvidia-smi")
    if not exe and sys.platform == "win32":
        cand = Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "NVIDIA Corporation/NVSMI/nvidia-smi.exe"
        exe = str(cand) if cand.exists() else None
    if not exe:
        return [], ""
    out = _run([exe, "--query-gpu=name,memory.total,driver_version,compute_cap", "--format=csv,noheader,nounits"])
    gpus = []
    driver = ""
    for line in out.strip().splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) >= 3:
            try:
                vram = float(parts[1]) / 1024
            except ValueError:
                vram = 0.0
            driver = parts[2]
            cc = parts[3] if len(parts) > 3 else ""
            bf16 = False
            try:
                bf16 = float(cc) >= 8.0
            except ValueError:
                pass
            gpus.append(GPUInfo(parts[0], "nvidia", round(vram, 1), "cuda", cc, driver, bf16))
    head = _run([exe])
    m = re.search(r"CUDA Version:\s*([\d.]+)", head)
    return gpus, (m.group(1) if m else "")


def _rocm_smi() -> list[GPUInfo]:
    if not shutil.which("rocm-smi"):
        return []
    out = _run(["rocm-smi", "--showproductname", "--showmeminfo", "vram", "--json"])
    gpus = []
    try:
        data = json.loads(out)
        for card, info in data.items():
            name = info.get("Card series") or info.get("Card SKU") or card
            total = float(info.get("VRAM Total Memory (B)", 0)) / 1e9
            gpus.append(GPUInfo(name, "amd", round(total, 1), "rocm", bf16=True))
    except Exception:
        pass
    return gpus


def _apple_gpu(ram_gb: float) -> list[GPUInfo]:
    if sys.platform == "darwin" and platform.machine() == "arm64":
        name = _run(["sysctl", "-n", "machdep.cpu.brand_string"]).strip() or "Apple Silicon"
        # Metal can use roughly 70-75% of unified memory by default.
        return [GPUInfo(f"{name} GPU", "apple", round(ram_gb * 0.72, 1), "mps", bf16=True)]
    return []


def _windows_gpus() -> list[GPUInfo]:
    if sys.platform != "win32":
        return []
    out = _run(["powershell", "-NoProfile", "-Command",
                "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json"])
    gpus = []
    try:
        data = json.loads(out)
        for d in data if isinstance(data, list) else [data]:
            name = d.get("Name") or "GPU"
            vendor = "nvidia" if "NVIDIA" in name.upper() else "amd" if ("AMD" in name.upper() or "RADEON" in name.upper()) else "intel" if "INTEL" in name.upper() else "unknown"
            vram = (d.get("AdapterRAM") or 0) / 1e9  # capped at 4 GB by WMI; only a hint
            gpus.append(GPUInfo(name, vendor, round(vram, 1), "none"))
    except Exception:
        pass
    return gpus


def detect(disk_path: str | os.PathLike | None = None) -> HardwareReport:
    ram, ram_free = _memory()
    if disk_path is None:
        from .paths import studio_root

        disk_path = studio_root()
    disk_free = shutil.disk_usage(str(disk_path)).free / 1e9
    report = HardwareReport(
        os_name={"win32": "Windows", "darwin": "macOS"}.get(sys.platform, platform.system()),
        os_version=platform.release() if sys.platform != "darwin" else platform.mac_ver()[0],
        arch=platform.machine(),
        python=platform.python_version(),
        cpu_name=_cpu_name(),
        cpu_cores=_physical_cores(),
        cpu_threads=os.cpu_count() or 1,
        cpu_bf16=_cpu_bf16(),
        ram_gb=round(ram, 1),
        ram_available_gb=round(ram_free, 1),
        disk_free_gb=round(disk_free, 1),
        disk_path=str(disk_path),
    )

    nv, cuda_drv = _nvidia_smi()
    report.cuda_driver_version = cuda_drv
    gpus = nv or _rocm_smi() or _apple_gpu(ram) or _windows_gpus()

    # Ask torch (authoritative for what we can actually run on).
    try:
        import torch

        report.torch_version = torch.__version__.split("+")[0]
        if torch.cuda.is_available():
            is_rocm = getattr(torch.version, "hip", None) is not None
            report.torch_backend = "rocm" if is_rocm else "cuda"
            report.torch_cuda = torch.version.hip if is_rocm else (torch.version.cuda or "")
            tgpus = []
            for i in range(torch.cuda.device_count()):
                p = torch.cuda.get_device_properties(i)
                tgpus.append(GPUInfo(
                    name=p.name, vendor="amd" if is_rocm else "nvidia",
                    vram_gb=round(p.total_memory / 1e9, 1), backend=report.torch_backend,
                    compute_capability=f"{p.major}.{p.minor}", driver=cuda_drv,
                    bf16=torch.cuda.is_bf16_supported(), usable=True))
            gpus = tgpus
        elif getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
            report.torch_backend = "mps"
            for g in gpus:
                if g.vendor == "apple":
                    g.usable = True
        else:
            if any(g.vendor == "nvidia" for g in gpus):
                report.notes.append(tr(
                    "An NVIDIA GPU is present but the installed PyTorch cannot use it "
                    "(CPU-only build or driver too old). Re-run the installer to get the CUDA build."))
    except Exception:
        report.notes.append(tr("PyTorch is not installed yet."))
        for g in gpus:
            g.usable = g.backend in ("cuda", "rocm", "mps")

    report.gpus = gpus
    if report.ram_gb and report.ram_gb < 16:
        report.notes.append(tr("Less than 16 GB of system RAM: large text encoders will be loaded in stages."))
    return report


def _physical_cores() -> int:
    try:
        import psutil

        return psutil.cpu_count(logical=False) or os.cpu_count() or 1
    except Exception:
        return os.cpu_count() or 1


if __name__ == "__main__":
    r = detect()
    for k, v in r.summary_lines():
        print(f"{k:18s} {v}")
    for n in r.notes:
        print("note:", n)
