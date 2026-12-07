"""Local prompt assistant.

Two engines, both fully offline:
  * Built-in director (rules): instant, no model needed. Detects what the user already specified
    (camera, lighting, style, …) and fills in the rest with cinematic defaults matched to the scene.
  * Local LLM (optional): a small instruct model (Qwen2.5 1.5B) run with transformers on the
    user's machine, asked to return a structured JSON shot description. Falls back to the rules
    engine if the model is missing or returns something unusable.

Direction controls from the UI (camera move, lighting, depth of field, motion intensity, …) are
always applied on top, so they work with every model: these video models are steered by text.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from ..core.settings import DEFAULT_NEGATIVE

# ----------------------------------------------------------------------------- direction vocabulary
CAMERA_MOVES = {
    "auto": "",
    "static": "static locked-off camera on a tripod, no camera movement",
    "slow dolly in": "slow, smooth dolly-in toward the subject",
    "dolly out": "slow dolly-out pulling away to reveal the surroundings",
    "pan left": "smooth slow pan from right to left",
    "pan right": "smooth slow pan from left to right",
    "tilt up": "slow upward tilt revealing the scene",
    "tracking shot": "steady tracking shot following the subject at a constant distance",
    "orbit": "slow orbiting camera circling around the subject",
    "crane up": "rising crane shot lifting up and over the scene",
    "zoom in": "gradual optical zoom in",
    "zoom out": "gradual optical zoom out",
    "handheld": "subtle handheld camera with natural micro-movements",
    "aerial drone": "smooth aerial drone shot gliding forward",
    "fpv": "fast FPV drone flight weaving through the scene",
}
LIGHTING = {
    "auto": "",
    "cinematic": "cinematic lighting with soft key light, gentle rim light and rich contrast",
    "golden hour": "warm golden-hour sunlight with long soft shadows and glowing highlights",
    "soft studio": "soft diffused studio lighting, clean even illumination, subtle reflections",
    "commercial": "professional commercial lighting, crisp highlights, controlled reflections",
    "dramatic low-key": "dramatic low-key lighting, deep shadows, single hard key light",
    "neon night": "vibrant neon lighting at night, colorful reflections on wet surfaces",
    "natural daylight": "natural overcast daylight, soft and realistic",
    "volumetric": "volumetric light rays through haze, atmospheric god rays",
    "blue hour": "cool blue-hour twilight ambience with soft practical lights",
}
DEPTH_OF_FIELD = {
    "auto": "",
    "shallow": "shallow depth of field, creamy bokeh, subject in crisp focus",
    "deep": "deep focus, everything sharp from foreground to background",
    "rack focus": "rack focus shifting from foreground to the subject",
}
STYLES = {
    "auto": "",
    "photorealistic": "photorealistic, true-to-life textures and materials",
    "cinematic film": "cinematic film look, 35mm anamorphic lens, subtle film grain, color graded",
    "commercial": "high-end commercial advertisement style, polished and premium",
    "documentary": "documentary style, natural and authentic",
    "anime": "high-quality anime style, clean line art, vibrant colors",
    "3d animation": "stylized 3D animation, Pixar-like rendering, soft global illumination",
    "vintage": "vintage 16mm film footage, warm faded colors, gentle grain",
}
MOTION = {
    1: "very subtle, gentle motion",
    2: "calm, slow natural motion",
    3: "natural, moderate motion",
    4: "lively, energetic motion",
    5: "fast, dynamic, high-energy motion",
}

_KEYWORDS = {
    "camera": ["dolly", "pan ", "panning", "tracking", "orbit", "crane", "zoom", "drone", "handheld",
               "static camera", "tilt", "camera move", "camera slowly", "fpv", "aerial"],
    "lighting": ["light", "lit ", "sunlight", "sunset", "sunrise", "golden hour", "neon", "shadow",
                 "glow", "illuminat"],
    "style": ["cinematic", "photoreal", "realistic", "anime", "3d", "film", "commercial", "style",
              "documentary", "vintage"],
    "dof": ["bokeh", "depth of field", "focus"],
}

_SCENE_HINTS = [
    (["product", "bottle", "watch", "perfume", "phone", "sneaker", "shoe", "car ", "jewel"],
     {"camera": "orbit", "lighting": "commercial", "style": "commercial", "dof": "shallow",
      "env": "on a clean reflective surface in a minimalist studio set"}),
    (["greenhouse", "garden", "forest", "plant", "flower", "jungle", "meadow"],
     {"camera": "slow dolly in", "lighting": "golden hour", "style": "photorealistic", "dof": "shallow",
      "env": "lush detailed foliage, drifting dust particles in the air"}),
    (["city", "street", "neon", "cyberpunk", "tokyo", "night"],
     {"camera": "tracking shot", "lighting": "neon night", "style": "cinematic film", "dof": "shallow",
      "env": "busy urban environment with reflections and atmospheric haze"}),
    (["ocean", "beach", "wave", "sea", "lake", "river", "waterfall"],
     {"camera": "aerial drone", "lighting": "golden hour", "style": "photorealistic", "dof": "deep",
      "env": "realistic water simulation with sparkling highlights and spray"}),
    (["mountain", "landscape", "desert", "canyon", "valley", "snow"],
     {"camera": "aerial drone", "lighting": "golden hour", "style": "cinematic film", "dof": "deep",
      "env": "vast epic landscape with atmospheric perspective"}),
    (["man", "woman", "person", "girl", "boy", "portrait", "face", "dancer", "chef", "people"],
     {"camera": "slow dolly in", "lighting": "cinematic", "style": "cinematic film", "dof": "shallow",
      "env": "natural believable environment around the character"}),
    (["dog", "cat", "bird", "horse", "animal", "lion", "fox", "wolf"],
     {"camera": "tracking shot", "lighting": "natural daylight", "style": "photorealistic", "dof": "shallow",
      "env": "natural habitat, detailed fur and realistic anatomy"}),
    (["food", "coffee", "dish", "cake", "drink", "cocktail"],
     {"camera": "slow dolly in", "lighting": "soft studio", "style": "commercial", "dof": "shallow",
      "env": "appetizing tabletop styling, gentle steam and fine detail"}),
    (["space", "planet", "galaxy", "astronaut", "nebula"],
     {"camera": "slow dolly in", "lighting": "dramatic low-key", "style": "cinematic film", "dof": "deep",
      "env": "deep space with stars and glowing nebulae"}),
]


def _has(text: str, group: str) -> bool:
    t = text.lower()
    return any(k in t for k in _KEYWORDS[group])


def _scene_defaults(text: str) -> dict:
    t = f" {text.lower()} "
    for keys, d in _SCENE_HINTS:
        if any(k in t for k in keys):
            return d
    return {"camera": "slow dolly in", "lighting": "cinematic", "style": "cinematic film", "dof": "shallow",
            "env": "richly detailed, coherent environment"}


def _clean(text: str) -> str:
    text = re.sub(r"\s+", " ", text.strip())
    text = re.sub(r"^(please\s+)?(create|make|generate|render|show)\s+(me\s+)?(a|an)?\s*"
                  r"(cinematic\s+|realistic\s+|short\s+)?(video|clip|shot|scene|animation)\s+(of|showing|with)\s+",
                  "", text, flags=re.I)
    return text.rstrip(".")


def direction_suffix(direction: dict) -> str:
    """Text for the explicit UI direction controls (applied to every prompt)."""
    parts = []
    cam = direction.get("camera", "auto")
    if CAMERA_MOVES.get(cam):
        parts.append(CAMERA_MOVES[cam])
    if LIGHTING.get(direction.get("lighting", "auto")):
        parts.append(LIGHTING[direction["lighting"]])
    if DEPTH_OF_FIELD.get(direction.get("dof", "auto")):
        parts.append(DEPTH_OF_FIELD[direction["dof"]])
    if STYLES.get(direction.get("style", "auto")):
        parts.append(STYLES[direction["style"]])
    mi = direction.get("motion")
    if mi:
        parts.append(MOTION.get(int(mi), ""))
    if direction.get("realistic_motion"):
        parts.append("physically accurate, realistic motion and natural physics")
    return ", ".join(p for p in parts if p)


def apply_direction(prompt: str, direction: dict) -> str:
    suffix = direction_suffix(direction)
    if not suffix:
        return prompt.strip()
    return f"{prompt.strip().rstrip('.')}. {suffix[0].upper()}{suffix[1:]}."


def rules_enhance(text: str, direction: dict | None = None) -> dict:
    direction = direction or {}
    subject = _clean(text)
    d = _scene_defaults(text)
    sections = {"scene": subject[0].upper() + subject[1:] if subject else ""}
    sections["subject_motion"] = MOTION[int(direction.get("motion") or 2)]
    if direction.get("realistic_motion", True):
        sections["subject_motion"] += ", physically accurate movement and natural physics"
    sections["environment"] = d["env"]
    cam = direction.get("camera", "auto")
    sections["camera"] = CAMERA_MOVES.get(cam) or ("" if _has(text, "camera") else CAMERA_MOVES[d["camera"]])
    light = direction.get("lighting", "auto")
    sections["lighting"] = LIGHTING.get(light) or ("" if _has(text, "lighting") else LIGHTING[d["lighting"]])
    dof = direction.get("dof", "auto")
    sections["composition"] = ", ".join(x for x in [
        "cinematic composition following the rule of thirds, balanced framing",
        DEPTH_OF_FIELD.get(dof) or ("" if _has(text, "dof") else DEPTH_OF_FIELD[d["dof"]]),
    ] if x)
    st = direction.get("style", "auto")
    sections["style"] = ", ".join(x for x in [
        STYLES.get(st) or ("" if _has(text, "style") and st == "auto" else STYLES[d["style"]]),
        "highly detailed, sharp, high dynamic range, professional color grading",
    ] if x)
    prompt = _compose(sections)
    return {"prompt": prompt, "negative_prompt": DEFAULT_NEGATIVE, "sections": sections, "engine": "built-in"}


def _compose(s: dict) -> str:
    order = ["scene", "subject_motion", "environment", "camera", "lighting", "composition", "style"]
    parts = [s[k].strip().rstrip(".") for k in order if s.get(k)]
    out = ". ".join(p[0].upper() + p[1:] for p in parts if p)
    return out + "."


# ----------------------------------------------------------------------------- local LLM
SYSTEM = (
    "You are a film director and prompt engineer for an AI text-to-video model. Rewrite the user's idea "
    "into a single vivid shot description. Keep every concrete detail the user gave; never change the "
    "subject. Describe one continuous 3-8 second shot. Answer ONLY with JSON having these string keys: "
    "scene, subject_motion, environment, camera, lighting, composition, style, negative_prompt. "
    "Each value is one concise sentence in English. negative_prompt lists visual defects to avoid."
)


def _llm_dir(llm_id: str) -> Path:
    from ..core.paths import models_dir

    return models_dir() / "llm" / llm_id


def llm_installed(llm_id: str) -> bool:
    return bool(llm_id) and (_llm_dir(llm_id) / ".aivs_complete.json").exists()


def llm_enhance(text: str, direction: dict, llm_id: str, holder: dict) -> dict:
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    path = _llm_dir(llm_id)
    if holder.get("id") != llm_id:
        holder.clear()
        dev = "cuda" if torch.cuda.is_available() else "cpu"
        dtype = torch.bfloat16 if dev == "cuda" or _cpu_bf16() else torch.float32
        holder["tok"] = AutoTokenizer.from_pretrained(str(path), local_files_only=True)
        holder["model"] = AutoModelForCausalLM.from_pretrained(str(path), torch_dtype=dtype,
                                                               local_files_only=True).to(dev).eval()
        holder["id"], holder["dev"] = llm_id, dev
    tok, model = holder["tok"], holder["model"]
    hint = direction_suffix(direction)
    user = text + (f"\nRequired direction: {hint}." if hint else "")
    msgs = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}]
    ids = tok.apply_chat_template(msgs, add_generation_prompt=True, return_tensors="pt", return_dict=True)
    ids = {k: v.to(holder["dev"]) for k, v in ids.items()}
    with torch.inference_mode():
        out = model.generate(**ids, max_new_tokens=420, do_sample=True, temperature=0.6, top_p=0.9,
                             repetition_penalty=1.05, pad_token_id=tok.eos_token_id)
    raw = tok.decode(out[0][ids["input_ids"].shape[1]:], skip_special_tokens=True)
    m = re.search(r"\{.*\}", raw, re.S)
    data = json.loads(m.group(0)) if m else {}
    keys = ["scene", "subject_motion", "environment", "camera", "lighting", "composition", "style"]
    sections = {k: str(data.get(k, "")).strip() for k in keys}
    if not sections["scene"] or sum(bool(v) for v in sections.values()) < 4:
        raise ValueError("LLM returned an unusable answer")
    # Explicit UI controls win over the LLM's choices.
    if CAMERA_MOVES.get(direction.get("camera", "auto")):
        sections["camera"] = CAMERA_MOVES[direction["camera"]]
    if LIGHTING.get(direction.get("lighting", "auto")):
        sections["lighting"] = LIGHTING[direction["lighting"]]
    neg = str(data.get("negative_prompt", "")).strip()
    negative = DEFAULT_NEGATIVE if not neg else f"{neg}, {DEFAULT_NEGATIVE}"
    return {"prompt": _compose(sections), "negative_prompt": negative, "sections": sections,
            "engine": llm_id}


def _cpu_bf16() -> bool:
    from ..core.hardware import _cpu_bf16 as f

    return f()


def enhance(text: str, direction: dict | None = None, llm_id: str = "", holder: dict | None = None,
            model_family: str = "wan") -> dict:
    direction = direction or {}
    if not text.strip():
        raise ValueError("Type an idea first.")
    from .translate import has_hebrew, translate_he_en, translator_installed

    original = None
    if has_hebrew(text):
        if not translator_installed():
            from ..i18n import tr

            raise RuntimeError(tr("Install the Hebrew → English translator on the Models page to enhance Hebrew prompts."))
        original = text
        text = translate_he_en(text, holder if holder is not None else {})
    res = _enhance_en(text, direction, llm_id, holder)
    if original:
        res["translated_from"] = original
        res["translation"] = text
    return res


def _enhance_en(text: str, direction: dict, llm_id: str, holder: dict | None) -> dict:
    if llm_id and llm_installed(llm_id):
        try:
            return llm_enhance(text, direction, llm_id, holder if holder is not None else {})
        except Exception as e:  # fall back but tell the user
            res = rules_enhance(text, direction)
            res["note"] = f"Local LLM failed ({e}); used built-in director."
            return res
    return rules_enhance(text, direction)
