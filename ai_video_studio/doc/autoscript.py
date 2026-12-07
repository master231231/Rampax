"""Writes a Hebrew narration script from the user's photos, on this computer.

For every photo:
  * Florence-2 base (Microsoft, MIT, 0.23B) describes what it shows and reads the text printed on it
    (a poster's name, a label). About 3–6 seconds per photo on a CPU.
  * The name is taken from the largest text on the photo; the type (Indica / Sativa / Hybrid) and
    terpene names are taken from the printed text when they are there.
  * The description is cleaned (no "the image is an advertisement", no text read off the picture,
    no percentages, effects or health claims) and translated to Hebrew with OPUS-MT (Apache 2.0).

The result is an ordinary script: a chapter per photo with its own [תמונה: …] line, ready to edit.

Run as a child process: python -m ai_video_studio.doc.autoscript job.json
job.json = {"photos": [...], "title": "...", "out": "script.txt"}; JSON events go to stdout.
"""
from __future__ import annotations

import difflib
import json
import re
import sys
import time
from pathlib import Path

GENERIC = {
    "california", "top", "strain", "strains", "of", "the", "premium", "collection", "thc", "cbd", "terpenes",
    "terpene", "aroma", "flavor", "flavour", "effects", "indica", "sativa", "hybrid", "edition", "new", "best",
    "year", "low", "high", "genetics", "lab", "tested", "quality", "flower", "flowers", "and", "&", "x", "/",
    "edibles", "extracts", "infused", "with", "rich", "pure", "safe", "cannabis", "medical", "vape", "cookies",
    "handcrafted", "recipe", "luxury", "packaging", "selected", "control",
}
TERPENES = ["Myrcene", "Limonene", "Caryophyllene", "Linalool", "Pinene", "Humulene", "Terpinolene", "Ocimene",
            "Bisabolol", "Nerolidol", "Valencene", "Geraniol", "Eucalyptol", "Farnesene"]
KINDS = {"indica": "אינדיקה", "sativa": "סאטיבה", "hybrid": "היבריד"}

# a sentence with any of these is about the picture as a document, or makes a claim: left out
BANNED = re.compile(
    r"text|written|writing|reads|read |word|letter|logo|font|poster|advertis|promotion|banner|brand|label|"
    r"%|\bthc\b|\bcbd\b|effect|relief|sleep|relax|euphor|uplift|medical|medicin|health|lab\b|tested|potency|"
    r"price|sale|deliver|order|design|image|picture|graphic|corner|overall|indicat|appears to|called|product|"
    r"star|crown|\d", re.IGNORECASE)
LEADS = [
    (r"^the (image|picture|photo) (is|shows|features|depicts) (a |an )?(close-up|closeup|close up)( shot)? of ",
     "A close-up of "),
    (r"^the (image|picture|photo) (is|shows|features|depicts) (a |an )?(collage|collection|grid) of ", "A collection of "),
    (r"^the (image|picture|photo) (shows|features|depicts) ", ""),
    (r"^in the (center|middle|foreground)( of the (image|picture))?, (there is|there are) ", ""),
    (r"^in the (center|middle|foreground)( of the (image|picture))?, ", ""),
    (r"^(there is|there are) ", ""),
]


# ----------------------------------------------------------------------------- reading a photo
def _height(quad) -> float:
    ys = quad[1::2]
    return max(ys) - min(ys)


def _clean_label(s: str) -> str:
    return re.sub(r"\s+", " ", s.replace("</s>", "").replace("<s>", "")).strip(" .,:-·•|")


def _nice_case(s: str) -> str:
    if s.isupper() and not re.search(r"\d", s) and len(s) > 3:
        return " ".join(w.capitalize() for w in s.split())
    return s


def pick_title(labels: list[str], quads: list) -> str:
    """The largest text that is a name, not a generic word ("TOP STRAINS 2026", "THC 26%").
    A photo with many names of the same size (a chart of strains) has no single name: ""."""
    best, best_h, cands = "", 0.0, []
    for lab, q in zip(labels, quads):
        lab = _clean_label(lab)
        words = [w for w in re.split(r"[\s·•.,]+", lab.lower()) if w]
        if not words or "%" in lab or len(lab) < 2 or len(lab) > 40:
            continue
        if all(w in GENERIC or w.isdigit() or w.strip("#").isdigit() for w in words):
            continue
        h = _height(q)
        cands.append(h)
        if h > best_h:
            best, best_h = lab, h
    if sum(1 for h in cands if h >= best_h * 0.6) >= 4:
        return ""
    return _nice_case(best)


def facts(ocr_text: str) -> dict:
    words = re.findall(r"[A-Za-z]+", ocr_text)
    low = {w.lower() for w in words}
    kinds = [k for k in KINDS if k in low]
    terps = []
    for w in words:
        m = difflib.get_close_matches(w.capitalize(), TERPENES, n=1, cutoff=0.82)
        if m and m[0] not in terps:
            terps.append(m[0])
    return {"kind": kinds[0] if len(kinds) == 1 else "", "terpenes": terps[:4]}


def describe(caption: str, title: str = "", limit: int = 2) -> list[str]:
    """English sentences about what the photo shows, without the poster talk."""
    caption = re.sub(r"\s+", " ", caption).strip()
    out = []
    for s in re.split(r"(?<=[.!?])\s+", caption):
        s = s.strip()
        # "… a cannabis plant with the word "Lantz" written in gold letters at the top." → keep the part before
        s = re.split(r",? with (the|a) (brand |strain )?(word|words|text|name|logo)\b|,? called\b|,? named\b", s)[0]
        s = re.sub(r",? ?\b(in|of|at|on) the (center|centre|middle|top|bottom|left|right|foreground|background)"
                   r"( (left|right))?( corner)?( of the (image|picture|poster))?", "", s)
        s = re.sub(r"\b(of|in) the (image|picture|poster)\b", "", s).strip()
        s = re.sub(r"\"[^\"]*\"", "", s).strip()
        for pat, rep in LEADS:
            s = re.sub(pat, rep, s, flags=re.IGNORECASE)
        s = s.strip(" ,")
        if not s or BANNED.search(s) or len(s.split()) < 4 or len(s.split()) > 28:
            continue
        if title and title.lower() in s.lower():
            continue
        s = s[0].upper() + s[1:]
        if not s.endswith("."):
            s += "."
        out.append(s)
        if len(out) >= limit:
            break
    return out


class Reader:
    """Florence-2: a description of the photo and the text printed on it."""

    def __init__(self, model_dir: Path):
        import torch
        from transformers import AutoProcessor, Florence2ForConditionalGeneration

        self.torch = torch
        self.proc = AutoProcessor.from_pretrained(str(model_dir), local_files_only=True)
        self.model = Florence2ForConditionalGeneration.from_pretrained(str(model_dir), local_files_only=True).eval()

    def _run(self, task: str, img, tokens: int):
        inp = self.proc(text=task, images=img, return_tensors="pt")
        with self.torch.inference_mode():
            g = self.model.generate(**inp, max_new_tokens=tokens, num_beams=3)
        raw = self.proc.batch_decode(g, skip_special_tokens=False)[0]
        return self.proc.post_process_generation(raw, task=task, image_size=img.size)[task]

    def read(self, path: str) -> dict:
        from PIL import Image, ImageOps

        img = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        img.thumbnail((1024, 1024))
        caption = self._run("<MORE_DETAILED_CAPTION>", img, 160)
        ocr = self._run("<OCR_WITH_REGION>", img, 300)
        labels, quads = ocr.get("labels", []), ocr.get("quad_boxes", [])
        ocr_text = " ".join(_clean_label(l) for l in labels)
        title = pick_title(labels, quads)
        return {"path": path, "caption": caption, "ocr": ocr_text, "title": title,
                "sentences": describe(caption, title), **facts(ocr_text)}


class Translator:
    """English → Hebrew with OPUS-MT. Names stay in English: they are never sent to the translator."""

    def __init__(self, model_dir: Path):
        import torch
        from transformers import MarianMTModel, MarianTokenizer

        self.torch = torch
        self.tok = MarianTokenizer.from_pretrained(str(model_dir), local_files_only=True)
        self.model = MarianMTModel.from_pretrained(str(model_dir), local_files_only=True).eval()

    def __call__(self, sentences: list[str]) -> list[str]:
        if not sentences:
            return []
        # "orange" alone is read as the fruit
        src = [re.sub(r"\borange\b(?! (slice|slices|fruit|fruits|peel)\b)", "orange-colored", s) for s in sentences]
        with self.torch.inference_mode():
            enc = self.tok(src, return_tensors="pt", padding=True, truncation=True, max_length=256)
            gen = self.model.generate(**enc, num_beams=4, max_new_tokens=200)
        out = [t.strip() for t in self.tok.batch_decode(gen, skip_special_tokens=True)]
        # the colour, not the fruit
        return [re.sub(r"(^|[\s,])(ו?)תפוזים", r"\1\2כתומים", t) for t in out]


# ----------------------------------------------------------------------------- the script
def he_list(items: list[str]) -> str:
    if len(items) < 2:
        return "".join(items)
    return ", ".join(items[:-1]) + " ו-" + items[-1]


def compose(reads: list[dict], hebrew: list[list[str]], title: str = "") -> str:
    """One chapter per photo: its name as the chapter card, then what the photo shows, in Hebrew."""
    names = list(dict.fromkeys(r["title"] for r in reads if r["title"]))
    lines: list[str] = []
    if title:
        lines.append(f"# {title}")
    pairs = list(zip(reads, hebrew))
    if reads:
        intro = [f"{title}." if title else ""]
        if not reads[0]["title"]:
            intro += hebrew[0][:1]       # a first photo without a name (an overview) opens the film
            pairs = pairs[1:]
        if len(names) >= 2:
            intro.append(f"בסרט הזה: {he_list(names[:6])}.")
        elif not title and len(intro) == 1:
            intro.append("סיור קצר בתמונות.")
        lines += [f"[תמונה: {reads[0]['path']}]", " ".join(x for x in intro if x), ""]
    for r, he in pairs:
        name = r["title"]
        if name:
            lines.append(f"# {name}")
        lines.append(f"[תמונה: {r['path']}]")
        said = []
        if name and r.get("kind"):
            said.append(f"{name}, זן {KINDS[r['kind']]}.")
        elif name:
            said.append(f"{name}.")
        said += he
        if r.get("terpenes"):
            said.append(f"בין הטרפנים: {he_list(r['terpenes'])}.")
        if not he and not r.get("terpenes"):
            said.append("כאן אפשר להוסיף כמה מילים על התמונה." if not name else "")
        lines.append(" ".join(s for s in said if s))
        lines.append("")
    if title:
        lines.append(f"# {title}")
    return "\n".join(lines).strip() + "\n"


def write_script(photos: list[str], title: str = "", emit=lambda e: None) -> str:
    from .assets import asset_dir

    t0 = time.time()
    emit({"event": "status", "message": "loading"})
    reader = Reader(asset_dir("vision"))
    reads = []
    for i, p in enumerate(photos):
        emit({"event": "progress", "i": i, "n": len(photos), "elapsed": time.time() - t0})
        reads.append(reader.read(p))
    del reader
    emit({"event": "progress", "i": len(photos), "n": len(photos), "elapsed": time.time() - t0})
    tr = Translator(asset_dir("he-writer"))
    hebrew = [tr(r["sentences"]) for r in reads]
    return compose(reads, hebrew, title)


def main(argv: list[str]) -> int:
    def emit(e):
        print(json.dumps(e, ensure_ascii=False), flush=True)

    try:
        job = json.loads(Path(argv[0]).read_text(encoding="utf-8"))
        import os

        os.environ.setdefault("HF_HUB_OFFLINE", "1")
        os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
        text = write_script(job["photos"], job.get("title", ""), emit)
        Path(job["out"]).write_text(text, encoding="utf-8")
        emit({"event": "done", "out": job["out"]})
        return 0
    except Exception as e:  # noqa: BLE001
        emit({"event": "error", "message": f"{type(e).__name__}: {e}"})
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
