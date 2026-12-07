"""Hebrew text-to-speech on this computer.

Text → Phonikud (adds vowel marks and stress) → phonemes (phonikud) → "Shaul" VITS voice (ONNX).
Runs many times faster than real time on a CPU.
"""
from __future__ import annotations

import json
import re

import numpy as np

SR = 22050


class HebrewTTS:
    def __init__(self):
        import onnxruntime as ort
        from phonikud_onnx import Phonikud

        from .assets import asset_dir

        self.dia = Phonikud(str(asset_dir("phonikud") / "phonikud-1.0.int8.onnx"))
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
