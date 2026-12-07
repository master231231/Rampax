"""Local Hebrew → English prompt translation.

The video models were trained mostly on English (and Chinese) captions, so Hebrew prompts are
translated on this computer before generation, with Helsinki-NLP's open MarianMT model
(opus-mt-tc-big-he-en, ~0.5 GB, CC-BY 4.0). No internet or cloud service is involved.
"""
from __future__ import annotations

import re
from pathlib import Path

HEB = re.compile(r"[֐-׿]")

TRANSLATOR = {
    "id": "opus-mt-he-en",
    "name": "Hebrew → English translator (OPUS-MT)",
    "repo_id": "Helsinki-NLP/opus-mt-tc-big-he-en",
    "download_gb": 0.48,
    "license_name": "CC-BY 4.0",
    "license_url": "https://huggingface.co/Helsinki-NLP/opus-mt-tc-big-he-en",
    "allow_patterns": ("config.json", "generation_config.json", "model.safetensors", "source.spm", "target.spm",
                       "tokenizer_config.json", "special_tokens_map.json", "vocab.json"),
}


def has_hebrew(text: str) -> bool:
    return bool(text and HEB.search(text))


def translator_dir() -> Path:
    from ..core.paths import models_dir

    return models_dir() / "translate" / TRANSLATOR["id"]


def translator_installed() -> bool:
    d = translator_dir()
    return (d / "model.safetensors").exists() and (d / "source.spm").exists()


def translate_he_en(text: str, holder: dict | None = None) -> str:
    """Translate Hebrew text to English. Lines/sentences are translated separately to keep detail."""
    if not has_hebrew(text):
        return text
    if not translator_installed():
        raise RuntimeError("translator-missing")
    import torch
    from transformers import MarianMTModel, MarianTokenizer

    holder = holder if holder is not None else {}
    if "mt" not in holder:
        p = str(translator_dir())
        holder["mt_tok"] = MarianTokenizer.from_pretrained(p, local_files_only=True)
        holder["mt"] = MarianMTModel.from_pretrained(p, local_files_only=True).eval()
    tok, model = holder["mt_tok"], holder["mt"]
    # Split into sentences, keep English fragments (e.g. technical words) as they are.
    parts = [s.strip() for s in re.split(r"(?<=[.!?\n])\s+", text.strip()) if s.strip()]
    heb = [s for s in parts if has_hebrew(s)]
    out: dict[str, str] = {}
    if heb:
        with torch.inference_mode():
            enc = tok(heb, return_tensors="pt", padding=True, truncation=True, max_length=400)
            gen = model.generate(**enc, num_beams=4, max_new_tokens=400)
        for src, dst in zip(heb, tok.batch_decode(gen, skip_special_tokens=True)):
            out[src] = dst.strip()
    return " ".join(out.get(s, s) for s in parts)
