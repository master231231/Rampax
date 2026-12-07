"""Turns a Hebrew narration script into a list of chapter cards and shots.

Script format (plain text, written the way you'd write a document):

    # כותרת פרק                        → an animated DNA title card
    פסקה של קריינות. עוד משפט.         → every sentence becomes one shot (image + narration + caption)
    [תמונה: מדענית במעבדה מודרנית]     → optional: what to show for this paragraph's shots

The first "# ..." line (or the film title) opens the film.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

VISUAL_RE = re.compile(r"\[(?:תמונה|ויזואל|visual|image)\s*:\s*([^\]]+)\]", re.IGNORECASE)
SENT_RE = re.compile(r"(?<=[.!?…])\s+|\n+")


@dataclass
class Shot:
    text: str                 # narration (Hebrew)
    visual: str = ""          # explicit visual description (any language), "" = derive from the narration
    chapter: int = 0
    index: int = 0


@dataclass
class Card:
    title: str
    subtitle: str = ""


@dataclass
class Script:
    items: list = field(default_factory=list)   # Card | Shot

    @property
    def shots(self) -> list[Shot]:
        return [i for i in self.items if isinstance(i, Shot)]

    @property
    def words(self) -> int:
        return sum(len(s.text.split()) for s in self.shots)


def _sentences(par: str) -> list[str]:
    raw = [s.strip() for s in SENT_RE.split(par) if s and s.strip()]
    out: list[str] = []
    for s in raw:
        # very long sentences become two shots, split at a comma near the middle
        words = s.split()
        if len(words) > 32 and "," in s:
            parts = s.split(",")
            mid = len(parts) // 2
            out += [",".join(parts[:mid]).strip() + ",", ",".join(parts[mid:]).strip()]
        else:
            out.append(s)
    # merge tiny fragments into the previous sentence so a shot isn't one second long
    merged: list[str] = []
    for s in out:
        if merged and len(s.split()) < 4:
            merged[-1] = merged[-1] + " " + s
        else:
            merged.append(s)
    return merged


def parse(text: str, title: str = "") -> Script:
    sc = Script()
    chapter = 0
    text = text.replace("\r\n", "\n")
    paragraphs = re.split(r"\n\s*\n|\n(?=#)", text)
    if title.strip() and not text.lstrip().startswith("#"):
        sc.items.append(Card(title.strip()))
    for par in paragraphs:
        par = par.strip()
        if not par:
            continue
        lines = par.split("\n")
        while lines and lines[0].lstrip().startswith("#"):
            chapter += 1
            head = lines.pop(0).lstrip("# ").strip()
            if head:
                sub = title.strip() if chapter == 1 and title.strip() and title.strip() != head else ""
                sc.items.append(Card(head, sub))
        body = " ".join(lines).strip()
        if not body:
            continue
        m = VISUAL_RE.search(body)
        visual = m.group(1).strip() if m else ""
        body = VISUAL_RE.sub(" ", body)
        body = re.sub(r"\s+", " ", body).strip()
        for s in _sentences(body):
            if re.search(r"\w", s):
                sc.items.append(Shot(s, visual, chapter))
    for i, s in enumerate(sc.shots):
        s.index = i
    return sc


def estimate(sc: Script, cpu: bool = True) -> dict:
    """Rough film length and build time."""
    words = sc.words
    film_s = words / 2.3 + len(sc.shots) * 0.4 + sum(1 for i in sc.items if isinstance(i, Card)) * 4
    per_image = 25 if cpu else 2
    build_s = len(sc.shots) * per_image + film_s * (0.45 if cpu else 0.2) + 60
    return {"shots": len(sc.shots), "words": words, "film_s": film_s, "build_s": build_s}
