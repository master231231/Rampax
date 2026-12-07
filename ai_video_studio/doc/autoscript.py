"""Writes a Hebrew narration script from the user's photos, on this computer.

The narration explains the strain or the product, not what the picture looks like. It is built only from
facts printed on the photo (a poster, a label, a package) plus general background about them:

  * Florence-2 base (Microsoft, MIT, 0.23B) reads the text on the photo with its position, so the
    fields of a strain card can be told apart: the name (largest text), Genetics, Aroma, Flavor,
    Terpenes, the type (Indica / Sativa / Hybrid) and product words (Live Resin, Rosin, edibles, …).
    It also gives a short description, used only for the colours of the flower.
  * The Hebrew is written from those facts with fixed sentences: what a hybrid is, what aroma each
    terpene is known for, what Live Resin is. Nothing is invented about a strain: what is not printed
    on the photo is not said. Percentages, effects and health claims are never written.

The result is an ordinary script: a chapter per photo with its own [תמונה: …] line, ready to edit.

Run as a child process: python -m ai_video_studio.doc.autoscript job.json
job.json = {"photos": [...], "title": "...", "idea": "...", "out": "script.txt"}; JSON events go to stdout.
The "done" event carries the film settings the idea asked for (length, format, music; see idea.py).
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
    "terpene", "aroma", "flavor", "flavour", "flavors", "effects", "effect", "indica", "sativa", "hybrid", "edition",
    "new", "best", "year", "low", "high", "genetics", "lab", "tested", "quality", "flower", "flowers", "and", "&",
    "x", "/", "edibles", "extracts", "infused", "with", "rich", "pure", "safe", "cannabis", "medical", "vape",
    "cookies", "cookie", "handcrafted", "recipe", "luxury", "packaging", "selected", "control", "gold", "profile",
    "delicious", "longer", "lasting", "style", "potency", "balance", "energy", "relax",
}

# ----------------------------------------------------------------------------- what is said about each fact
KINDS = {"indica": "אינדיקה", "sativa": "סאטיבה", "hybrid": "היבריד"}
KIND_ABOUT = {
    "indica": "זני אינדיקה מגיעים במקור מצמחים נמוכים וקומפקטיים, עם עלים רחבים.",
    "sativa": "זני סאטיבה מגיעים במקור מצמחים גבוהים, עם עלים צרים וארוכים.",
    "hybrid": "היבריד הוא הכלאה בין זני אינדיקה לזני סאטיבה, שמשלבת תכונות משני הצדדים.",
}
TERPENES = {
    "Myrcene": "ניחוח אדמתי ומושקי", "Limonene": "ניחוח של הדרים", "Caryophyllene": "ניחוח פלפלי ומתובל",
    "Linalool": "ניחוח פרחוני, כמו לבנדר", "Pinene": "ניחוח של יער אורנים", "Humulene": "ניחוח עצי, כמו כשות",
    "Terpinolene": "ניחוח פרחוני וצמחי", "Ocimene": "ניחוח מתוק וצמחי", "Bisabolol": "ניחוח עדין של קמומיל",
    "Valencene": "ניחוח מתוק של תפוזים", "Geraniol": "ניחוח של ורדים", "Eucalyptol": "ניחוח רענן של אקליפטוס",
    "Farnesene": "ניחוח של תפוח ירוק", "Nerolidol": "ניחוח עצי ופרחוני",
}
TASTES = {
    "sweet": "מתוק", "fruity": "פירותי", "fruit": "פירותי", "citrus": "הדרים", "gassy": "דלק", "gas": "דלק",
    "fuel": "דלק", "diesel": "דיזל", "earth": "אדמה", "earthy": "אדמה", "berry": "פירות יער", "berries": "פירות יער",
    "maple": "מייפל", "peach": "אפרסק", "grape": "ענבים", "pine": "אורן", "vanilla": "וניל", "chocolate": "שוקולד",
    "cream": "שמנת", "creamy": "שמנת", "mint": "מנטה", "lemon": "לימון", "lime": "ליים", "orange": "תפוז",
    "tropical": "פירות טרופיים", "spicy": "תבלינים", "spice": "תבלינים", "pepper": "פלפל", "peppery": "פלפל",
    "floral": "פרחים", "wood": "עץ", "woody": "עץ", "herbal": "צמחי מרפא", "candy": "סוכריות", "cookie": "עוגיות",
    "banana": "בננה", "guava": "גויאבה", "cherry": "דובדבן", "strawberry": "תות", "blueberry": "אוכמניות",
    "coffee": "קפה", "cheese": "גבינה", "skunk": "סקאנק", "nutty": "אגוזים", "honey": "דבש", "mango": "מנגו",
    "melon": "מלון", "apple": "תפוח", "grapefruit": "אשכולית", "lavender": "לבנדר", "cake": "עוגה",
    "butter": "חמאה", "brownie": "בראוני", "caramel": "קרמל", "cinnamon": "קינמון", "sour": "חמצמץ",
}
EXTRACTS = [  # (words on the label, what it is)
    ("live resin", "Live Resin", "Live Resin מופקת מצמחים שהוקפאו מיד אחרי הקטיף, כדי לשמור על הטרפנים."),
    ("live rosin", "Live Rosin", "Live Rosin מופקת מצמחים טריים בחום ובלחץ בלבד, בלי ממיסים."),
    ("rosin", "Rosin", "Rosin מופקת בחום ובלחץ בלבד, בלי ממיסים."),
    ("distillate", "Distillate", "Distillate היא תמצית מזוקקת ונקייה, כמעט בלי טעם וריח משלה."),
    ("full spectrum", "Full Spectrum", "Full Spectrum היא תמצית ששומרת על מגוון רחב של רכיבי הצמח."),
    ("dry sift", "Dry Sift", "Dry Sift מופק בניעור ובסינון יבש של הטריכומות דרך רשתות דקות."),
    ("ice hash", "Ice Hash", "Ice Hash מופק במים קרים וקרח, שמפרידים את הטריכומות מהצמח."),
    ("bubble hash", "Bubble Hash", "Bubble Hash מופק במים קרים וקרח, שמפרידים את הטריכומות מהצמח."),
    ("charas", "Charas", "Charas הוא חשיש מסורתי מהודו ומנפאל, שמופק בשפשוף ידני של צמחים חיים."),
    ("live hash", "Live Hash", "Live Hash מופק מצמחים טריים שהוקפאו מיד אחרי הקטיף."),
    ("shatter", "Shatter", "Shatter היא תמצית שקופה וקשה, שנשברת כמו זכוכית."),
    ("badder", "Badder", "Badder היא תמצית במרקם קרמי, שהוקצפה בזמן ההכנה."),
]
COLORS = {"purple": "סגול", "violet": "סגול", "orange": "כתום", "green": "ירוק", "yellow": "צהוב", "red": "אדום",
          "pink": "ורוד", "white": "לבן", "frosty": "לבן", "amber": "ענבר", "lime": "ירוק בהיר"}
HEADINGS = {"genetics": "genetics", "lineage": "genetics", "cross": "genetics", "aroma": "aroma",
            "flavor": "flavor", "flavour": "flavor", "taste": "flavor", "aroma / flavor": "aroma",
            "aroma/flavor": "aroma", "terpenes": "terpenes", "effects": "skip", "effect": "skip", "thc": "skip",
            "cbd": "skip", "type": "skip"}


# ----------------------------------------------------------------------------- reading a photo
def _box(quad) -> tuple[float, float, float, float]:
    xs, ys = quad[0::2], quad[1::2]
    return min(xs), min(ys), max(xs), max(ys)


def _height(quad) -> float:
    _x0, y0, _x1, y1 = _box(quad)
    return y1 - y0


def _clean_label(s: str) -> str:
    s = re.sub(r"[®™©]", "", s.replace("</s>", "").replace("<s>", ""))
    return re.sub(r"\s+", " ", s).strip(" .,:-·•|")


def _nice_case(s: str) -> str:
    return " ".join(w.capitalize() if w.isupper() and w.isalpha() and len(w) > 3 else w for w in s.split())


def _words(lab: str) -> list[str]:
    return [w for w in re.split(r"[\s·•.,]+", lab.lower()) if w]


def _generic(w: str) -> bool:
    """A plain word, also when the text reader misspelled it ("CANNABS", "PREMIUN")."""
    if w in GENERIC or len(w) < 2 or w.isdigit() or w.strip("#").isdigit():
        return True
    return len(w) >= 5 and bool(difflib.get_close_matches(w, GENERIC, n=1, cutoff=0.8))


def pick_title(labels: list[str], quads: list) -> str:
    """The largest text that is a name, not a generic word ("TOP STRAINS 2026", "THC 26%").
    A photo with many names of the same size (a chart of strains) has no single name: ""."""
    best, best_h, cands = "", 0.0, []
    for lab, q in zip(labels, quads):
        lab = _clean_label(re.split(r"\s+[-–—]\s+", lab)[0])     # "GOLD EDITION - (Hebrew read as Latin)"
        words = _words(lab)
        if any(re.search(r"\d", w) and re.search(r"[a-z]", w) and not re.match(r"^[a-z]+\d+$", w) for w in words):
            continue                                              # misread text such as "ny7 2i0n"
        if not words or "%" in lab or len(lab) < 2 or len(lab) > 40:
            continue
        if all(_generic(w) for w in words):
            continue
        h = _height(q)
        cands.append(h)
        if h > best_h:
            best, best_h = lab, h
    if sum(1 for h in cands if h >= best_h * 0.6) >= 4:
        return ""
    bi = next((i for i, l in enumerate(labels) if _clean_label(re.split(r"\s+[-–—]\s+", l)[0]) == best), None)
    if bi is not None:
        x0, y0, x1, y1 = _box(quads[bi])
        for l, q in zip(labels, quads):
            lab = _clean_label(l)
            bx0, by0, bx1, by1 = _box(q)
            if lab == best or lab.lower() == best.lower() or not re.fullmatch(r"[A-Za-z][A-Za-z' ]+", lab):
                continue
            if all(_generic(w) for w in _words(lab)) or (by1 - by0) < best_h * 0.5:
                continue
            if bx0 < x1 and bx1 > x0 and by0 > y0 + best_h * 0.35 and by0 - y1 < best_h * 0.8:
                best = f"{best} {lab}"                          # the line right below
                break
    return _nice_case(best)


def product_title(labels: list[str], quads: list) -> str:
    """A product's name is often made of plain words ("CANNABIS" + "COOKIES"): the two largest lines."""
    items = sorted(((_height(q), _box(q), _clean_label(l)) for l, q in zip(labels, quads)
                    if _clean_label(l) and "%" not in l), key=lambda it: -it[0])
    if not items:
        return ""
    h, (x0, y0, x1, y1), name = items[0]
    # the line right above or below it, if it is part of the same name
    near = [it for it in items[1:] if it[2].lower() != name.lower() and it[0] > h * 0.3
            and (abs(it[1][3] - y0) < h * 0.6 or abs(it[1][1] - y1) < h * 0.6) and it[1][0] < x1 and it[1][2] > x0]
    parts = [(y0, name)] + ([(near[0][1][1], near[0][2])] if near else [])
    return " ".join(_nice_case(l) for _y, l in sorted(parts))


def fields(labels: list[str], quads: list) -> dict[str, list[str]]:
    """The values under each heading of a strain card ("Genetics" → "Pink Guava x", "Sunset Sherbet")."""
    items = [(_clean_label(l), _box(q)) for l, q in zip(labels, quads)]
    heads = [(HEADINGS[l.lower()], b) for l, b in items if l.lower() in HEADINGS]
    out: dict[str, list[str]] = {}
    for kind, (hx0, hy0, hx1, hy1) in heads:
        if kind == "skip":
            continue
        hh = hy1 - hy0
        below = [b[1] for _k, b in heads if b[1] > hy0 + hh * 0.5 and b[0] < hx1 and b[2] > hx0]
        stop = min(below) if below else float("inf")
        vals = []
        for lab, (x0, y0, x1, y1) in sorted(items, key=lambda it: it[1][1]):
            if lab.lower() in HEADINGS or y0 < hy0 + hh * 0.5 or y0 >= stop:
                continue
            if x0 >= hx1 or x1 <= hx0 or (y1 - y0) > hh * 2.2 or y0 > hy1 + hh * 6:
                continue
            vals.append(lab)
        if vals:
            out.setdefault(kind, []).extend(vals)
    return out


def parents(values: list[str]) -> list[str]:
    s = " ".join(values)
    parts = [p.strip(" ,") for p in re.split(r"\s+[x×X]\s*(?=\S)|\s+[x×X]$|\s*×\s*", s) if p.strip(" ,")]
    return parts if 2 <= len(parts) <= 3 else []


def tastes(values: list[str]) -> list[str]:
    out = []
    for w in re.findall(r"[A-Za-z]+", " ".join(values).lower()):
        he = TASTES.get(w)
        if he and he not in out:
            out.append(he)
    return out


def flower_colors(caption: str) -> list[str]:
    """Colours of the flower itself, from sentences about the plant (not the background or the text)."""
    out = []
    for s in re.split(r"(?<=[.!?])\s+", caption):
        low = re.split(r"\b(?:on|against|with|in front of) (?:a|an|the) [\w\s-]*?background|\bthe background\b",
                       s.lower())[0]
        if not re.search(r"\b(bud|buds|flower|flowers|leaves|plant|hairs|pistils|nug|nugs)\b", low):
            continue
        if re.search(r"background|smoke|text|letter|font|logo|written|bag|box|jar|banner|crown|sky", low):
            continue
        for w in re.findall(r"[a-z]+", low):
            he = COLORS.get(w)
            if he and he not in out:
                out.append(he)
    return out[:3]


def facts(ocr_text: str, labels: list[str] | None = None, quads: list | None = None, caption: str = "") -> dict:
    words = re.findall(r"[A-Za-z]+", ocr_text)
    low_text = " ".join(w.lower() for w in words)
    low = set(low_text.split())
    f = fields(labels or [], quads or [])
    if not f.get("genetics"):
        for lab in labels or []:
            lab = _clean_label(lab)
            if re.fullmatch(r"[A-Z][\w' #.-]*(\s+[x×X]\s+[A-Z][\w' #.-]*){1,2}", lab) and len(lab) < 60:
                f["genetics"] = [lab]
                break
    # "No Added Distillate", "no solvents": what a product does not contain is not one of its kinds
    low_text = re.sub(r"\bno (added )?\w+", " ", low_text)
    low = set(low_text.split())
    terps = []
    for w in re.findall(r"[A-Za-z]+", " ".join(f.get("terpenes", [])) or ocr_text):
        m = difflib.get_close_matches(w.capitalize(), list(TERPENES), n=1, cutoff=0.82)
        if m and m[0] not in terps:
            terps.append(m[0])
    if not f.get("terpenes") and len(terps) < 2:
        terps = []          # one terpene word alone (an award category, a slogan) is not the strain's profile
    extracts, seen = [], set()
    for key, name, about in EXTRACTS:
        if all(w in low for w in key.split()) and not any(key in s for s in seen):
            extracts.append((name, about))
            seen.add(key)
    product = ""
    if {"hashish", "hash", "charas"} & low:
        product = "hash"
    elif {"edibles", "edible", "gummies"} & low or ({"cookies", "brownies", "chocolate"} & low and "infused" in low):
        product = "edibles"
    elif {"vape", "cartridge", "cart", "pen"} & low:
        product = "vape"
    elif extracts or {"extract", "extracts", "concentrate", "concentrates"} & low:
        product = "extracts"
    elif "flower" in low and ({"collection", "premium"} & low) and "strain" not in low:
        product = "flower"
    kinds = [k for k in KINDS if k in low or any(abs(len(w) - len(k)) <= 1 and difflib.SequenceMatcher(None, w, k).ratio() >= 0.8
                                                 for w in low)]          # "HYBIRD", "INDlCA"
    return {
        "kinds": kinds,
        "kind": kinds[0] if len(kinds) == 1 else "",
        "terpenes": terps[:4],
        "parents": parents(f.get("genetics", [])),
        "aroma": tastes(f.get("aroma", []) + f.get("flavor", [])),
        "product": product,
        "extracts": extracts,
        "product_tastes": tastes([ocr_text]) if product == "edibles" else [],
        "top_list": bool(re.search(r"\btop (\d+ )?strains?\b", low_text)),
        "year": (re.findall(r"\b20[2-3]\d\b", ocr_text) or [""])[0],
        "colors": flower_colors(caption),
    }


class Reader:
    """Florence-2: the text printed on the photo, with positions, and a short description."""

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
        if max(img.size) < 700:                   # small pictures: enlarge, so small print can be read
            k = 900 / max(img.size)
            img = img.resize((round(img.width * k), round(img.height * k)), Image.LANCZOS)
        ocr = self._run("<OCR_WITH_REGION>", img, 400)
        caption = self._run("<MORE_DETAILED_CAPTION>", img, 160)
        labels, quads = ocr.get("labels", []), ocr.get("quad_boxes", [])
        ocr_text = " ".join(_clean_label(l) for l in labels)
        info = facts(ocr_text, labels, quads, caption)
        title = pick_title(labels, quads)
        if info["product"] and (not title or all(_generic(w) for w in _words(title))):
            title = product_title(labels, quads)
        from .hebrew_ocr import looks_hebrew

        return {"path": path, "ocr": ocr_text, "title": name_from_file(path, title), "hebrew_seen": looks_hebrew(labels),
                **info}


FILE_JUNK = {"img", "image", "photo", "pic", "picture", "dsc", "dscn", "pxl", "screenshot", "whatsapp", "edited",
             "copy", "final", "new", "info", "year", "poster", "card", "edit", "scan", "untitled", "file", "the"}


def name_from_file(path: str, title: str) -> str:
    """Photo files are often named after what they show ("07_Gary_Payton.png"). When the name read on the
    photo is part of the file's name ("Payton"), or nothing was read, the file's name gives the whole name."""
    stem = re.sub(r"^[\d\s._-]+", "", Path(path).stem)
    words = [w for w in re.split(r"[\s_.-]+", stem) if w]
    if not words or len(words) > 5 or any(w.lower() in FILE_JUNK for w in words):
        return title
    if any(re.search(r"\d", w) and re.search(r"[A-Za-z]", w) and len(w) > 6 for w in words) or \
            not any(re.fullmatch(r"[A-Za-z']{3,}", w) for w in words):
        return title                              # "IMG2034", "8EA71461", "20240512"
    fname = " ".join(w.capitalize() if w.islower() else w for w in words)
    if not title:
        return fname
    flat = lambda t: re.sub(r"[^a-z0-9]", "", t.lower())
    fw = [flat(w) for w in words]
    tw = [flat(w) for w in title.split() if flat(w)]
    close = lambda a: any(a == b or (len(a) > 3 and difflib.SequenceMatcher(None, a, b).ratio() >= 0.75) for b in fw)
    if flat(title) == flat(fname) or (tw and all(close(a) for a in tw)):
        return fname
    return title


# ----------------------------------------------------------------------------- the script
def he_list(items: list[str]) -> str:
    """"A, B ו-C" (a hyphen before a Latin word, none before a Hebrew one)."""
    if len(items) < 2:
        return "".join(items)
    last = items[-1]
    joint = "ו-" if re.match(r"[A-Za-z0-9]", last) else "ו"
    return ", ".join(items[:-1]) + " " + joint + last


def _to(name: str) -> str:
    return ("ל-" if re.match(r"[A-Za-z0-9]", name) else "ל") + name


def explain(r: dict, said_before: set, level: int = 3) -> list[str]:
    """Sentences about one strain or product, from what is printed on its photo.

    level 3 says everything; lower levels leave out first the general background (what terpenes are),
    then the explanations (what a hybrid is, how Live Resin is made), then the extra facts — so a film with
    a set length can be made shorter without losing the main facts."""
    name = r["title"]
    out: list[str] = []

    def add(lv: int, text: str, mark: str = ""):
        if lv <= level and (not mark or mark not in said_before):
            out.append(text)
            if mark:
                said_before.add(mark)

    product = r.get("product")
    first = {
        "edibles": "מוצרי מאכל, שבהם הקנאביס משולב במתכון עצמו.",
        "hash": "תמצית שמופקת מהטריכומות, השערות הדביקות שעל התפרחת, ונדחסת לגוש.",
        "vape": "מוצרי אידוי, שבהם התמצית מתחממת ולא נשרפת.",
        "extracts": "תמציות, כלומר החומרים הפעילים והטרפנים שהופרדו מהצמח.",
        "flower": "תפרחות מיובשות של הצמח, כמו שהן אחרי הייבוש והייבון.",
    }.get(product or "")
    if first:
        add(0, f"{name}: {first}" if name else ("חשיש הוא " + first if product == "hash" else first))
        if product == "edibles" and r.get("product_tastes"):
            add(1, f"בסדרה יש טעמים כמו {he_list(r['product_tastes'][:5])}.")
    elif name and r.get("kind"):
        add(0, f"{name} הוא זן {KINDS[r['kind']]}.")
    elif name:
        add(0, f"{name}.")

    if r.get("extracts"):
        names = [n for n, _a in r["extracts"]]
        if product == "hash":
            add(1, f"יש כמה סוגים נפוצים: {he_list(names)}." if len(names) > 1 else f"הסוג: {names[0]}.")
        else:
            add(1, f"בסדרה יש כמה סוגי תמציות: {he_list(names)}." if len(names) > 1 else
                f"התמצית היא {names[0]}.")
        for _n, a in r["extracts"][:4]:
            add(2, a)
    if product and len(r.get("kinds", [])) >= 2:
        add(1, f"יש גרסאות {he_list([KINDS[k] for k in r['kinds']])}.")
        add(3, "אינדיקה וסאטיבה הן שתי המשפחות הגדולות של הצמח, והיבריד הוא הכלאה ביניהן.", "kinds-all")
    elif r.get("kind"):
        add(2, KIND_ABOUT[r["kind"]], r["kind"])

    if not product and name and r.get("top_list"):
        add(2, f"הוא מופיע ברשימת הזנים המובילים של {r['year']}." if r.get("year") else
            "הוא מופיע ברשימת הזנים המובילים.")
    if r.get("parents"):
        p = r["parents"]
        add(1, f"הגנטיקה שלו היא הכלאה בין {p[0]} {_to(p[1])}." if len(p) == 2 else
            f"הגנטיקה שלו משלבת את {he_list(p)}.")
    if r.get("aroma"):
        add(1, f"בניחוח ובטעם יש נגיעות של {he_list(r['aroma'][:5])}.")
    if r.get("colors") and not product:
        add(2, f"התפרחות שלו בגוונים של {he_list(r['colors'])}.")
    if r.get("terpenes"):
        t = r["terpenes"]
        add(3, "טרפנים הם החומרים שנותנים לכל זן את הריח והטעם שלו.", "terpenes")
        add(1, f"הטרפנים הבולטים בו: {he_list(t)}." if not product else f"הטרפנים: {he_list(t)}.")
        notes = [f"{x} מוכר ב{TERPENES[x]}" for x in t[:2]]
        add(2, notes[0] + (f", ו-{notes[1]}." if len(notes) > 1 else "."))
    return out


SHORT_FROM = 13      # this many photos or more: one short sentence per photo, no chapter cards


def compose_short(reads: list[dict], title: str = "", intro_text: str = "", outro_text: str = "") -> str:
    """Many photos (a series of strain cards): a quick film, one sentence per photo — its name and type."""
    lines: list[str] = [f"# {title}"] if title else []
    named = [r for r in reads if r["title"]]
    kinds = [k for k in KINDS if any(r.get("kind") == k for r in reads)]
    intro = [f"{title}." if title else "", f"{len(named)} זנים, אחד אחרי השני." if len(named) >= 2 else ""]
    if len(kinds) >= 2:
        intro.append(f"ליד כל שם מופיע הסוג: {he_list([KINDS[k] for k in kinds])}.")
    if intro_text:
        intro = [intro_text]
    lines += ["[תמונה: " + "; ".join(r["path"] for r in reads[:4]) + "]", " ".join(x for x in intro if x), ""]
    for r in reads:
        name = r["title"]
        if not name:
            continue
        line = f"{name}, {KINDS[r['kind']]}." if r.get("kind") else f"{name}."
        lines += [f"[תמונה: {r['path']}]", line, ""]
    if outro_text:
        lines += ["[תמונה: " + "; ".join(r["path"] for r in reads[-4:]) + "]", outro_text, ""]
    if title:
        lines.append(f"# {title}")
    return "\n".join(lines).strip() + "\n"


def compose(reads: list[dict], title: str = "", detail: str | None = None, level: int = 3,
            intro_text: str = "", outro_text: str = "") -> str:
    """One chapter per photo: its name as the chapter card, then an explanation of the strain or product.
    Many photos (or detail="short") make a short film instead: see compose_short."""
    if detail == "short" or (detail is None and len(reads) >= SHORT_FROM):
        return compose_short(reads, title, intro_text, outro_text)
    names = list(dict.fromkeys(r["title"] for r in reads if r["title"]))
    said: set = set()
    lines: list[str] = []
    if title:
        lines.append(f"# {title}")
    pairs = list(reads)
    if reads:
        intro = [f"{title}." if title else ""]
        if not reads[0]["title"]:
            pairs = pairs[1:]                # a first photo without a name (an overview) opens the film
        if len(names) >= 2:
            intro.append(f"בסרט הזה: {he_list(names[:6])}.")
        elif not title:
            intro.append("סיור קצר בין הזנים והמוצרים.")
        if intro_text:
            intro = [intro_text]
        lines += [f"[תמונה: {reads[0]['path']}]", " ".join(x for x in intro if x), ""]
    for r in pairs:
        if r["title"]:
            lines.append(f"# {r['title']}")
        lines.append(f"[תמונה: {r['path']}]")
        said_now = explain(r, said, level)
        lines.append(" ".join(said_now) if said_now else "כאן אפשר לכתוב כמה מילים על הזן או המוצר.")
        lines.append("")
    if outro_text:
        lines += ["[תמונה: " + "; ".join(r["path"] for r in reads[-4:]) + "]", outro_text, ""]
    if title:
        lines.append(f"# {title}")
    return "\n".join(lines).strip() + "\n"


def plan(reads: list[dict], title: str = "", idea: str = "") -> tuple[str, dict]:
    """The script and the film settings for photos and a short idea ("סרטון של דקה לטיקטוק, רק שמות").

    With a length: the full format (a chapter and an explanation per photo) when there is time for it,
    with fewer explanations as needed; else the short format (a sentence per photo). The narration speed
    is fitted to the length when the film is built (target_s)."""
    from .idea import parse_idea
    from .script import estimate, parse

    want = parse_idea(idea)
    title = want.get("title") or title
    intro, outro = want.get("intro", ""), want.get("outro", "")
    target = want.get("target_s")
    detail = want.get("detail")
    named = max(1, sum(1 for r in reads if r["title"]))
    if detail is None and target:
        detail = "short" if target / named < 6 else "full"

    def length(text: str) -> float:
        # the general estimate runs ~10% long for chaptered scripts with English names (measured on real builds)
        return estimate(parse(text, title))["film_s"] * (1.0 if "\n# " not in text.strip("# ") else 0.9)

    text = compose(reads, title, detail, 3, intro, outro)
    # the narration speed is fitted later (up to 1.3× faster), so the text may run a little long
    if target and detail != "short" and length(text) > target * 1.25:
        for level in (2, 1, 0):
            text = compose(reads, title, "full", level, intro, outro)
            if length(text) <= target * 1.25:
                break
        else:
            if want.get("detail") != "full" and length(text) > target * 1.3:
                text = compose(reads, title, "short", 3, intro, outro)
    settings = {k: want[k] for k in ("target_s", "vertical", "music", "subtitles") if k in want}
    if want.get("title"):
        settings["title"] = want["title"]
    settings["film_s"] = round(length(text))
    return text, settings


def write_script(photos: list[str], title: str = "", emit=lambda e: None, idea: str = "") -> tuple[str, dict]:
    from .assets import asset_dir, asset_installed

    t0 = time.time()
    emit({"event": "status", "message": "loading"})
    reader = Reader(asset_dir("vision"))
    reads = []
    for i, p in enumerate(photos):
        emit({"event": "progress", "i": i, "n": len(photos), "elapsed": time.time() - t0})
        reads.append(reader.read(p))
    del reader
    emit({"event": "progress", "i": len(photos), "n": len(photos), "elapsed": time.time() - t0})
    # photos with Hebrew text: read again with the Hebrew reader, if it is installed
    hebrew = [r for r in reads if r.get("hebrew_seen")]
    skipped = 0
    if hebrew and asset_installed("hebrew-reader"):
        import gc

        gc.collect()
        from .hebrew_ocr import HebrewReader

        emit({"event": "status", "message": "hebrew"})
        hr = HebrewReader(asset_dir("hebrew-reader"))
        for i, r in enumerate(hebrew):
            emit({"event": "hebrew", "i": i, "n": len(hebrew), "elapsed": time.time() - t0})
            try:
                merge_hebrew(r, hr.read(r["path"]))
            except Exception as e:  # noqa: BLE001 — one unreadable photo should not stop the film
                emit({"event": "warning", "message": f"{Path(r['path']).name}: {e}"})
        emit({"event": "hebrew", "i": len(hebrew), "n": len(hebrew), "elapsed": time.time() - t0})
    else:
        skipped = len(hebrew)
    text, settings = plan(reads, title, idea)
    settings["hebrew_unread"] = skipped
    return text, settings


def merge_hebrew(r: dict, text: str) -> None:
    """Adds what the Hebrew text says to what was read in English (English wins where both say something)."""
    from .hebrew_ocr import hebrew_facts

    h = hebrew_facts(text)
    r["hebrew_text"] = text
    if not r.get("kind") and h["kind"] and not r.get("product"):
        r["kind"] = h["kind"]
    if not r.get("kinds"):
        r["kinds"] = h["kinds"]
    r["aroma"] = list(dict.fromkeys((r.get("aroma") or []) + h["aroma"]))[:6]
    if not r.get("terpenes") and len(h["terpenes"]) >= 2:
        r["terpenes"] = h["terpenes"][:4]
    if not r.get("title") and h["name_he"]:
        r["title"] = h["name_he"]


def main(argv: list[str]) -> int:
    def emit(e):
        print(json.dumps(e, ensure_ascii=False), flush=True)

    try:
        job = json.loads(Path(argv[0]).read_text(encoding="utf-8"))
        import os

        os.environ.setdefault("HF_HUB_OFFLINE", "1")
        os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
        text, settings = write_script(job["photos"], job.get("title", ""), emit, job.get("idea", ""))
        Path(job["out"]).write_text(text, encoding="utf-8")
        emit({"event": "done", "out": job["out"], "settings": settings})
        return 0
    except Exception as e:  # noqa: BLE001
        emit({"event": "error", "message": f"{type(e).__name__}: {e}"})
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
