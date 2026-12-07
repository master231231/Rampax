"""Reads Hebrew text printed on photos (posters, strain cards, labels), on this computer.

Florence-2, which reads the English text, does not know Hebrew: it turns Hebrew into nonsense such as
"n'I9iN" or Cyrillic letters. Photos where that happens are read again by Qwen3-VL 2B Instruct (Alibaba,
Apache 2.0), a small vision-language model that knows Hebrew. It is asked only to copy the text — not to fill
in fields, which makes small models invent values. The facts are then taken from the copied text with fixed
word lists (the same way as for English), so nothing that is not printed is said.

The model writes Hebrew in visual (left-to-right) order, and small, decorated letters come out with a
mistake here and there, so lines are turned back to reading order and words are matched with tolerance.
"""
from __future__ import annotations

import difflib
import re
from pathlib import Path

HEB = re.compile(r"[֐-׿]")
FINALS = "ךםןףץ"


# ----------------------------------------------------------------------------- is there Hebrew on the photo?
def looks_hebrew(labels: list[str]) -> bool:
    """Florence-2 read text it does not know: Hebrew printed on the photo, most likely."""
    junk = 0
    for lab in labels:
        if re.search(r"[Ѐ-ӿ]", lab) or HEB.search(lab):           # Cyrillic (or real Hebrew)
            junk += 1
        elif re.search(r"\b[nNdDiI1]'[A-Za-z0-9]", lab):                    # "n'I9iN", "D'YI9I"
            junk += 1
        elif re.match(r"^\s*[:=\"“”'״]+\s*\S", lab):                         # ":THC", "::10", "=DUJI NIX" (RTL text)
            junk += 1
        elif any(re.search(r"\d", w) and re.search(r"[a-z]", w) and not re.match(r"^[A-Za-z]+\d+$", w)
                 and not re.match(r"^\d+(\.\d+)?[a-z]{1,2}$", w) for w in lab.split()):
            junk += 1                                                          # "ny7 2i0n"
    return junk >= 2


# ----------------------------------------------------------------------------- visual order → reading order
COMMON = {"זן", "זנים", "סוג", "טעם", "ארומה", "גנטיקה", "טרפנים", "פרימיום", "איכות", "מוצר", "של", "עם", "על",
          "את", "כל", "בכל", "גם", "או", "זה", "לכל", "השפעה", "השפעות", "קנאביס", "חשיש", "מתוק", "פירות"}


def _is_visual(text: str) -> bool:
    """Visual order puts the final letters (ך ם ן ף ץ) at the start of words, and common words read backwards."""
    words = re.findall(r"[\u05D0-\u05EA]{2,}", text)
    start = sum(1 for w in words if w[0] in FINALS) + 2 * sum(1 for w in words if w[::-1] in COMMON)
    end = sum(1 for w in words if w[-1] in FINALS) + 2 * sum(1 for w in words if w in COMMON)
    return start > end


def to_logical(line: str) -> str:
    """One line in visual order ("ץומח ,םיבנע") → reading order ("חמוץ, ענבים"). Latin words and numbers keep
    their own direction."""
    if not HEB.search(line):
        return line
    rev = line[::-1]
    # Latin words, numbers and the spaces/punctuation between them were reversed too: turn them back
    return re.sub(r"[A-Za-z0-9][A-Za-z0-9 .,%×x#'+\-–:]*[A-Za-z0-9%]|[A-Za-z0-9]", lambda m: m.group(0)[::-1], rev)


def logical_text(text: str) -> str:
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    if _is_visual("\n".join(lines)):
        lines = [to_logical(l) for l in lines]
    return "\n".join(lines)


# ----------------------------------------------------------------------------- facts from Hebrew text
KIND_WORDS = {"אינדיקה": "indica", "סאטיבה": "sativa", "סטיבה": "sativa", "היבריד": "hybrid", "היברידי": "hybrid",
              "היברידית": "hybrid"}
TASTE_WORDS = {
    "חמוץ": "חמצמץ", "חמוצה": "חמצמץ", "חמצמץ": "חמצמץ", "ענבים": "ענבים", "דלק": "דלק", "דלקי": "דלק",
    "דלקית": "דלק", "גזי": "דלק", "גזיג": "דלק", "אוכמניות": "אוכמניות", "מתוק": "מתוק", "מתוקה": "מתוק",
    "מתוקות": "מתוק", "מתיקות": "מתוק", "ליים": "ליים", "הדרים": "הדרים", "שמנת": "שמנת", "קרמית": "שמנת",
    "קרמי": "שמנת", "אדמה": "אדמה", "אדמתי": "אדמה", "אדמתית": "אדמה", "פלפל": "פלפל", "פלפלי": "פלפל",
    "פירותי": "פירותי", "פירותית": "פירותי", "לימון": "לימון", "תפוז": "תפוז", "מנטה": "מנטה", "וניל": "וניל",
    "שוקולד": "שוקולד", "אורן": "אורן", "עצי": "עץ", "פרחוני": "פרחים", "אגוזים": "אגוזים", "דבש": "דבש",
    "מייפל": "מייפל", "אפרסק": "אפרסק", "גויאבה": "גויאבה", "דובדבן": "דובדבן", "דובדבנים": "דובדבן",
    "תות": "תות", "בננה": "בננה", "מנגו": "מנגו", "קפה": "קפה", "תבלינים": "תבלינים", "מתובל": "תבלינים",
    "קרמל": "קרמל", "עוגיות": "עוגיות", "אננס": "אננס", "אשכולית": "אשכולית", "לבנדר": "לבנדר",
    "יער": "פירות יער",
}
TERPENE_WORDS = {"לימונן": "Limonene", "מירצן": "Myrcene", "קריופילן": "Caryophyllene", "פינן": "Pinene",
                 "לינלול": "Linalool", "הומולן": "Humulene", "טרפינולן": "Terpinolene", "אוצימן": "Ocimene"}
# sections whose words are never used: effects, prices, offers
SKIP_SECTION = re.compile(r"השפע|השפעות|מחיר|מבצע|מתנה|משלוח|הנחה")
SECTION = re.compile(r"[:：]|ארומה|טעם|גנטיקה|סוג|טרפנים|השפע")
PREFIXES = ("ו", "ה", "ב", "ל", "מ", "ש", "וה", "וב", "ול")


# common words that look like a taste word with one letter changed ("עמוקה" ~ "מתוקה")
NOT_TASTE = {"עמוקה", "עמוק", "עמוקים", "מתוקן", "מתוקנת", "עשיר", "עשירה", "ייחודי", "ייחודיים", "ייחודיים",
             "חזק", "חזקה", "רך", "רכה", "נקי", "נקייה", "טרי", "טרייה", "איכות", "מסורת"}


def _match(word: str, table: dict, cutoff: float) -> str | None:
    w = word.strip("״׳\"'.,:;!?-–")
    if w in NOT_TASTE or (w[:1] in "והבלמש" and w[1:] in NOT_TASTE):
        return None
    cands = [w] + [w[len(p):] for p in PREFIXES if w.startswith(p) and len(w) - len(p) >= 3]
    for c in cands:
        if c in table:
            return table[c]
    for c in cands:
        if len(c) >= 4:
            m = difflib.get_close_matches(c, list(table), n=1, cutoff=cutoff)
            if m:
                return table[m[0]]
    return None


def hebrew_facts(text: str) -> dict:
    """Type, aroma and flavour, terpenes and a Hebrew-only name, from copied Hebrew text."""
    lines = [l for l in text.splitlines() if l.strip()]
    kinds: list[str] = []
    tastes: list[str] = []
    terps: list[str] = []
    skipping = False
    for line in lines:
        if SKIP_SECTION.search(line):
            skipping = True
        elif SECTION.search(line):
            skipping = False
        if skipping:
            continue
        for w in re.findall(r"[א-ת״׳\"']+", line):
            k = _match(w, KIND_WORDS, 0.8)
            if k and k not in kinds:
                kinds.append(k)
            t = _match(w, TASTE_WORDS, 0.78)
            if t and t not in tastes:
                tastes.append(t)
            p = _match(w, TERPENE_WORDS, 0.8)
            if p and p not in terps:
                terps.append(p)
    if "פירות יער" in tastes and "פירותי" in tastes:
        tastes.remove("פירותי")
    kind = "hybrid" if "hybrid" in kinds and len(kinds) <= 2 else (kinds[0] if len(kinds) == 1 else "")
    name = ""
    for line in lines[:3]:                      # the big name at the top, when it is only in Hebrew
        if HEB.search(line) and not re.search(r"[A-Za-z0-9:]", line) and 1 <= len(line.split()) <= 3 \
                and not SECTION.search(line) and not SKIP_SECTION.search(line):
            name = line.strip()
            break
    return {"kinds": kinds, "kind": kind, "aroma": tastes[:6], "terpenes": terps, "name_he": name}


# ----------------------------------------------------------------------------- the reader
PROMPT = ("Transcribe all the text in this image, line by line, exactly as written. Keep Hebrew text in Hebrew. "
          "Output only the text.")


class HebrewReader:
    def __init__(self, model_dir: Path):
        import torch
        from transformers import AutoProcessor, Qwen3VLForConditionalGeneration

        self.torch = torch
        # bfloat16 is fast only on processors made for it; elsewhere float32 is faster (and needs ~8.5 GB)
        try:
            cap = torch.backends.cpu.get_cpu_capability()
        except Exception:  # noqa: BLE001
            cap = ""
        dtype = torch.bfloat16
        if "AVX512" not in str(cap).upper() and "AMX" not in str(cap).upper():
            try:
                import psutil

                if psutil.virtual_memory().available > 11e9:
                    dtype = torch.float32
            except Exception:  # noqa: BLE001
                pass
        if torch.cuda.is_available():
            dtype = torch.float16
        self.proc = AutoProcessor.from_pretrained(str(model_dir), local_files_only=True)
        self.model = Qwen3VLForConditionalGeneration.from_pretrained(
            str(model_dir), local_files_only=True, dtype=dtype).eval()
        if torch.cuda.is_available():
            self.model.to("cuda")

    def read(self, path: str) -> str:
        from PIL import Image, ImageOps

        img = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
        img.thumbnail((1100, 1100))
        if max(img.size) < 700:
            k = 900 / max(img.size)
            img = img.resize((round(img.width * k), round(img.height * k)), Image.LANCZOS)
        msgs = [{"role": "user", "content": [{"type": "image", "image": img}, {"type": "text", "text": PROMPT}]}]
        inp = self.proc.apply_chat_template(msgs, tokenize=True, add_generation_prompt=True, return_dict=True,
                                            return_tensors="pt").to(self.model.device)
        with self.torch.inference_mode():
            g = self.model.generate(**inp, max_new_tokens=320, do_sample=False, repetition_penalty=1.05)
        out = self.proc.batch_decode(g[:, inp["input_ids"].shape[1]:], skip_special_tokens=True)[0]
        return logical_text(out)
