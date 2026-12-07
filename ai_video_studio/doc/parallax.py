"""Moving pictures: 3D depth motion ("2.5D parallax") and AI-animated clips.

Depth motion: a small depth model (Depth Anything V2 Small, Apache 2.0) estimates how far each pixel
is. While the camera moves, near things shift and grow more than far things, so a still photo moves
like a real camera shot through the scene. A few seconds per photo on a CPU.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter, ImageOps


class DepthModel:
    def __init__(self, model_dir: Path):
        import torch
        from transformers import AutoImageProcessor, AutoModelForDepthEstimation

        torch.set_num_threads(max(1, (torch.get_num_threads() or 4)))
        self.torch = torch
        self.proc = AutoImageProcessor.from_pretrained(str(model_dir), local_files_only=True)
        self.model = AutoModelForDepthEstimation.from_pretrained(str(model_dir), local_files_only=True).eval()

    def depth(self, img: Image.Image) -> np.ndarray:
        """0 = far … 1 = near, same size as the image, smoothed so edges don't tear."""
        t = self.torch
        small = img.copy()
        small.thumbnail((640, 640))
        with t.inference_mode():
            inp = self.proc(images=small, return_tensors="pt")
            pred = self.model(**inp).predicted_depth          # relative inverse depth: larger = nearer
            pred = t.nn.functional.interpolate(pred[:, None], size=small.size[::-1], mode="bicubic",
                                               align_corners=False)[0, 0].numpy()
        lo, hi = np.percentile(pred, 2), np.percentile(pred, 98)
        d = np.clip((pred - lo) / max(1e-6, hi - lo), 0, 1)
        im = Image.fromarray((d * 255).astype(np.uint8)).resize(img.size, Image.BILINEAR)
        im = im.filter(ImageFilter.GaussianBlur(max(2, img.size[0] // 180)))
        return np.asarray(im, np.float32) / 255.0


def depth_cached(model_holder: dict, model_dir: Path, image_path: str, cache_dir: Path) -> Path:
    """Depth map for a picture, stored next to the project so a rebuild doesn't recompute it."""
    import hashlib

    p = Path(image_path)
    st = p.stat()
    key = hashlib.sha1(f"{p.resolve()}|{st.st_size}|{st.st_mtime_ns}".encode()).hexdigest()[:16]
    out = cache_dir / f"{p.stem[:40]}_{key}.png"
    if not out.exists():
        if "m" not in model_holder:
            model_holder["m"] = DepthModel(model_dir)
        img = ImageOps.exif_transpose(Image.open(p)).convert("RGB")
        d = model_holder["m"].depth(img)
        cache_dir.mkdir(parents=True, exist_ok=True)
        Image.fromarray((d * 65535).astype(np.uint16)).save(out)
    return out


def _layout(src_size: tuple[int, int], size: tuple[int, int]):
    """How a picture fills the frame: a close shape is cropped to fill it; a tall or square picture
    (a poster, a phone photo) is shown whole, over a blurred copy of itself, so nothing is cut off."""
    sw, sh = src_size
    W, H = size
    if abs((sw / sh) / (W / H) - 1) < 0.15:
        return None
    # leave the bottom free for the captions; the frame is 1.2× the screen, so the margins are generous
    s = min(W * 0.94 / sw, H * 0.74 / sh)
    w, h = int(sw * s), int(sh * s)
    return ((W - w) // 2, max(int(H * 0.10), (H - h) // 2 - int(H * 0.06)), w, h)


def place(img: Image.Image, size: tuple[int, int]) -> Image.Image:
    box = _layout(img.size, size)
    if box is None:
        return ImageOps.fit(img, size, Image.LANCZOS)
    bg = ImageOps.fit(img, (size[0] // 4, size[1] // 4), Image.BILINEAR).filter(ImageFilter.GaussianBlur(6))
    bg = Image.eval(bg.resize(size, Image.BILINEAR), lambda v: int(v * 0.4))
    x, y, w, h = box
    shadow = Image.new("L", size, 0)
    shadow.paste(150, (x + 6, y + 10, x + w + 6, y + h + 10))
    bg.paste((0, 0, 0), (0, 0), shadow.filter(ImageFilter.GaussianBlur(14)))
    bg.paste(img.resize((w, h), Image.LANCZOS), (x, y))
    return bg


def load_depth(path: Path, size: tuple[int, int], src_size: tuple[int, int]) -> np.ndarray:
    """The depth map cropped, scaled and placed exactly like the picture (see place())."""
    im = Image.open(path)
    if im.size != src_size:
        im = im.resize(src_size, Image.BILINEAR)
    box = _layout(src_size, size)
    if box is None:
        im = ImageOps.fit(im, size, Image.BILINEAR)
        return np.asarray(im, np.float32) / 65535.0
    x, y, w, h = box
    d = np.full((size[1], size[0]), 0.0, np.float32)   # the blurred surround is far away
    fg = np.asarray(im.resize((w, h), Image.BILINEAR), np.float32) / 65535.0
    d[y:y + h, x:x + w] = 0.45 + 0.55 * fg               # the picture floats in front of it
    return d


class DepthMover:
    """Renders frames of one picture with depth parallax. `big` is the picture at 1.2× the frame size.

    The warp is a mesh of small quads (Pillow's MESH transform, done in C): the depth map is smooth,
    so a 40-pixel mesh follows it closely and a frame takes a few milliseconds.
    """

    def __init__(self, big: Image.Image, depth: np.ndarray, W: int, H: int, cell: int = 40):
        self.big = big
        self.depth = depth
        self.W, self.H = W, H
        self.bh, self.bw = depth.shape
        nx, ny = max(2, round(W / cell)), max(2, round(H / cell))
        self.xs = np.linspace(0, W, nx + 1)
        self.ys = np.linspace(0, H, ny + 1)
        gy, gx = np.meshgrid(self.ys, self.xs, indexing="ij")
        self.gx = gx / W - 0.5
        self.gy = gy / H - 0.5

    def frame(self, motion: str, p: float) -> Image.Image:
        bw, bh = self.bw, self.bh
        if motion in ("in", "out"):
            q = p if motion == "in" else 1 - p
            z = 1.0 + 0.10 * q
            cx, cy = bw / 2, bh / 2
            dolly, pan = 0.08 * q, 0.0
        else:
            z = 1.08
            span = bw - bw / z
            cx = bw / z / 2 + span * (p if motion == "right" else 1 - p)
            cy = bh / 2
            dolly = 0.02
            pan = 0.035 * (p - 0.5) * (1 if motion == "right" else -1)
        cw, ch = bw / z, bh / z
        sx = cx + self.gx * cw
        sy = cy + self.gy * ch
        d = self.depth[np.clip(sy.astype(np.int32), 0, bh - 1), np.clip(sx.astype(np.int32), 0, bw - 1)]
        k = d - 0.35                       # near pixels move most; the far background drifts slightly the other way
        sx = np.clip(sx - (sx - cx) * dolly * k - pan * bw * k, 0, bw - 1)
        sy = np.clip(sy - (sy - cy) * dolly * k, 0, bh - 1)
        mesh = []
        for j in range(len(self.ys) - 1):
            for i in range(len(self.xs) - 1):
                box = (int(self.xs[i]), int(self.ys[j]), int(self.xs[i + 1]), int(self.ys[j + 1]))
                quad = (sx[j, i], sy[j, i], sx[j + 1, i], sy[j + 1, i],
                        sx[j + 1, i + 1], sy[j + 1, i + 1], sx[j, i + 1], sy[j, i + 1])
                mesh.append((box, quad))
        return self.big.transform((self.W, self.H), Image.MESH, mesh, Image.BILINEAR)


# ----------------------------------------------------------------------------- AI clips
MOTION_PROMPT = ("gentle natural motion, subtle movement in the scene, slow smooth cinematic camera push in, "
                 "realistic, high quality, stable")


def read_clip(path: Path) -> list[np.ndarray]:
    """All frames of a short MP4 (RGB)."""
    import imageio_ffmpeg

    gen = imageio_ffmpeg.read_frames(str(path))
    meta = next(gen)
    w, h = meta["size"]
    return [np.frombuffer(f, np.uint8).reshape(h, w, 3).copy() for f in gen]
