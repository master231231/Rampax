"""Hebrew captions and animated DNA title cards, drawn with Pillow (right-to-left aware)."""
from __future__ import annotations

import math
from functools import lru_cache

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, features

from .assets import font_path

RAQM = features.check("raqm")


@lru_cache(maxsize=16)
def font(size: int) -> ImageFont.FreeTypeFont:
    if RAQM:
        return ImageFont.truetype(str(font_path()), size, layout_engine=ImageFont.Layout.RAQM)
    return ImageFont.truetype(str(font_path()), size, layout_engine=ImageFont.Layout.BASIC)


def _visual(line: str) -> str:
    """Without libraqm Pillow can't lay out right-to-left text, so reorder it ourselves."""
    if RAQM:
        return line
    try:
        from bidi import get_display
    except ImportError:  # python-bidi < 0.5
        from bidi.algorithm import get_display
    return get_display(line, base_dir="R")


def _kw() -> dict:
    return {"direction": "rtl", "language": "he"} if RAQM else {}


def text_width(text: str, f: ImageFont.FreeTypeFont) -> float:
    return f.getlength(_visual(text), **_kw())


def wrap(text: str, f: ImageFont.FreeTypeFont, max_w: float) -> list[str]:
    words, lines, cur = text.split(), [], ""
    for w in words:
        t = (cur + " " + w).strip()
        if text_width(t, f) <= max_w or not cur:
            cur = t
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def draw_centered(d: ImageDraw.ImageDraw, cx: float, y: float, line: str, f, fill, stroke=0, stroke_fill=None):
    w = text_width(line, f)
    d.text((cx - w / 2, y), _visual(line), font=f, fill=fill, stroke_width=stroke, stroke_fill=stroke_fill, **_kw())


def caption(text: str, W: int, H: int) -> Image.Image:
    """Transparent caption image (W×H) with the text near the bottom on a soft dark band."""
    size = max(22, int(min(W, H) * 0.046))
    f = font(size)
    lines = wrap(text, f, W * 0.82)[:3]
    lh = int(size * 1.35)
    box_h = lh * len(lines) + int(size * 0.8)
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    band = Image.new("RGBA", (W, box_h + 40), (0, 0, 0, 0))
    bd = ImageDraw.Draw(band)
    widest = max(text_width(l, f) for l in lines)
    pad = size * 0.9
    x0, x1 = W / 2 - widest / 2 - pad, W / 2 + widest / 2 + pad
    bd.rounded_rectangle((x0, 20, x1, 20 + box_h), radius=int(size * 0.5), fill=(0, 0, 0, 150))
    band = band.filter(ImageFilter.GaussianBlur(1.2))
    # on a vertical (phone) video, keep the captions above the apps' buttons at the bottom
    y_top = H - int(H * (0.07 if W >= H else 0.2)) - box_h
    img.alpha_composite(band, (0, y_top - 20))
    d = ImageDraw.Draw(img)
    for i, l in enumerate(lines):
        draw_centered(d, W / 2, y_top + int(size * 0.35) + i * lh, l, f, (255, 255, 255, 255), stroke=2,
                      stroke_fill=(0, 0, 0, 200))
    return img


def split_caption(text: str, max_chars: int = 84) -> list[str]:
    """Long sentences are shown as two or more consecutive captions."""
    if len(text) <= max_chars:
        return [text]
    words, parts, cur = text.split(), [], ""
    for w in words:
        if len(cur) + len(w) + 1 > max_chars and cur:
            parts.append(cur)
            cur = w
        else:
            cur = (cur + " " + w).strip()
    if cur:
        parts.append(cur)
    return parts


class DnaCard:
    """Animated double helix with a title, used for the opening and chapter cards."""

    def __init__(self, W: int, H: int, title: str, subtitle: str = "", accent=(64, 170, 255), accent2=(255, 190, 80)):
        self.W, self.H, self.title, self.subtitle = W, H, title, subtitle
        self.c1, self.c2 = accent, accent2
        # static background: deep blue radial gradient with faint particles
        y, x = np.mgrid[0:H, 0:W]
        r = np.sqrt(((x - W / 2) / W) ** 2 + ((y - H * 0.45) / H) ** 2)
        base = np.clip(1 - r * 1.4, 0, 1)
        bg = np.stack([8 + 22 * base, 12 + 30 * base, 24 + 60 * base], -1)
        rng = np.random.default_rng(3)
        for _ in range(260):
            px, py = rng.integers(0, W), rng.integers(0, H)
            bg[py, px] = [90, 140, 200] if rng.random() < 0.5 else [200, 170, 110]
        self.bg = Image.fromarray(bg.astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.6))
        self.tf = self._fit(title, max(28, int(H * 0.085)))
        # on-screen text from the script (e.g. a strain's parents) gets one line per item
        self.sub_lines = [l.strip() for l in subtitle.split(" · ") if l.strip()][:3]
        self.sf = self._fit(max(self.sub_lines, key=len) if self.sub_lines else "", max(18, int(H * 0.04)))

    def _fit(self, text: str, size: int):
        f = font(size)
        while text and size > 14 and text_width(text, f) > self.W * 0.9:
            size = int(size * 0.92)
            f = font(size)
        return f

    def frame(self, t: float, dur: float) -> Image.Image:
        W, H = self.W, self.H
        img = self.bg.copy()
        glow = Image.new("RGB", (W, H), (0, 0, 0))
        g = ImageDraw.Draw(glow)
        d = ImageDraw.Draw(img)
        cy = H * 0.40
        amp = H * 0.13
        k = 2 * math.pi / (W * 0.42)
        ph = t * 1.6
        n = 48
        for i in range(n + 1):
            x = W * 0.05 + (W * 0.9) * i / n
            a1 = k * x + ph
            y1 = cy + amp * math.sin(a1)
            y2 = cy + amp * math.sin(a1 + math.pi)
            z1, z2 = math.cos(a1), math.cos(a1 + math.pi)
            if i % 2 == 0:
                col = tuple(int(c * 0.55) for c in (self.c1 if (i // 2) % 2 else self.c2))
                g.line((x, y1, x, y2), fill=col, width=max(2, int(H * 0.004)))
            for y, z, c in ((y1, z1, self.c1), (y2, z2, self.c2)):
                rr = H * (0.008 + 0.006 * (z + 1) / 2)
                bright = 0.55 + 0.45 * (z + 1) / 2
                col = tuple(int(cc * bright) for cc in c)
                g.ellipse((x - rr * 1.8, y - rr * 1.8, x + rr * 1.8, y + rr * 1.8), fill=tuple(v // 3 for v in col))
                d.ellipse((x - rr, y - rr, x + rr, y + rr), fill=col)
        glow = glow.filter(ImageFilter.GaussianBlur(H * 0.012))
        img = Image.fromarray(np.clip(np.asarray(img, np.int16) + np.asarray(glow, np.int16), 0, 255).astype(np.uint8))
        # titles fade in, then everything fades out at the end
        a = min(1.0, max(0.0, (t - 0.4) / 0.9))
        layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ld = ImageDraw.Draw(layer)
        ty = H * (0.64 if len(self.sub_lines) < 2 else 0.60)
        draw_centered(ld, W / 2, ty, self.title, self.tf, (255, 255, 255, int(255 * a)))
        y = ty + self.tf.size * 1.35
        for line in self.sub_lines:
            draw_centered(ld, W / 2, y, line, self.sf, (190, 210, 235, int(230 * a)))
            y += self.sf.size * 1.4
        img = img.convert("RGBA")
        img.alpha_composite(layer)
        out = img.convert("RGB")
        fade = min(1.0, (dur - t) / 0.8, t / 0.5)
        if fade < 1:
            out = Image.fromarray((np.asarray(out, np.float32) * max(0.0, fade)).astype(np.uint8))
        return out
