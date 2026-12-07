"""Reads English words inside Hebrew narration (names such as "Gelato" or "Wedding Cake").

The Hebrew voice only knows Hebrew sounds, and the Hebrew phonemizer drops most Latin letters.
English words are turned into Hebrew phonemes here: a small dictionary of common words and
names, then spelling rules for everything else. Short all-capital words (RS11, OG, BX1) are
spelled out letter by letter, as people say them.
"""
from __future__ import annotations

import re

G = "ɡ"  # the phonemizer's g (U+0261)

WORDS = {
    "the": "da", "of": "of", "and": "end", "a": "e", "in": "in", "on": "on", "to": "tu", "x": "eks",
    "california": "kalifˈoʁnia", "genetics": "dʒenˈetiks", "genetic": "dʒenˈetik", "legacy": "lˈeɡasi",
    "art": "ˈaʁt", "top": "tˈop", "cultivars": "kˈaltivaʁs", "cultivar": "kˈaltivaʁ", "strain": "stʁˈein",
    "year": "jˈiʁ", "family": "fˈemili", "farms": "fˈaʁms", "flowers": "flˈaueʁs", "seed": "sˈid",
    "junky": "dʒˈanki", "leafly": "lˈifli", "cookies": "kˈukis", "cookie": "kˈuki", "girl": "ɡˈeʁl",
    "scout": "skˈaut", "thin": "tˈin", "mint": "mˈint", "mints": "mˈints", "sunset": "sˈanset",
    "sherbet": "ʃˈeʁbet", "sherbert": "ʃˈeʁbeʁt", "sherb": "ʃˈeʁb", "gelato": "dʒelˈato",
    "runtz": "ʁˈants", "zkittlez": "skˈitels", "wedding": "vˈedinɡ", "cake": "kˈeik",
    "triangle": "tʁˈaienɡel", "kush": "kˈuʃ", "animal": "ˈenimal", "grape": "ɡʁˈeip", "ape": "ˈeip",
    "grapefruit": "ɡʁˈeipfʁut", "biscotti": "biskˈoti", "south": "sˈaut", "florida": "flˈoʁida",
    "jealousy": "dʒˈelasi", "gary": "ɡˈeʁi", "payton": "pˈeiton", "snowman": "snˈoumen",
    "apple": "ˈepel", "fritter": "fʁˈiteʁ", "sour": "sˈauʁ", "rainbow": "ʁˈeinbou", "pink": "pˈink",
    "guava": "ɡuˈava", "permanent": "pˈeʁmanent", "marker": "mˈaʁkeʁ", "lumpy": "lˈampi",
    "lumpy's": "lˈampis", "powerzzzup": "pˈaueʁzap", "terphogz": "tˈeʁphoɡz", "gen": "dʒˈen",
    "caryophyllene": "kaʁiofˈilin", "limonene": "lˈimonin", "myrcene": "mˈiʁsin", "linalool": "linalˈul",
    "terpene": "tˈeʁpin", "terpenes": "tˈeʁpins", "indica": "ˈindika", "sativa": "satˈiva",
    "hybrid": "hˈaibʁid", "phenotype": "fˈinotaip", "og": "ˈou dʒˈi", "dna": "di en ˈei",
}

LETTERS = {
    "a": "ˈei", "b": "bˈi", "c": "sˈi", "d": "dˈi", "e": "ˈi", "f": "ˈef", "g": "dʒˈi", "h": "ˈeitʃ",
    "i": "ˈai", "j": "dʒˈei", "k": "kˈei", "l": "ˈel", "m": "ˈem", "n": "ˈen", "o": "ˈou", "p": "pˈi",
    "q": "kjˈu", "r": "ˈaʁ", "s": "ˈes", "t": "tˈi", "u": "jˈu", "v": "vˈi", "w": "dˈabelju",
    "x": "ˈeks", "y": "vˈai", "z": "zˈi",
}

_DIGRAPHS = [
    ("tch", "tʃ"), ("sch", "ʃ"), ("tion", "ʃen"), ("sh", "ʃ"), ("ch", "tʃ"), ("th", "t"), ("ph", "f"),
    ("ck", "k"), ("qu", "kv"), ("gh", G), ("wh", "v"), ("ng", "nɡ"), ("tz", "ts"),
    ("ee", "i"), ("ea", "i"), ("oo", "u"), ("ou", "au"), ("ow", "ou"), ("ai", "ei"), ("ay", "ei"),
    ("ei", "ei"), ("ey", "ei"), ("oa", "o"), ("ie", "i"), ("ue", "u"), ("ui", "u"), ("au", "o"), ("aw", "o"),
]
_SINGLE = {"a": "a", "b": "b", "d": "d", "e": "e", "f": "f", "h": "h", "i": "i", "k": "k", "l": "l", "m": "m",
           "n": "n", "o": "o", "p": "p", "q": "k", "r": "ʁ", "s": "s", "t": "t", "v": "v", "w": "v",
           "x": "ks", "z": "z", "j": "dʒ"}
_VOWELS = "aeiou"


def _rules(w: str) -> str:
    w = re.sub(r"(.)\1", r"\1", w)                       # double letters sound single
    magic = ""
    m = re.match(r"^(.*[^aeiou])?([aiou])([^aeiouwy])e$", w)
    if m and len(w) > 3:                                 # "cake", "ape": the final e lengthens the vowel
        magic = {"a": "ei", "i": "ai", "o": "o", "u": "u"}[m.group(2)]
        w = (m.group(1) or "") + "\0" + m.group(3)
    elif len(w) > 3 and w.endswith("e") and w[-2] not in _VOWELS:
        w = w[:-1]                                       # other silent final e
    out, i = [], 0
    while i < len(w):
        ch = w[i]
        if ch == "\0":
            out.append(magic)
            i += 1
            continue
        for k, v in _DIGRAPHS:
            if w.startswith(k, i):
                out.append(v)
                i += len(k)
                break
        else:
            nxt = w[i + 1] if i + 1 < len(w) else ""
            if ch == "c":
                out.append("s" if nxt in "eiy" else "k")
            elif ch == "g":
                out.append("dʒ" if nxt in "eiy" else G)
            elif ch == "y":
                out.append("j" if i == 0 else "i")
            elif ch == "u":
                after = w[i + 2] if i + 2 < len(w) else ""
                closed = nxt and nxt not in _VOWELS and (not after or after not in _VOWELS)
                out.append("a" if closed else "u")
            else:
                out.append(_SINGLE.get(ch, ""))
            i += 1
    ph = "".join(out)
    # stress: Hebrew speakers say English names with stress on the first syllable
    m = re.search(r"[aeiou]", ph)
    if m:
        ph = ph[:m.start()] + "ˈ" + ph[m.start():]
    return ph


def word_phonemes(word: str) -> str:
    """Hebrew phonemes for one Latin word (letters, maybe with digits or an apostrophe)."""
    raw = word.replace("’", "'")
    low = raw.lower()
    if low in WORDS:
        return WORDS[low]
    letters = re.sub(r"[^A-Za-z]", "", raw)
    if letters.isupper() and len(letters) <= 4 and low.strip("'s") not in WORDS:
        return " ".join(LETTERS[c] for c in letters.lower())   # RS, OG, BX, GSC, DEO
    return _rules(re.sub(r"[^a-z]", "", low))


LATIN_RE = re.compile(r"[A-Za-z][A-Za-z'’]*")


def has_latin(text: str) -> bool:
    return bool(LATIN_RE.search(text))
