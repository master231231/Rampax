"""Builds a narrated documentary from a Hebrew script, entirely on this computer.

    python -m ai_video_studio.doc.build <project.json>

Stages: parse script → Hebrew narration (TTS) → image prompts (local translation) → scene images
(LCM) → music → audio mix → video (Ken Burns camera moves, DNA title cards, Hebrew captions) → MP4 + SRT.
Every finished narration clip and image is cached in the project folder, so a cancelled or failed
build continues where it stopped. Prints one JSON event per line, like the other worker processes.
"""
from __future__ import annotations

import os

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

import hashlib  # noqa: E402
import json  # noqa: E402
import subprocess  # noqa: E402
import sys  # noqa: E402
import time  # noqa: E402
import traceback  # noqa: E402
import wave  # noqa: E402
from dataclasses import dataclass, field  # noqa: E402
from pathlib import Path  # noqa: E402

import numpy as np  # noqa: E402

_out = sys.stdout
try:  # Windows consoles default to a legacy code page; the GUI reads this channel as UTF-8.
    _out.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except (AttributeError, ValueError):
    pass
sys.stdout = sys.stderr

SR = 44100
FPS = 25
XFADE = 0.5
LEAD, TAIL = 0.3, 0.65
RES = {"720p": (1280, 720), "1080p": (1920, 1080)}
IMG = (768, 432)

# overall progress weights per stage (CPU-typical)
WEIGHTS = {"narration": 0.05, "prompts": 0.02, "images": 0.68, "music": 0.02, "render": 0.23}


def emit(evt: dict) -> None:
    _out.write(json.dumps(evt, ensure_ascii=False, default=str) + "\n")
    _out.flush()


class Progress:
    def __init__(self):
        self.done = 0.0
        self.t0 = time.time()

    def stage(self, name: str, i: int, n: int, message: str = ""):
        before = 0.0
        for k, w in WEIGHTS.items():
            if k == name:
                break
            before += w
        overall = before + WEIGHTS.get(name, 0) * (i / max(1, n))
        elapsed = time.time() - self.t0
        eta = elapsed / overall * (1 - overall) if overall > 0.03 else None
        emit({"event": "progress", "stage": name, "i": i, "n": n, "overall": overall, "elapsed": elapsed,
              "eta": eta, "message": message})


def _h(*parts) -> str:
    return hashlib.sha1("|".join(str(p) for p in parts).encode()).hexdigest()[:12]


def write_wav(path: Path, a: np.ndarray, sr: int) -> None:
    a = np.clip(a, -1, 1)
    ch = 1 if a.ndim == 1 else a.shape[1]
    with wave.open(str(path), "wb") as w:
        w.setnchannels(ch)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes((a * 32767).astype(np.int16).tobytes())


def read_wav(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path)) as w:
        sr = w.getframerate()
        a = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32767
        if w.getnchannels() == 2:
            a = a.reshape(-1, 2)
    return a, sr


def resample(a: np.ndarray, sr: int, to: int) -> np.ndarray:
    if sr == to:
        return a
    n = int(len(a) * to / sr)
    return np.interp(np.linspace(0, len(a) - 1, n), np.arange(len(a)), a).astype(np.float32)


@dataclass
class Seg:
    kind: str                 # "card" | "shot"
    start: float
    dur: float
    title: str = ""
    subtitle: str = ""
    shot: int = -1
    image: str | list = ""    # one picture, or several shown one after another during the sentence
    speech: np.ndarray | None = None
    captions: list = field(default_factory=list)   # (t0, t1, text) relative to the segment
    motion: str = "in"


def main(argv: list[str] | None = None) -> int:
    argv = argv if argv is not None else sys.argv[1:]
    proj_path = Path(argv[0])
    try:
        proj = json.loads(proj_path.read_text(encoding="utf-8"))
        out = run(proj, proj_path.parent)
        emit({"event": "done", "video": str(out), "srt": str(out.with_suffix(".srt"))})
        return 0
    except Exception as e:  # noqa: BLE001
        emit({"event": "error", "message": str(e) or type(e).__name__, "trace": traceback.format_exc()[-3000:]})
        return 1


def run(proj: dict, folder: Path) -> Path:
    from .script import Card, Shot, parse

    prog = Progress()
    W, H = RES.get(proj.get("resolution", "720p"), RES["720p"])
    speed = float(proj.get("voice_speed", 1.0))
    sc = parse(proj.get("script", ""), proj.get("title", ""))
    if not sc.shots:
        raise RuntimeError("The script has no narration text.")
    (folder / "audio").mkdir(parents=True, exist_ok=True)
    (folder / "images").mkdir(parents=True, exist_ok=True)
    emit({"event": "info", "shots": len(sc.shots), "words": sc.words, "size": [W, H]})

    # ---------------------------------------------------------------- 1. narration
    from .tts import HebrewTTS

    tts = None
    speech: dict[int, np.ndarray] = {}
    for s in sc.shots:
        prog.stage("narration", s.index, len(sc.shots), s.text[:60])
        p = folder / "audio" / f"n{s.index:04d}_{_h(s.text, speed)}.wav"
        if not p.exists():
            tts = tts or HebrewTTS()
            write_wav(p, tts.synth(s.text, speed), tts.sr)
        a, sr = read_wav(p)
        speech[s.index] = resample(a, sr, SR)
    tts = None

    # ---------------------------------------------------------------- 2. image prompts
    from ..prompt.translate import translate_he_en
    from .images import STYLES, own_images

    style = STYLES.get(proj.get("style", "documentary"), STYLES["documentary"])[1]
    cache_p = folder / "prompts.json"
    cache = json.loads(cache_p.read_text(encoding="utf-8")) if cache_p.exists() else {}
    mt: dict = {}
    topic = proj.get("title", "").strip()
    topic_en = cache.get("__topic__" + topic) or (translate_he_en(topic, mt) if topic else "")
    cache["__topic__" + topic] = topic_en
    prompts: dict[int, str] = {}
    # one visual over several sentences: vary the framing so the shots aren't the same picture
    # (at the front: the image model reads only the first ~75 words-pieces of a prompt)
    angles = ["", "Macro detail, ", "Wide establishing shot, ", "Side angle, shallow depth of field, ",
              "Top-down view, ", "Low angle, dramatic backlight, ", "Soft focus, bokeh, "]
    seen: dict[str, int] = {}
    # "always show": a subject added to every generated picture (e.g. "cannabis bud")
    subject = (proj.get("subject") or "").strip()
    if subject:
        if ("__subject__" + subject) not in cache:
            cache["__subject__" + subject] = translate_he_en(subject, mt).strip().rstrip(".")
        subject = cache["__subject__" + subject] + ", "
    own: dict[int, str | list] = {}
    # photos for the whole film: spread in order over the scenes that have no [image: …] of their own
    film_photos = []
    for p in proj.get("photos") or []:
        try:
            film_photos += own_images(p, folder)
        except FileNotFoundError as e:
            raise RuntimeError(f"image-file-missing: {e}")
    free = [s for s in sc.shots if not s.visual]
    if film_photos and free:
        n, m = len(film_photos), len(free)
        for i, s in enumerate(free):
            if n <= m:
                own[s.index] = str(film_photos[i * n // m])
            else:
                own[s.index] = [str(f) for f in film_photos[i * n // m:(i + 1) * n // m]]
    for s in sc.shots:
        prog.stage("prompts", s.index, len(sc.shots))
        if s.index in own:
            prompts[s.index] = "own"
            continue
        src = s.visual or s.text
        try:
            files = own_images(s.visual, folder) if s.visual else []
        except FileNotFoundError as e:
            raise RuntimeError(f"image-file-missing: {e}")
        if files:
            n = seen[src] = seen.get(src, -1) + 1
            own[s.index] = str(files[n % len(files)])
            prompts[s.index] = "own: " + own[s.index]
            continue
        if src not in cache:
            cache[src] = translate_he_en(src, mt).strip().rstrip(".")
        theme = f", {topic_en.rstrip('.')}" if topic_en and not s.visual else ""
        n = seen[src] = seen.get(src, -1) + 1 if s.visual else 0
        prompts[s.index] = subject + angles[n % len(angles)] + cache[src] + theme + style
    cache_p.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")
    mt.clear()

    # ---------------------------------------------------------------- 3. images
    gen = None
    images: dict[int, str] = {}
    t_img = []
    for s in sc.shots:
        if s.index in own:
            images[s.index] = own[s.index]
            first_img = own[s.index] if isinstance(own[s.index], str) else own[s.index][0]
            emit({"event": "image", "i": s.index, "path": first_img, "seconds": 0, "avg": None})
            continue
        seed = int(proj.get("seed", 11)) + s.index * 7
        p = folder / "images" / f"s{s.index:04d}_{_h(prompts[s.index], seed, IMG)}.png"
        msg = prompts[s.index][:90]
        if not p.exists():
            avg = sum(t_img) / len(t_img) if t_img else None
            prog.stage("images", s.index, len(sc.shots), msg)
            if gen is None:
                emit({"event": "status", "stage": "images", "message": "loading image model"})
                from .images import ImageGen

                gen = ImageGen()
            t0 = time.time()
            gen.generate(prompts[s.index], IMG[0], IMG[1], seed).save(p)
            t_img.append(time.time() - t0)
            emit({"event": "image", "i": s.index, "path": str(p), "seconds": t_img[-1], "avg": avg})
        images[s.index] = str(p)
    prog.stage("images", len(sc.shots), len(sc.shots))
    gen = None
    import gc

    gc.collect()

    # ---------------------------------------------------------------- 4. timeline
    from .graphics import split_caption

    segs: list[Seg] = []
    t = 0.0
    motions = ["in", "right", "out", "left"]
    first = True
    for item in sc.items:
        if isinstance(item, Card):
            dur = 5.0 if first else 3.6
            segs.append(Seg("card", t, dur, title=item.title, subtitle=item.subtitle))
        else:
            assert isinstance(item, Shot)
            sp = speech[item.index]
            talk = len(sp) / SR
            dur = LEAD + talk + TAIL
            seg = Seg("shot", t, dur, shot=item.index, image=images[item.index], speech=sp,
                      motion=motions[item.index % len(motions)])
            if proj.get("subtitles", True):
                parts = split_caption(item.text)
                total = sum(len(p) for p in parts)
                c0 = LEAD
                for p in parts:
                    c1 = c0 + talk * len(p) / total
                    seg.captions.append((c0 - 0.1, c1 + (TAIL * 0.6 if p is parts[-1] else 0.05), p))
                    c0 = c1
            segs.append(seg)
        t = segs[-1].start + segs[-1].dur - XFADE
        first = False
    total = segs[-1].start + segs[-1].dur

    # ---------------------------------------------------------------- 5. audio
    prog.stage("music", 0, 1, "")
    n = int(total * SR) + SR
    voice = np.zeros(n, np.float32)
    for sg in segs:
        if sg.speech is not None:
            i0 = int((sg.start + LEAD) * SR)
            voice[i0:i0 + len(sg.speech)] += sg.speech[: n - i0]
    music_mode = proj.get("music", "wonder")
    mix = np.stack([voice, voice], 1) * 0.95
    if music_mode != "none":
        from .music import load_music_file, score

        m = load_music_file(proj["music_file"], total + 1) if music_mode == "file" and proj.get("music_file") \
            else score(total + 1, music_mode if music_mode != "file" else "wonder")
        m = np.pad(m, ((0, max(0, n - len(m))), (0, 0)))[:n]
        # duck the music under the narration
        hop = SR // 50
        act = np.abs(voice[: len(voice) // hop * hop]).reshape(-1, hop).max(1) > 0.02
        act = np.convolve(act.astype(np.float32), np.ones(40) / 40, mode="same") > 0.01
        env = np.where(act, 0.42, 1.0).astype(np.float32)
        env = np.convolve(env, np.ones(20) / 20, mode="same")
        env = np.repeat(env, hop)
        env = np.pad(env, (0, n - len(env)), constant_values=1.0)[:n]
        vol = float(proj.get("music_volume", 0.35))
        mix += m * (env * vol)[:, None]
    peak = float(np.abs(mix).max()) or 1.0
    if peak > 0.98:
        mix *= 0.98 / peak
    audio_p = folder / "film_audio.wav"
    write_wav(audio_p, mix[: int(total * SR)], SR)
    prog.stage("music", 1, 1)

    # ---------------------------------------------------------------- 6. video
    out = folder / (proj.get("file_name") or "film")
    out = out.with_suffix(".mp4")
    write_srt(out.with_suffix(".srt"), segs)
    render(segs, total, W, H, audio_p, out, prog)
    return out


def write_srt(path: Path, segs: list[Seg]) -> None:
    def ts(x: float) -> str:
        ms = int(round(max(0, x) * 1000))
        return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"

    lines, k = [], 1
    for sg in segs:
        for c0, c1, text in sg.captions:
            lines += [str(k), f"{ts(sg.start + c0)} --> {ts(sg.start + c1)}", "‫" + text + "‬", ""]
            k += 1
    path.write_text("\n".join(lines), encoding="utf-8-sig")


def render(segs: list[Seg], total: float, W: int, H: int, audio: Path, out: Path, prog: Progress) -> None:
    from PIL import Image, ImageOps

    from ..core.media import ffmpeg_exe
    from .graphics import DnaCard, caption

    tmp = out.with_suffix(".part.mp4")
    cmd = [ffmpeg_exe(), "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
           "-r", str(FPS), "-i", "-", "-i", str(audio), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
           "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", str(tmp)]
    ff = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)

    big_cache: dict[int, Image.Image] = {}
    cap_cache: dict[tuple, tuple] = {}
    cards: dict[int, DnaCard] = {}

    motions = ["in", "right", "out", "left"]

    def big(path: str) -> Image.Image:
        if path not in big_cache:
            if len(big_cache) > 5:
                big_cache.pop(next(iter(big_cache)))
            src = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
            # cover-crop: the user's own photos can have any shape
            big_cache[path] = ImageOps.fit(src, (int(W * 1.2), int(H * 1.2)), Image.LANCZOS)
        return big_cache[path]

    def moved(path: str, motion: str, u: float, dur: float) -> Image.Image:
        b = big(path)
        bw, bh = b.size
        p = min(1.0, max(0.0, u / dur))
        p = p * p * (3 - 2 * p) * 0.7 + p * 0.3      # gentle ease
        if motion in ("in", "out"):
            z = 1.0 + 0.16 * (p if motion == "in" else 1 - p)
            cw, ch = bw / z, bh / z
            x0, y0 = (bw - cw) / 2, (bh - ch) / 2
        else:
            z = 1.1
            cw, ch = bw / z, bh / z
            span = bw - cw
            x0 = span * (p if motion == "right" else 1 - p)
            y0 = (bh - ch) / 2
        return b.resize((W, H), Image.BILINEAR, box=(x0, y0, x0 + cw, y0 + ch))

    def shot_frame(sg: Seg, u: float) -> Image.Image:
        pics = sg.image if isinstance(sg.image, list) else [sg.image]
        if len(pics) == 1:
            fr = moved(pics[0], sg.motion, u, sg.dur)
        else:                                      # several photos in one sentence, with soft cuts
            part = sg.dur / len(pics)
            k = min(len(pics) - 1, int(u / part))
            mo = motions[(sg.shot + k) % len(motions)]
            fr = moved(pics[k], mo, u - k * part, part + XFADE)
            fade = 0.4
            if k + 1 < len(pics) and u > (k + 1) * part - fade:
                nx = moved(pics[k + 1], motions[(sg.shot + k + 1) % len(motions)], u - (k + 1) * part, part + XFADE)
                fr = Image.blend(fr, nx, min(1.0, (u - ((k + 1) * part - fade)) / fade))
        for k, (c0, c1, text) in enumerate(sg.captions):
            if c0 <= u < c1:
                key = (sg.shot, k)
                if key not in cap_cache:
                    if len(cap_cache) > 8:
                        cap_cache.pop(next(iter(cap_cache)))
                    im = caption(text, W, H)
                    bbox = im.getbbox() or (0, 0, 1, 1)
                    cap_cache[key] = (im.crop(bbox), bbox[:2])
                ci, pos = cap_cache[key]
                fr.paste(ci, pos, ci)
        return fr

    def frame(sg: Seg, u: float) -> Image.Image:
        if sg.kind == "card":
            if id(sg) not in cards:
                cards.clear()
                cards[id(sg)] = DnaCard(W, H, sg.title, sg.subtitle)
            return cards[id(sg)].frame(u, sg.dur)
        return shot_frame(sg, u)

    nframes = int(total * FPS)
    si = 0
    try:
        for f in range(nframes):
            T = f / FPS
            while si + 1 < len(segs) and segs[si].start + segs[si].dur <= T:
                si += 1
            cur = segs[si]
            img = frame(cur, T - cur.start)
            nxt = segs[si + 1] if si + 1 < len(segs) else None
            if nxt and T >= nxt.start:
                a = (T - nxt.start) / XFADE
                img = Image.blend(img, frame(nxt, T - nxt.start), min(1.0, a))
            if T > total - 1.2:      # fade to black at the very end
                img = Image.fromarray((np.asarray(img, np.float32) * max(0.0, (total - T) / 1.2)).astype(np.uint8))
            ff.stdin.write(img.tobytes())
            if f % 25 == 0:
                prog.stage("render", f, nframes, f"{int(T // 60)}:{int(T % 60):02d} / {int(total // 60)}:{int(total % 60):02d}")
        ff.stdin.close()
    except BrokenPipeError:
        pass
    err = ff.stderr.read().decode(errors="replace")
    if ff.wait() != 0:
        raise RuntimeError(f"FFmpeg failed: {err[-800:]}")
    tmp.replace(out)
    prog.stage("render", nframes, nframes)


if __name__ == "__main__":
    sys.exit(main())
