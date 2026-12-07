"""Understands a short film idea written in plain Hebrew (or English), so a film can be made from photos and
one or two sentences, without writing the script line by line.

    "סרטון של דקה לטיקטוק על הזנים, רק שמות וסוג, מוזיקה אנרגטית.
     פתיחה: הזנים המובילים של קליפורניה 2026."

gives: length 60 s, vertical 9:16, short format (a sentence per photo), epic music, and an opening line.
Everything not mentioned keeps the settings on the screen.
"""
from __future__ import annotations

import re

_NUM_WORDS = {"אחת": 1, "אחד": 1, "שתי": 2, "שני": 2, "שתיים": 2, "שלוש": 3, "שלושה": 3, "ארבע": 4, "ארבעה": 4,
              "חמש": 5, "חמישה": 5, "עשר": 10, "עשרים": 20, "שלושים": 30, "ארבעים": 40, "חמישים": 50,
              "תשעים": 90, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5}

VERTICAL = r"אנכי|לאורך|טיקטוק|טיק טוק|tiktok|רילס|ריל|reels?|סטורי|סטוריז|stor(y|ies)|שורטס|shorts|9[:/]16|לטלפון|אינסטגרם"
HORIZONTAL = r"רוחבי|לרוחב|יוטיוב|youtube|16[:/]9|למחשב|לטלוויזיה"
MUSIC = [  # (words, music style of the documentary page)
    (r"בלי מוזיקה|ללא מוזיקה|no music", "none"),
    (r"אנרגטי|אנרגיה|אפי|עוצמתי|סוחף|קצבי|דרמטי|energetic|epic", "epic"),
    (r"רגוע|שקט|נינוח|רך|calm|relax", "calm"),
    (r"מסתורי|מתח|אפל|mystery|dark", "mystery"),
    (r"קסום|פליאה|מרגש|מעורר השראה|wonder", "wonder"),
]
SHORT = r"רק (את )?(השמות|שמות|שם)|שמות בלבד|שם וסוג|קצר וקולע|מהיר|רצף מהיר|בלי הסברים|just names|names only"
FULL = r"הסבר|מפורט|להסביר|תסביר|בהרחבה|עם פרטים|מידע על כל|explain|detailed"


def _duration(t: str) -> float | None:
    t = t.lower()
    if re.search(r"דקה וחצי|minute and a half", t):
        return 90.0
    if re.search(r"חצי דקה|half a minute", t):
        return 30.0
    m = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:-\s*)?(שניות|שנ'|שנייה|sec(?:onds?)?|s\b)", t)
    if m:
        return float(m.group(1).replace(",", "."))
    m = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:-\s*)?(דקות|דקה|דק'|min(?:utes?)?)", t)
    if m:
        return float(m.group(1).replace(",", ".")) * 60
    m = re.search(r"(" + "|".join(_NUM_WORDS) + r")\s+(שניות|seconds)", t)
    if m:
        return float(_NUM_WORDS[m.group(1)])
    m = re.search(r"(" + "|".join(_NUM_WORDS) + r")\s+(דקות|minutes)", t)
    if m:
        return float(_NUM_WORDS[m.group(1)]) * 60
    if re.search(r"\bדקה\b|של דקה|באורך דקה|a minute|one minute", t):
        return 60.0
    return None


def _labeled(text: str, names: str) -> str:
    m = re.search(r"(?:^|[\n.,;])\s*(?:" + names + r")\s*[:：]\s*(.+)", text)
    return m.group(1).strip().strip("\"'”„“") if m else ""


def parse_idea(text: str) -> dict:
    """What the idea asks for. Keys are present only for what was mentioned."""
    text = (text or "").strip()
    out: dict = {}
    if not text:
        return out
    low = text.lower()
    # the opening / closing lines and the title are taken out first, so their words aren't read as wishes
    intro = _labeled(text, r"פתיחה|פתיח|משפט פתיחה|opening|intro")
    outro = _labeled(text, r"סיום|סגירה|משפט סיום|ending|outro")
    title = _labeled(text, r"כותרת|שם הסרט|title")
    if not title:
        m = re.search(r"[\"“„”]([^\"“„”]{2,60})[\"“„”]", text)
        if m:
            title = m.group(1).strip()
    for part in (intro, outro, title):
        if part:
            low = low.replace(part.lower(), " ")
    if intro:
        out["intro"] = intro
    if outro:
        out["outro"] = outro
    if title:
        out["title"] = title
    d = _duration(low)
    if d:
        out["target_s"] = max(10.0, min(d, 1800.0))
    if re.search(VERTICAL, low):
        out["vertical"] = True
    elif re.search(HORIZONTAL, low):
        out["vertical"] = False
    for pat, music in MUSIC:
        if re.search(pat, low):
            out["music"] = music
            break
    if re.search(SHORT, low):
        out["detail"] = "short"
    elif re.search(FULL, low):
        out["detail"] = "full"
    if re.search(r"בלי כתוביות|ללא כתוביות|no captions|no subtitles", low):
        out["subtitles"] = False
    return out
