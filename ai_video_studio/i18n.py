"""Interface language. Hebrew (right-to-left) is the default; English is available in Settings.

Usage:  from ..i18n import tr
        label(tr("Generate Video"))
        tr("Step {a} / {b}").format(a=1, b=20)

Strings are written in English in the code and looked up in the Hebrew table (he.py).
A missing translation falls back to English, so nothing ever breaks.
"""
from __future__ import annotations

import os

_lang: str | None = None
_missing: set[str] = set()


def lang() -> str:
    global _lang
    if _lang is None:
        env = os.environ.get("AIVS_LANG")
        if env:
            _lang = env
        else:
            try:
                from .core.settings import Settings

                _lang = Settings.load().language or "he"
            except Exception:
                _lang = "he"
    return _lang


def set_lang(code: str) -> None:
    global _lang
    _lang = code


def is_rtl() -> bool:
    return lang() == "he"


def tr(text: str) -> str:
    if lang() != "he" or not text:
        return text
    from .he import HE

    out = HE.get(text)
    if out is None:
        if os.environ.get("AIVS_I18N_DEBUG"):
            _missing.add(text)
        return text
    return out


def missing() -> set[str]:
    return set(_missing)
