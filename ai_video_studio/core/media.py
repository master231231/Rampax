"""Video encoding / processing with FFmpeg (system ffmpeg, or the binary bundled by imageio-ffmpeg)."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np

_CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


def ffmpeg_exe() -> str:
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception as e:  # pragma: no cover
        raise RuntimeError("FFmpeg not found. Install it or `pip install imageio-ffmpeg`.") from e


def _run(args: list[str], input_bytes: bytes | None = None) -> None:
    proc = subprocess.run([ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-y", *args],
                          input=input_bytes, capture_output=True, creationflags=_CREATE_NO_WINDOW)
    if proc.returncode != 0:
        raise RuntimeError("FFmpeg failed: " + proc.stderr.decode(errors="replace")[-800:])


def frames_to_uint8(frames) -> np.ndarray:
    """Accept a (F,H,W,C) float [0,1] array, uint8 array or list of PIL images."""
    if isinstance(frames, list):
        frames = np.stack([np.asarray(f) for f in frames])
    arr = np.asarray(frames)
    if arr.dtype != np.uint8:
        arr = (np.clip(arr, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)
    if arr.ndim == 5:          # (B,F,H,W,C)
        arr = arr[0]
    if arr.shape[-1] == 4:
        arr = arr[..., :3]
    return np.ascontiguousarray(arr)


def write_mp4(frames, path: Path, fps: float, crf: int = 16, target_fps: float | None = None,
              upscale_height: int | None = None) -> Path:
    """Encode frames to H.264 MP4 (yuv420p, faststart; plays everywhere).

    target_fps: if higher than fps, motion-compensated interpolation (minterpolate) is applied.
    upscale_height: optional Lanczos upscale (e.g. 1080) for delivery.
    """
    arr = frames_to_uint8(frames)
    f, h, w, _ = arr.shape
    filters = []
    if target_fps and abs(target_fps - fps) > 0.01:
        filters.append(f"minterpolate=fps={target_fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1")
    if upscale_height and upscale_height > h:
        filters.append(f"scale=-2:{upscale_height}:flags=lanczos")
    # libx264 + yuv420p needs even dimensions
    filters.append("pad=ceil(iw/2)*2:ceil(ih/2)*2")
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.stem + ".part.mp4")
    args = ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", f"{fps}", "-i", "pipe:0",
            "-vf", ",".join(filters), "-c:v", "libx264", "-preset", "slow", "-crf", str(crf),
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(tmp)]
    _run(args, arr.tobytes())
    tmp.replace(path)
    return path


def transcode(src: Path, dst: Path, target_fps: float | None = None, upscale_height: int | None = None,
              crf: int = 16) -> Path:
    """Re-encode an existing MP4 (used by Export for frame-rate conversion / upscaling)."""
    filters = []
    if target_fps:
        filters.append(f"minterpolate=fps={target_fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1")
    if upscale_height:
        filters.append(f"scale=-2:{upscale_height}:flags=lanczos")
    filters.append("pad=ceil(iw/2)*2:ceil(ih/2)*2")
    _run(["-i", str(src), "-vf", ",".join(filters), "-c:v", "libx264", "-preset", "slow",
          "-crf", str(crf), "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", str(dst)])
    return Path(dst)


def write_thumbnail(frames, path: Path, max_side: int = 480) -> Path:
    from PIL import Image

    arr = frames_to_uint8(frames)
    img = Image.fromarray(arr[len(arr) // 3])
    img.thumbnail((max_side, max_side), Image.LANCZOS)
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, "JPEG", quality=90)
    return path


def thumbnail_from_video(video: Path, path: Path, max_side: int = 480) -> Path:
    _run(["-ss", "0.5", "-i", str(video), "-frames:v", "1",
          "-vf", f"scale='min({max_side},iw)':-2", str(path)])
    return Path(path)


def probe(video: Path) -> dict:
    """Basic info using ffmpeg itself (ffprobe is not always present)."""
    proc = subprocess.run([ffmpeg_exe(), "-hide_banner", "-i", str(video)], capture_output=True,
                          text=True, creationflags=_CREATE_NO_WINDOW)
    import re

    info = {}
    m = re.search(r"Duration: (\d+):(\d+):([\d.]+)", proc.stderr)
    if m:
        info["duration"] = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
    m = re.search(r"Video: .*?, (\d{2,5})x(\d{2,5})", proc.stderr)
    if m:
        info["width"], info["height"] = int(m.group(1)), int(m.group(2))
    m = re.search(r"([\d.]+) fps", proc.stderr)
    if m:
        info["fps"] = float(m.group(1))
    return info


if __name__ == "__main__":
    print(json.dumps({"ffmpeg": ffmpeg_exe()}))
