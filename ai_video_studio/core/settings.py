"""Persistent user settings stored as JSON in the studio folder."""
from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field, fields

DEFAULT_NEGATIVE = (
    "blurry, low quality, low resolution, pixelated, jpeg artifacts, compression artifacts, "
    "overexposed, underexposed, static frame, frozen image, flickering, jitter, distorted, "
    "deformed, disfigured, bad anatomy, extra limbs, extra fingers, fused fingers, malformed hands, "
    "poorly drawn face, morphing, warping, text, watermark, logo, subtitles, signature, "
    "cluttered background, messy composition, oversaturated, cartoonish, worst quality"
)


@dataclass
class Settings:
    output_dir: str = ""              # empty = <studio root>/Generated
    models_dir: str = ""              # empty = <studio root>/Models
    default_model: str = ""           # model id from the registry
    memory_mode: str = "auto"         # auto | gpu | model_offload | sequential_offload | cpu
    precision: str = "auto"           # auto | bf16 | fp16 | fp32
    keep_model_loaded: bool = True
    default_negative_prompt: str = DEFAULT_NEGATIVE
    prompt_llm: str = ""              # id of a local LLM for the prompt assistant ("" = built-in rules)
    setup_complete: bool = False
    accepted_licenses: list[str] = field(default_factory=list)
    vae_tiling: bool = True
    video_crf: int = 16               # H.264 quality used when writing MP4 (lower = better)
    language: str = "he"              # he (Hebrew, right-to-left) | en
    translate_prompts: bool = True    # translate Hebrew prompts to English locally before generating

    @classmethod
    def load(cls) -> "Settings":
        from .paths import settings_path

        p = settings_path()
        if p.exists():
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
                known = {f.name for f in fields(cls)}
                return cls(**{k: v for k, v in data.items() if k in known})
            except Exception:
                pass
        return cls()

    def save(self) -> None:
        from .paths import settings_path

        p = settings_path()
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(asdict(self), indent=2), encoding="utf-8")
        tmp.replace(p)
