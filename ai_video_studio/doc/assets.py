"""Models used by the documentary maker, all open and run locally.

- Hebrew narration: Phonikud (adds Hebrew vowel marks, MIT) + "Shaul" VITS voice (MIT).
- Scene images: LCM Dreamshaper v7 (MIT), 4–6 steps, practical on a CPU.
- Image prompts: the Hebrew → English translator (OPUS-MT, CC-BY 4.0) from the prompt tools.
- Narration from photos (optional): Florence-2 base (MIT) reads the text printed on the photos.
"""
from __future__ import annotations

from pathlib import Path

DOC_ASSETS = [
    {"id": "phonikud", "name": "Phonikud (Hebrew vowel marks)", "repo_id": "Phonikud/phonikud-onnx",
     "patterns": ["phonikud-1.0.int8.onnx"], "gb": 0.31, "license_name": "MIT",
     "license_url": "https://huggingface.co/Phonikud/phonikud-onnx"},
    {"id": "phonikud-tokenizer", "name": "Phonikud tokenizer (DictaBERT)",
     "repo_id": "dicta-il/dictabert-large-char-menaked", "patterns": ["tokenizer.json"], "gb": 0.001,
     "license_name": "CC BY 4.0", "license_url": "https://huggingface.co/dicta-il/dictabert-large-char-menaked"},
    {"id": "voice-shaul", "name": "Hebrew voice “Shaul” (VITS)", "repo_id": "Phoonnx/vits-he_il-shaul-phonikud",
     "patterns": ["model.onnx", "config.json"], "gb": 0.06, "license_name": "MIT",
     "license_url": "https://huggingface.co/Phoonnx/vits-he_il-shaul-phonikud"},
    {"id": "depth", "name": "Depth Anything V2 Small (3D depth motion)",
     "repo_id": "depth-anything/Depth-Anything-V2-Small-hf",
     "patterns": ["config.json", "preprocessor_config.json", "model.safetensors"], "gb": 0.1,
     "license_name": "Apache 2.0", "license_url": "https://huggingface.co/depth-anything/Depth-Anything-V2-Small-hf"},
    {"id": "image-lcm", "name": "LCM Dreamshaper v7 (scene images)", "repo_id": "SimianLuo/LCM_Dreamshaper_v7",
     "patterns": ["model_index.json", "scheduler/*", "text_encoder/config.json", "text_encoder/model.safetensors",
                  "tokenizer/*", "unet/config.json", "unet/diffusion_pytorch_model.safetensors", "vae/*",
                  "feature_extractor/*"],
     "gb": 4.3, "license_name": "MIT", "license_url": "https://huggingface.co/SimianLuo/LCM_Dreamshaper_v7"},
]

TOTAL_GB = sum(a["gb"] for a in DOC_ASSETS)

# optional: writing the narration from the user's photos (downloaded the first time it is used)
AUTO_ASSETS = [
    {"id": "vision", "name": "Florence-2 base (describes photos, reads their text)",
     "repo_id": "florence-community/Florence-2-base",
     "patterns": ["config.json", "generation_config.json", "preprocessor_config.json", "processor_config.json",
                  "model.safetensors", "added_tokens.json", "merges.txt", "vocab.json", "tokenizer.json",
                  "tokenizer_config.json", "special_tokens_map.json"],
     "gb": 0.46, "license_name": "MIT", "license_url": "https://huggingface.co/florence-community/Florence-2-base"},
]
AUTO_GB = sum(a["gb"] for a in AUTO_ASSETS)

# optional: reading Hebrew text on photos (Florence-2 reads only Latin letters)
HEBREW_ASSET = {
    "id": "hebrew-reader", "name": "Qwen3-VL 2B (reads Hebrew text on photos)", "repo_id": "Qwen/Qwen3-VL-2B-Instruct",
    "patterns": ["config.json", "generation_config.json", "preprocessor_config.json", "video_preprocessor_config.json",
                 "chat_template.json", "model.safetensors", "merges.txt", "vocab.json", "tokenizer.json",
                 "tokenizer_config.json"],
    "gb": 4.3, "license_name": "Apache 2.0", "license_url": "https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct",
}


def asset_dir(asset_id: str) -> Path:
    from ..core.paths import models_dir

    return models_dir() / "doc" / asset_id


def asset_installed(asset_id: str) -> bool:
    return (asset_dir(asset_id) / ".aivs_complete.json").exists()


def missing_assets() -> list[dict]:
    from ..prompt.translate import translator_installed

    out = [a for a in DOC_ASSETS if not asset_installed(a["id"])]
    if not translator_installed():
        from ..prompt.translate import TRANSLATOR as t

        out.append({"id": "translator", "name": t["name"], "gb": t["download_gb"]})
    return out


def auto_ready() -> bool:
    return all(asset_installed(a["id"]) for a in AUTO_ASSETS)


def doc_ready() -> bool:
    return not missing_assets()


def documentaries_dir() -> Path:
    from ..core.paths import studio_root

    p = studio_root() / "Documentaries"
    p.mkdir(parents=True, exist_ok=True)
    return p


def font_path() -> Path:
    return Path(__file__).resolve().parent / "fonts" / "NotoSansHebrewLatin-Bold.ttf"
