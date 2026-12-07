# AI Video Studio

A private desktop studio for AI video generation that runs **entirely on your own computer**.
You describe a scene, or give it an image, and it renders an MP4 with open-weight video models
running through PyTorch on your GPU (or CPU).

- No cloud APIs (no Runway, Kling, Veo, Replicate, Fal, hosted GPUs, accounts or subscriptions).
- No web server, no localhost HTTP, and no open network ports. The GUI talks to the inference
  engine through a child process's stdin/stdout pipes.
- The network is used only when you click **Download** for a model. Inference runs with Hugging
  Face offline mode forced on, so the app works without internet once a model is installed.
- Videos, prompts and history are stored locally in `Documents/AI-Video-Studio/`.
- The interface is in **Hebrew (right-to-left) by default**, with English available in Settings.
  Hebrew prompts are translated to English on your computer before generation.

> **מדריך מלא בעברית:** [docs/GUIDE_HE.md](docs/GUIDE_HE.md). The same guide is in the app under **מדריך** (Help).

---

## Quick start

**Windows, one click:** download the ZIP, extract it, and double-click **`START.bat`**. It installs
Python 3.12 for the current user if needed (winget, falling back to python.org), copies the app to
`%USERPROFILE%\AIVideoStudio` (a short path, which avoids 260-character path errors while installing
PyTorch), installs everything, adds an **AI Video Studio** desktop shortcut and opens the app.

| | Windows | Linux / macOS |
|---|---|---|
| Install | double-click `START.bat` (or `install.bat`) | `./install.sh` |
| Launch | desktop shortcut, or `run.bat` | `./run.sh` |

Linux/macOS require Python 3.10–3.13. The installer:

1. Detects your hardware: OS, CPU, GPU, VRAM, RAM, disk, CUDA driver.
2. Checks GPU compatibility and installs the matching PyTorch build (CUDA 12.8/12.6/11.8, ROCm,
   Apple MPS or CPU).
3. Checks disk space.
4. Recommends the best model for your hardware.
5. Downloads the model weights from the official Hugging Face repository, showing the license
   (with `--model auto`, or later from the setup wizard).
6. Installs dependencies into a private `.venv`.
7. Verifies that the model loads.
8. Runs a short test generation.

`python install.py --model auto` does steps 1–8 in one go. Otherwise the **setup wizard** handles
steps 4–8 on first launch.

## Choosing a model for your hardware

The app inspects your machine and picks a model automatically. The logic is in
`ai_video_studio/core/models.py`, and you can see it with `python -m ai_video_studio cli recommend`.

| Your hardware | Recommended | Why |
|---|---|---|
| NVIDIA 24 GB+ (RTX 3090/4090/5090, A6000) | **Wan 2.2 TI2V 5B** | Native 720p at 24 fps, text + image to video, cinematic camera language. Best quality that fits consumer cards. |
| NVIDIA 80 GB (H100/A100) | **HunyuanVideo 13B** | Highest realism among open models; needs workstation-class VRAM. |
| NVIDIA 8–16 GB (RTX 3060–4080) | **Wan 2.1 1.3B** (+ VACE 1.3B for image-to-video) | Strong motion and prompt following at 480p. Runs fully on 12 GB, or with offload on 8 GB. |
| Apple Silicon, 32 GB+ | Wan 2.2 TI2V 5B (MPS) | Fits in unified memory. Slower than an NVIDIA GPU. |
| No GPU / GPU under 6 GB | Wan 2.1 1.3B on CPU | Works, but slowly (see the measured numbers below). |

Also available: **LTX-Video 2B** (fastest, good image-to-video) and **CogVideoX 5B**
(720×480 at 8 fps). If no model fits, the app says so and explains why. It never falls back to a
cloud service.

Model licenses: Wan 2.1/2.2 — Apache 2.0 · LTX-Video — LTX-Video Open Weights License ·
CogVideoX — CogVideoX License · HunyuanVideo — Tencent Hunyuan Community License (not licensed in
the EU, UK or South Korea). The app shows the license before every download.

## Features

- **Text → Video and Image → Video.** Image-to-video keeps the reference image as the first frame
  and identity anchor. Drop in an image, then describe the motion.
- **Settings per model.** Resolution, aspect ratio (16:9 / 9:16 / 1:1), duration and frame rate.
  The app only offers values the selected model supports, and it snaps frame counts to the
  model's 4k+1 / 8k+1 rule.
- **Frame rate.** Videos render at the model's native fps. 24/30/60 fps outputs are produced with
  real motion-compensated interpolation (FFmpeg `minterpolate`).
- **Optional 1080p.** No open model listed here renders native 1080p, so 1080p is offered as an
  honest, labelled Lanczos upscale of the finished video.
- **Prompt assistant.** Enhance expands a short idea into scene, subject motion, environment,
  camera, lighting, composition, style and a negative prompt. It runs locally: a built-in rules
  engine by default, or an optional small local LLM (Qwen2.5 1.5B, downloadable from the Models
  page).
- **Camera and look controls.** Static, dolly in/out, pan, tilt, tracking, orbit, crane, zoom,
  handheld, drone/FPV; lighting presets; depth of field; style; motion intensity; realistic motion.
  These models are steered by text, so the controls are written into the prompt, and they work
  with every model.
- **Advanced settings.** Seed (with dice/random), steps, guidance (CFG) and negative prompt, shown
  only when the model supports it.
- **Live progress.** Stage display (understanding prompt, loading model, generating, decoding,
  encoding MP4), step counter and ETA, plus **Pause/Resume** (between denoising steps),
  **Cancel** (cooperative, with a hard stop if the engine doesn't respond) and **Retry/Re-roll**.
  You can queue several jobs.
- **Library.** Thumbnail gallery with search, a preview player, and metadata (date, model,
  resolution, duration, seed, render time). Buttons for Export MP4 (optionally with fps
  conversion or upscaling), Reuse settings, Show in folder and Delete.
- **History.** Every generation, including failed and cancelled ones, with error details, Retry
  and Reuse.
- **Models page.** Hardware report, compatibility rating for each model, license links,
  download with progress/speed/ETA and file verification, remove.
- **Documentary maker.** Write a Hebrew narration script and get a complete film (minutes long): Hebrew
  narration (Phonikud vowel marks + the "Shaul" VITS voice, both MIT, ONNX Runtime, faster than real time on
  a CPU), one AI image per sentence (LCM Dreamshaper v7, MIT, ~25 s per 768×432 image on a laptop CPU) with
  Ken Burns camera moves and crossfades, animated DNA title/chapter cards, burned-in right-to-left Hebrew
  captions plus an `.srt` file, and a locally synthesised ambient score (or your own music) ducked under the
  narration. `# Title` lines start chapters; `[תמונה: …]` sets the visuals of a paragraph. Builds resume where
  they stopped. A 10-minute film takes about 1.5 hours on a CPU. Output: `Documents/AI-Video-Studio/Documentaries/`.
- **Hebrew interface.** Full right-to-left Hebrew UI with tooltips and a built-in Help page that
  explains every screen and control. You can type prompts in Hebrew: they are translated to
  English locally with the open OPUS-MT model (Helsinki-NLP/opus-mt-tc-big-he-en, CC-BY 4.0,
  ~0.5 GB, under a second on CPU), because the video models follow English prompts best. The
  Library shows both your original text and the final prompt. Switch to English under
  Settings → Language.
- **Settings.** Language, Hebrew prompt translation, output and model folders, memory mode (auto / full GPU / model offload /
  sequential offload / CPU), precision, keep-model-loaded, VAE tiling, MP4 quality, default
  negative prompt.

## Architecture

```
┌──────────────────────── GUI process (PySide6) ────────────────────────┐
│ MainWindow ─ Create · Library · History · Models · Settings · Wizard  │
│ JobManager (queue, pause/cancel/retry) ── Library (SQLite)            │
└──────────────┬──────────────────────────────────────┬─────────────────┘
               │ JSON lines over stdin/stdout pipes   │ QProcess
┌──────────────▼─────────── engine worker ───┐   ┌────▼──── downloader ────────┐
│ HF_HUB_OFFLINE=1 · Diffusers + PyTorch     │   │ huggingface_hub, official   │
│ memory planner: gpu / offload / cpu        │   │ repos, size verification    │
│ staged text-encoding (low-RAM machines)    │   │ (only network use)          │
│ step callback → progress / pause / cancel  │   └─────────────────────────────┘
│ FFmpeg → H.264 MP4 + thumbnail + sidecar   │
└────────────────────────────────────────────┘
```

```
ai_video_studio/
  core/hardware.py    hardware detection (works before torch is installed)
  core/models.py      model registry + compatibility/recommendation
  core/downloader.py  weight downloads (separate process)
  core/media.py       FFmpeg encode / interpolate / upscale / thumbnails
  core/paths.py       Documents/AI-Video-Studio layout
  core/settings.py    settings.json
  engine/pipelines.py inference engine (Wan, Wan-VACE, LTX, CogVideoX, HunyuanVideo)
  engine/worker.py    engine child process (JSON-lines protocol)
  engine/client.py    process wrapper used by GUI and CLI
  prompt/enhancer.py  local prompt assistant
  library/db.py       SQLite history/library
  ui/                 PySide6 interface
  cli.py              command line (hardware, recommend, download, generate, verify)
```

- **Engine in a child process.** An out-of-memory error or driver crash can't take down the
  interface, and cancelling always frees memory.
- **Staged prompt encoding.** The big text encoders (umT5-XXL is 5.7B parameters) are loaded,
  used and freed before the video transformer is loaded. Peak memory is the larger of the two
  rather than their sum, which is what lets a 16 GB machine run Wan.
- **Adding a model** means adding a `ModelSpec` to `core/models.py`. A new architecture family
  also needs a small branch in `engine/pipelines.py`.

### Where files are stored

```
Documents/AI-Video-Studio/
  Generated/            your MP4s (+ .json sidecar with every setting)
  Generated/.thumbnails
  Models/               model weights
  Inputs/               copies of reference images used for image-to-video
  library.db            history
  settings.json
  logs/engine.log
```

## Command line

```bash
python -m ai_video_studio cli hardware
python -m ai_video_studio cli recommend
python -m ai_video_studio cli download wan21-t2v-1.3b [--i2v]
python -m ai_video_studio cli download --translator      # Hebrew → English prompt translator
python -m ai_video_studio cli generate "שועל אדום הולך בשלג עם עלות השחר" --resolution draft
python -m ai_video_studio cli generate "a red fox in fresh snow at dawn" --enhance --seconds 3
python -m ai_video_studio cli generate "slow orbit around the product" --image product.jpg
python -m ai_video_studio cli verify wan21-t2v-1.3b
python -m pytest -q tests
```

## Tested results

These are real generations, run during development on a CPU-only Linux machine (4-core Xeon with
AMX-BF16, 16 GB RAM, no GPU) using Wan 2.1 T2V 1.3B in bf16 with staged encoding. They are in
`docs/samples/`.

| Clip | Settings | Time |
|---|---|---|
| Sailboat (setup verification) | 480×272, 9 frames, 8 steps | 2 min |
| Luxury greenhouse (your example prompt, Enhance, dolly-in) | 480×272, 33 frames, 25 steps | 13 min |
| Image-to-video, VACE 1.3B (official Wan example image), run from the GUI with pause/resume | 272×480, 17 frames, 20 steps | 9 min 43 s |

On an NVIDIA GPU the same clips take seconds to a couple of minutes.

Screenshots are in `docs/screenshots/`.

## Troubleshooting

- **"Out of GPU memory".** Lower the resolution or duration, or set Settings → Memory mode to
  *Sequential offload*.
- **NVIDIA GPU not used.** Re-run the installer. It installs the CUDA build that matches your
  driver; update the driver if it's older than CUDA 11.8.
- **Engine stopped unexpectedly.** Usually system RAM ran out. See
  `Documents/AI-Video-Studio/logs/engine.log`.
- **Download failed.** Check your internet connection and free disk space. Downloads resume where
  they stopped.
