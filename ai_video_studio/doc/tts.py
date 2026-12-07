"""Hebrew text-to-speech on this computer.

Text → Phonikud (adds vowel marks and stress) → phonemes (phonikud) → "Shaul" VITS voice (ONNX).
Runs many times faster than real time on a CPU.
"""
from __future__ import annotations

import json
import re

import numpy as np

SR = 22050


def _phonikud(model_path, tokenizer_path):
    """Phonikud with its tokenizer read from disk (the package would fetch it from the internet)."""
    import phonikud_onnx.model as pm
    from phonikud_onnx import Phonikud
    from tokenizers import Tokenizer

    class _LocalTokenizer:
        @staticmethod
        def from_pretrained(_name, *a, **k):
            return Tokenizer.from_file(str(tokenizer_path))

    real = pm.Tokenizer
    pm.Tokenizer = _LocalTokenizer
    try:
        return Phonikud(str(model_path))
    finally:
        pm.Tokenizer = real


class HebrewTTS:
    def __init__(self):
        import onnxruntime as ort

        from .assets import asset_dir

        self.dia = _phonikud(asset_dir("phonikud") / "phonikud-1.0.int8.onnx",
                             asset_dir("phonikud-tokenizer") / "tokenizer.json")
        vd = asset_dir("voice-shaul")
        cfg = json.loads((vd / "config.json").read_text(encoding="utf-8"))
        self.map = cfg["phoneme_id_map"]
        self.sr = cfg.get("audio", {}).get("sample_rate", SR)
        inf = cfg.get("inference", {})
        self.noise = float(inf.get("noise_scale", 0.667))
        self.noise_w = float(inf.get("noise_w", 0.8))
        so = ort.SessionOptions()
        so.log_severity_level = 3
        self.sess = ort.InferenceSession(str(vd / "model.onnx"), so, providers=["CPUExecutionProvider"])

    def _ids(self, phonemes: str) -> list[int]:
        def g(k):
            v = self.map[k]
            return v if isinstance(v, list) else [v]

        out = g("^")
        for ch in phonemes:
            if ch in self.map:
                out += g(ch) + g("_")
        return out + g("$")

    @staticmethod
    def clean(text: str) -> str:
        text = re.sub(r"[\[\]{}<>*_#|\"“”„]", " ", text)
        text = text.replace("–", ",").replace("—", ",")
        return re.sub(r"\s+", " ", text).strip()

    def synth(self, text: str, speed: float = 1.0) -> np.ndarray:
        import phonikud

        text = self.clean(text)
        if not text:
            return np.zeros(int(self.sr * 0.3), np.float32)
        voc = self.dia.add_diacritics(text)
        ph = phonikud.phonemize(voc)
        x = np.array([self._ids(ph)], dtype=np.int64)
        audio = self.sess.run(None, {
            "input": x, "input_lengths": np.array([x.shape[1]], dtype=np.int64),
            "scales": np.array([self.noise, 1.0 / max(0.5, speed), self.noise_w], dtype=np.float32),
        })[0].squeeze().astype(np.float32)
        peak = float(np.abs(audio).max()) or 1.0
        return audio / peak * 0.92
