"""Turns a Hebrew narration script into a list of chapter cards and shots.

Script format (plain text, written the way you'd write a document):

    # כותרת פרק                        → an animated DNA title card
    פסקה של קריינות. עוד משפט.         → every sentence becomes one shot (image + narration + caption)
    [תמונה: מדענית במעבדה מודרנית]     → optional: what to show for this paragraph's shots

The first "# ..." line (or the film title) opens the film.

A production script in the usual screenplay layout also works:

    01 – GELATO                        → chapter card
    VISUAL PROMPT: / תיאור חזותי:      → the visual for the whole chapter
    VOICEOVER: / קריינות:              → the narration (only these sections are read aloud)
    ON SCREEN: / FINAL SCREEN:         → text shown on the chapter card
    משך: 45 שניות, ⸻, production notes → ignored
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
        if merged and (len(s.split()) < 4 or len(merged[-1].split()) < 3):
            merged[-1] = merged[-1] + " " + s
        else:
            merged.append(s)
    return merged


LABEL_RE = re.compile(
    r"^\s*(VISUAL\s*PROMPT|IMAGE\s*PROMPT|VISUALS?|VOICE\s*-?\s*OVER|NARRATION|ON\s*-?\s*SCREEN(?:\s*TEXT)?|"
    r"TEXT\s+ON\s+SCREEN|FINAL\s+SCREEN|תיאור\s+חזותי|ויזואל|קריינות|טקסט\s+על\s+המסך|על\s+המסך|מסך\s+סיום)"
    r"\s*:\s*(.*)$", re.IGNORECASE)
CHAPTER_RE = re.compile(
    r"^\s*(?:#+\s*)?(?:\d{1,2}|INTRO|OUTRO|PROLOGUE|EPILOGUE|FINAL(?:\s+CHAPTER)?|CHAPTER\s*\d+|פתיחה|סיום|פרק\s*\d+)"
    r"\s*[–—\-|:]\s*(.+)$", re.IGNORECASE)
SKIP_RE = re.compile(r"^\s*(משך|אורך|duration|length|time)\s*:", re.IGNORECASE)
SEP_RE = re.compile(r"^[\s⸻—–\-_=*•·~]+$")
QUOTES = "\"“”„«»"


def _kind(label: str) -> str:
    l = label.lower()
    if "final" in l or "סיום" in l:
        return "final"
    if "screen" in l or "מסך" in l:
        return "screen"
    if "visual" in l or "prompt" in l or "חזותי" in l or "ויזואל" in l:
        return "visual"
    return "voice"


def is_production_script(text: str) -> bool:
    return any(LABEL_RE.match(l) and _kind(LABEL_RE.match(l).group(1)) == "voice" for l in text.splitlines())


def _parse_production(text: str, title: str) -> Script:
    sc = Script()
    chapter, mode = 0, None
    card: Card | None = None
    visual, voice, pending = "", [], []      # pending: (paragraph, its own [image: …] or "") of this chapter
    override = ""

    def flush_par():
        if voice:
            pending.append((" ".join(voice), override))
            voice.clear()

    def close_chapter():
        flush_par()
        for par, own in pending:
            par = re.sub(r"\s+", " ", par.translate({ord(q): " " for q in QUOTES})).strip()
            for s in _sentences(par):
                if re.search(r"\w", s):
                    sc.items.append(Shot(s, (own or visual).strip(), chapter))
        pending.clear()

    for line in text.replace("\r\n", "\n").split("\n"):
        st = line.strip()
        if not st:
            flush_par()
            continue
        ch = CHAPTER_RE.match(st) if mode != "voice" or not re.search(r"[\u05d0-\u05ea]", st) else None
        if st.startswith("#") or ch:
            close_chapter()
            chapter += 1
            head = (ch.group(1) if ch else st.lstrip("# ")).strip()
            sub = title.strip() if chapter == 1 and title.strip() and title.strip().lower() != head.lower() else ""
            card = Card(head, sub)
            sc.items.append(card)
            mode, visual, override = None, "", ""
            continue
        vm = VISUAL_RE.fullmatch(st)
        if vm:                                   # [image: …] line: for the paragraphs that follow
            flush_par()
            override = vm.group(1).strip()
            continue
        if SEP_RE.match(st):
            flush_par()
            mode = None
            continue
        m = LABEL_RE.match(st)
        if m:
            flush_par()
            mode = _kind(m.group(1))
            st = m.group(2).strip()
            if mode == "final":
                close_chapter()
                card = Card("", "")
                sc.items.append(card)
            if not st:
                continue
        if SKIP_RE.match(st):
            continue
        if mode == "visual":
            visual += " " + st
        elif mode == "voice":
            voice.append(st)
        elif mode in ("screen", "final") and card is not None:
            if not card.title:
                card.title = st
            elif st.lower() not in card.title.lower() and st not in card.subtitle:
                card.subtitle = (card.subtitle + " · " + st) if card.subtitle else st
    close_chapter()
    sc.items = [i for i in sc.items if not isinstance(i, Card) or i.title]
    for i, s in enumerate(sc.shots):
        s.index = i
    return sc


def parse(text: str, title: str = "") -> Script:
    if is_production_script(text):
        return _parse_production(text, title)
    sc = Script()
    chapter = 0
    text = text.replace("\r\n", "\n")
    paragraphs = re.split(r"\n\s*\n|\n(?=#)", text)
    visual, vis_chapter = "", 0          # a paragraph without [image: …] keeps its chapter's last visual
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
        if m:
            visual = m.group(1).strip()
        elif chapter != vis_chapter:
            visual = ""
        vis_chapter = chapter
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
