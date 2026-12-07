"""Scene images with LCM Dreamshaper v7: 4–6 denoising steps, so a 768×432 frame takes ~20–25 s
on a laptop CPU and about a second on a GPU."""
from __future__ import annotations

STYLES = {
    "documentary": ("Cinematic documentary",
                    ", cinematic documentary film still, natural colors, soft volumetric light, shallow depth of field, "
                    "sharp focus, highly detailed, professional cinematography, 35mm"),
    "science": ("Science & technology",
                ", cinematic science documentary, clean modern lighting, blue and teal tones, macro detail, "
                "sharp focus, highly detailed, high-end production"),
    "nature": ("Nature",
               ", nature documentary photography, golden light, lush detail, telephoto lens, sharp focus, "
               "national geographic style, highly detailed"),
    "history": ("History",
                ", historical documentary scene, warm muted tones, film grain, dramatic window light, "
                "period details, cinematic, highly detailed"),
    "vintage": ("Vintage film",
                ", vintage 1970s film photograph, kodak portra colors, film grain, soft focus edges, nostalgic"),
}


class ImageGen:
    def __init__(self):
        import torch
        from diffusers import LatentConsistencyModelPipeline

        from .assets import asset_dir

        self.torch = torch
        dev = "cuda" if torch.cuda.is_available() else (
            "mps" if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available() else "cpu")
        dtype = torch.float16 if dev != "cpu" else torch.float32
        self.pipe = LatentConsistencyModelPipeline.from_pretrained(
            str(asset_dir("image-lcm")), safety_checker=None, requires_safety_checker=False, torch_dtype=dtype,
            local_files_only=True)
        self.pipe.to(dev)
        self.pipe.set_progress_bar_config(disable=True)
        self.device = dev
        self.steps = 6 if dev == "cpu" else 8

    def generate(self, prompt: str, width: int, height: int, seed: int):
        g = self.torch.Generator("cpu").manual_seed(seed)
        with self.torch.inference_mode():
            return self.pipe(prompt, width=width, height=height, num_inference_steps=self.steps,
                             guidance_scale=7.5, generator=g).images[0]
