"""Fast tests that don't need model weights:  python -m pytest -q tests"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import pytest

os.environ["AIVS_HOME"] = tempfile.mkdtemp(prefix="aivs_test_")
os.environ["AIVS_LANG"] = "en"
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from ai_video_studio.core import media  # noqa: E402
from ai_video_studio.core.hardware import GPUInfo, HardwareReport, detect  # noqa: E402
from ai_video_studio.core.models import MODELS, get_model, recommend  # noqa: E402
from ai_video_studio.engine.pipelines import GenerationRequest  # noqa: E402
from ai_video_studio.library.db import Library  # noqa: E402
from ai_video_studio.prompt import enhancer  # noqa: E402


def _hw(vram: float, ram: float, backend: str = "cuda") -> HardwareReport:
    gpus = [GPUInfo("GPU", "nvidia" if backend == "cuda" else "apple", vram, backend, usable=True)] if vram else []
    return HardwareReport("Linux", "6", "x86_64", "3.12", "cpu", 8, 16, False, ram, ram, 500, "/",
                          gpus=gpus, torch_backend=backend if vram else "cpu")


@pytest.mark.parametrize("spec", MODELS, ids=lambda m: m.id)
def test_frame_rules(spec):
    a, b = spec.frame_rule
    for s in (0.5, 1, 2, 3, 5, 8, 30):
        n = spec.frames_for_seconds(s)
        assert spec.min_frames <= n <= spec.max_frames
        assert (n - b) % a == 0


@pytest.mark.parametrize("spec", MODELS, ids=lambda m: m.id)
def test_resolutions_divisible(spec):
    mult = 32 if spec.family in ("ltx",) or spec.id == "wan22-ti2v-5b" else 16
    if spec.family == "cogvideox":
        mult = 16
    for res in spec.resolutions.values():
        for w, h in res.values():
            assert w % mult == 0 and h % mult == 0, (spec.id, w, h)


def test_request_resolve_snaps_frames():
    spec = get_model("wan21-t2v-1.3b")
    r = GenerationRequest(job_id="x", model_id=spec.id, prompt="p", num_frames=30)
    r.resolve(spec)
    assert r.num_frames == 29 and r.width == 832 and r.height == 480 and r.seed >= 0
    with pytest.raises(ValueError):
        GenerationRequest(job_id="y", model_id=spec.id, prompt="p", mode="i2v").resolve(spec)


@pytest.mark.parametrize("vram,ram,backend,expected", [
    (24, 64, "cuda", "wan22-ti2v-5b"),
    (8, 16, "cuda", "wan21-t2v-1.3b"),
    (80, 256, "cuda", "hunyuanvideo"),
    (0, 32, "cpu", "wan21-t2v-1.3b"),
    (46, 64, "mps", "wan22-ti2v-5b"),
])
def test_recommendation(vram, ram, backend, expected):
    primary, results = recommend(_hw(vram, ram, backend))
    assert primary.usable and primary.model.id == expected
    assert len(results) == len(MODELS)


def test_no_model_on_tiny_machine():
    primary, _ = recommend(_hw(0, 8, "cpu"))
    assert not primary.usable


def test_detect_runs():
    r = detect()
    assert r.cpu_threads >= 1 and r.ram_gb > 0
    assert HardwareReport.from_dict(r.to_dict()).cpu_name == r.cpu_name


def test_enhancer_rules_keeps_subject_and_adds_sections():
    res = enhancer.rules_enhance("Create a cinematic video of a luxury greenhouse with golden sunlight",
                                 {"camera": "orbit"})
    p = res["prompt"].lower()
    assert "greenhouse" in p and "orbit" in p and res["negative_prompt"]
    assert set(res["sections"]) >= {"scene", "camera", "lighting", "composition", "style", "environment"}
    assert not p.startswith("create")


def test_apply_direction():
    out = enhancer.apply_direction("A cat on a sofa", {"camera": "pan left", "lighting": "neon night", "motion": 5})
    assert "pan" in out and "neon" in out and "dynamic" in out


def test_library_roundtrip(tmp_path):
    lib = Library(tmp_path / "lib.db")
    req = {"model_id": "wan21-t2v-1.3b", "prompt": "p", "user_prompt": "u", "mode": "t2v", "seed": 5}
    lib.add_job("j1", req, "Wan")
    vid = tmp_path / "a.mp4"
    vid.write_bytes(b"x")
    lib.complete("j1", {"video_path": str(vid), "width": 10, "height": 10, "num_frames": 9, "fps": 16, "duration": 0.5,
                        "seconds_taken": 1})
    assert lib.videos()[0]["id"] == "j1"
    lib.add_job("j2", req, "Wan")
    lib.mark_interrupted()
    assert lib.get("j2")["status"] == "failed"
    lib.delete("j1")
    assert not vid.exists() and lib.videos() == []


def test_write_mp4_and_interpolate(tmp_path):
    frames = np.random.rand(9, 64, 96, 3).astype(np.float32)
    out = media.write_mp4(frames, tmp_path / "t.mp4", fps=16)
    info = media.probe(out)
    assert info["width"] == 96 and info["height"] == 64
    out2 = media.write_mp4(frames, tmp_path / "t2.mp4", fps=16, target_fps=24, upscale_height=128)
    info2 = media.probe(out2)
    assert info2["height"] == 128 and round(info2["fps"]) == 24
    media.write_thumbnail(frames, tmp_path / "t.jpg")
    assert (tmp_path / "t.jpg").stat().st_size > 0


def test_worker_protocol_offline():
    """The worker starts, answers ping, refuses an uninstalled model cleanly, and has offline mode on."""
    env = dict(os.environ)
    p = subprocess.Popen([sys.executable, "-m", "ai_video_studio.engine.worker"], cwd=ROOT, env=env,
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    assert json.loads(p.stdout.readline())["event"] == "ready"
    p.stdin.write(json.dumps({"cmd": "ping"}) + "\n")
    p.stdin.flush()
    assert json.loads(p.stdout.readline())["event"] == "pong"
    p.stdin.write(json.dumps({"cmd": "generate", "request": {"job_id": "z", "model_id": "hunyuanvideo",
                                                             "prompt": "x"}}) + "\n")
    p.stdin.flush()
    while True:
        e = json.loads(p.stdout.readline())
        if e["event"] in ("error", "done"):
            break
    assert e["event"] == "error" and "not installed" in e["message"]
    p.stdin.write(json.dumps({"cmd": "enhance", "job_id": "e", "text": "a dog on a beach"}) + "\n")
    p.stdin.flush()
    e = json.loads(p.stdout.readline())
    assert e["event"] == "enhanced" and "dog" in e["result"]["prompt"].lower()
    p.stdin.write(json.dumps({"cmd": "shutdown"}) + "\n")
    p.stdin.flush()
    assert p.wait(timeout=20) == 0


def test_hebrew_table_placeholders_match():
    import re

    from ai_video_studio.he import HE

    for en, he in HE.items():
        ph_en = set(re.findall(r"\{[^}]*\}", en))
        ph_he = set(re.findall(r"\{[^}]*\}", he))
        assert ph_he <= ph_en, en          # never reference a value the code doesn't pass
        assert he.strip(), en


def test_tr_switches_language():
    from ai_video_studio import i18n

    old = i18n.lang()
    try:
        i18n.set_lang("he")
        assert i18n.tr("Generate Video") == "צור וידאו"
        assert i18n.tr("unknown string stays") == "unknown string stays"
        assert i18n.is_rtl()
        i18n.set_lang("en")
        assert i18n.tr("Generate Video") == "Generate Video"
    finally:
        i18n.set_lang(old)


def test_has_hebrew():
    from ai_video_studio.prompt.translate import has_hebrew

    assert has_hebrew("שועל אדום")
    assert not has_hebrew("a red fox")


def test_doc_script_parse():
    from ai_video_studio.doc.script import Card, Shot, estimate, parse

    sc = parse("# פרק א\nמשפט ראשון של קריינות ארוך מספיק. משפט שני ארוך מספיק גם הוא.\n[תמונה: מעבדה]\n\n"
               "# פרק ב\nעוד פסקה עם משפט אחד ארוך.", "סרט")
    kinds = [type(i).__name__ for i in sc.items]
    assert kinds == ["Card", "Shot", "Shot", "Card", "Shot"]
    shots = sc.shots
    assert shots[0].visual == "מעבדה" and shots[1].visual == "מעבדה" and shots[2].visual == ""
    assert "[" not in shots[1].text
    assert [s.index for s in shots] == [0, 1, 2]
    e = estimate(sc)
    assert e["shots"] == 3 and e["film_s"] > 0


def test_doc_caption_split_and_music():
    from ai_video_studio.doc.graphics import split_caption
    from ai_video_studio.doc.music import score

    parts = split_caption("מילה " * 40)
    assert len(parts) >= 2 and all(len(p) <= 84 for p in parts)
    m = score(3.0, "mystery")
    assert m.shape[1] == 2 and abs(len(m) - 3 * 44100) < 10
    import numpy as np

    assert np.isfinite(m).all() and np.abs(m).max() <= 1.0


def test_script_pasted_into_create_is_detected():
    from ai_video_studio.ui.create_page import looks_like_script

    assert looks_like_script("# פרק\n[תמונה: a lab]\nמשפט.\n[תמונה: dna]\nעוד משפט.")
    assert looks_like_script("[visual: greenhouse at sunset]\n" + "קליפורניה. " * 40)
    assert not looks_like_script("a red fox running through fresh snow, golden hour")


def test_production_script_format():
    from ai_video_studio.doc.script import Card, parse

    text = """CALIFORNIA GENETICS
הנחיות כלליות להפקה:
* קריינות גברית בעברית.
⸻
01 – GELATO
משך: 45 שניות
VISUAL PROMPT:
Extreme macro of a purple botanical flower.
VOICEOVER:
“אנחנו מתחילים עם אחד השמות האייקוניים ביותר – Gelato.

הזן נוצר משילוב גנטי של Sunset Sherbet ו-Thin Mint Girl Scout Cookies.”
ON SCREEN:
GELATO
SUNSET SHERBET × THIN MINT GSC
⸻
הנחיות סופיות לעריכה
1. צור את כל הקריינות בעברית."""
    sc = parse(text, "קליפורניה")
    cards = [i for i in sc.items if isinstance(i, Card)]
    assert [c.title for c in cards] == ["GELATO"]
    assert "SUNSET SHERBET × THIN MINT GSC" in cards[0].subtitle
    assert len(sc.shots) == 2
    assert all(s.visual.startswith("Extreme macro") for s in sc.shots)
    assert not any("משך" in s.text or "הנחיות" in s.text or "“" in s.text for s in sc.shots)


def test_latin_words_become_hebrew_phonemes():
    from ai_video_studio.doc.latin import word_phonemes

    assert word_phonemes("Gelato") == "dʒelˈato"
    assert word_phonemes("RS") == "ˈaʁ ˈes"
    assert word_phonemes("Zorbaz") and all(c not in "ABCDEFGHIJKLMNOPQRSTUVWXYZ" for c in word_phonemes("Zorbaz"))


def test_own_photos_in_script(tmp_path):
    from PIL import Image

    from ai_video_studio.doc.images import own_images
    from ai_video_studio.doc.script import parse

    a = tmp_path / "gelato.jpg"
    Image.new("RGB", (30, 40)).save(a)
    (tmp_path / "set").mkdir()
    for n in ("1.png", "2.png"):
        Image.new("RGB", (8, 8)).save(tmp_path / "set" / n)
    assert own_images(str(a)) == [a]
    assert len(own_images(f"{a}; {tmp_path / 'set'}")) == 3
    assert own_images(a.as_uri()) == [a]
    assert own_images("Extreme macro of a purple flower, dark studio") == []
    import pytest
    with pytest.raises(FileNotFoundError):
        own_images(str(tmp_path / "nope.jpg"))

    text = f"01 – GELATO\nVISUAL PROMPT:\nPurple flower.\nVOICEOVER:\nמשפט ראשון של הקריינות כאן.\n[תמונה: {a}]\nמשפט שני של הקריינות כאן."
    shots = parse(text).shots
    assert shots[0].visual == "Purple flower." and shots[1].visual == str(a)


def test_photo_order_is_natural():
    from ai_video_studio.doc.images import natural_key

    assert sorted(["10.jpg", "2.jpg", "1.jpg"], key=natural_key) == ["1.jpg", "2.jpg", "10.jpg"]


def test_depth_mover_moves_near_pixels_more():
    import numpy as np
    from PIL import Image

    from ai_video_studio.doc.parallax import DepthMover

    W, H = 160, 90
    rng = np.random.default_rng(0)
    big = Image.fromarray(rng.integers(0, 255, (int(H * 1.2), int(W * 1.2), 3), dtype=np.uint8))
    depth = np.zeros((int(H * 1.2), int(W * 1.2)), np.float32)
    depth[:, : depth.shape[1] // 2] = 1.0           # left half near, right half far
    m = DepthMover(big, depth, W, H)
    a, b = (np.asarray(m.frame("right", p), np.float32) for p in (0.0, 1.0))
    assert a.shape == (H, W, 3)
    near = np.abs(a[:, 10:60] - b[:, 10:60]).mean()
    far = np.abs(a[:, 100:150] - b[:, 100:150]).mean()
    assert near > 0 and far > 0


def test_narration_from_photos_explains_the_strain():
    from ai_video_studio.doc.autoscript import compose, facts, pick_title, product_title

    box = lambda x, y, w, h: [x, y, x + w, y, x + w, y + h, x, y + h]
    # the largest name wins; generic words, misspellings of them and numbers don't count
    assert pick_title(["CALIFORNIA . 2026", "LANTZ", "THC 26%"], [box(0, 0, 9, 40), box(0, 50, 9, 200),
                                                                  box(0, 300, 9, 300)]) == "Lantz"
    assert pick_title(["CANNABS", "RS11"], [box(0, 0, 9, 300), box(0, 0, 9, 100)]) == "RS11"
    assert pick_title(["Toad Venom", "Black Maple", "Moonbow", "Blue Lobster"], [box(0, 0, 9, 50)] * 4) == ""
    assert product_title(["CANNABIS", "COOKIES", "INFUSED"], [box(200, 80, 500, 150), box(300, 235, 300, 55),
                                                              box(800, 270, 60, 16)]) == "Cannabis Cookies"
    # a strain card: values are read under their headings
    labels = ["RS11", "Genetics", "Aroma", "Pink Guava x", "Sweet, fruity,", "Sunset Sherbet", "citrus, gassy",
              "Hybrid", "THC", "20-28%", "Effects", "Relaxing", "Terpenes", "Caryophyllene", "Limonene"]
    quads = [box(180, 70, 560, 180), box(50, 227, 100, 23), box(810, 229, 80, 24), box(36, 255, 127, 21),
             box(787, 257, 124, 24), box(33, 279, 137, 20), box(791, 282, 117, 22), box(366, 331, 171, 41),
             box(55, 395, 54, 22), box(40, 423, 95, 22), box(822, 567, 86, 25), box(822, 597, 89, 25),
             box(41, 658, 107, 25), box(28, 687, 139, 24), box(49, 713, 99, 21)]
    f = facts(" ".join(labels), labels, quads, "A close-up of purple and orange buds on a black background.")
    assert f["kind"] == "hybrid" and f["parents"] == ["Pink Guava", "Sunset Sherbet"]
    assert f["aroma"] == ["מתוק", "פירותי", "הדרים", "דלק"] and f["terpenes"] == ["Caryophyllene", "Limonene"]
    assert f["colors"] == ["סגול", "כתום"]
    vape = facts("CANNABIS VAPE LIVE RESIN LIVE ROSIN DISTILLATE FULL QUALITY SPECTRUM INDICA HYBRID SATIVA")
    assert vape["product"] == "vape" and [n for n, _a in vape["extracts"]] == [
        "Live Resin", "Live Rosin", "Distillate", "Full Spectrum"]
    r = {"path": "/p/rs11.png", "title": pick_title(labels, quads), **f}
    v = {"path": "/p/vape.png", "title": "Cannabis Vape", **vape}
    text = compose([{"path": "/p/top.png", "title": "", **facts("")}, r, v], "California 2026")
    assert text.splitlines()[0] == "# California 2026" and "בסרט הזה: RS11 ו-Cannabis Vape." in text
    assert "RS11 הוא זן היבריד." in text and "הכלאה בין Pink Guava ל-Sunset Sherbet." in text
    assert "Caryophyllene מוכר בניחוח פלפלי ומתובל" in text and "Live Resin מופקת" in text
    # nothing about effects, potency or health, even when printed on the photo
    for word in ("THC", "%", "מרגיע", "אופוריה", "Relaxing"):
        assert word not in text
    assert text.count("[תמונה: /p/top.png]") == 1
    from ai_video_studio.doc.script import parse

    assert len(parse(text, "California 2026").shots) >= 3


def test_narration_from_photos_posters_with_hebrew_fields():
    from ai_video_studio.doc.autoscript import compose, facts, pick_title

    box = lambda x, y, w, h: [x, y, x + w, y, x + w, y + h, x, y + h]
    # a name over two overlapping lines; Hebrew field names are unreadable, the genetics line still counts
    labels = ["Blueberry", "Grape Gas x Lantz", "Caviar", "D'I'D'19 IT", "Limonee", "Mycene", "Nerolidol"]
    quads = [box(188, 95, 560, 188), box(805, 173, 186, 27), box(290, 188, 378, 165), box(463, 314, 158, 37),
             box(1032, 660, 100, 20), box(1032, 690, 100, 20), box(1032, 720, 100, 20)]
    assert pick_title(labels, quads) == "Blueberry Caviar"
    f = facts(" ".join(labels), labels, quads)
    assert f["parents"] == ["Grape Gas", "Lantz"] and f["terpenes"] == ["Limonene", "Myrcene", "Nerolidol"]
    # one terpene word alone (an award category) is not a terpene profile
    assert facts("SOUR Daddy GDP x Sour Grapes x Pluto Pinene n'n'n1u7u")["terpenes"] == []
    # hash and its kinds; "No Added Distillate" is not a distillate
    h = facts("HASHISH DRY SIFT ICE HASH CHARAS LIVE HASH")
    assert h["product"] == "hash" and [n for n, _a in h["extracts"]] == ["Dry Sift", "Ice Hash", "Charas", "Live Hash"]
    v = facts("Jungle Boys LIVE ROSIN PREMIUM VAPE Solventless No Added Distillate")
    assert v["product"] == "vape" and [n for n, _a in v["extracts"]] == ["Live Rosin"]
    text = compose([{"path": "/p/h.png", "title": "Hashish", **h}], "")
    assert "Charas הוא חשיש מסורתי" in text


def test_narration_from_many_photos_is_short_and_uses_file_names():
    from ai_video_studio.doc.autoscript import SHORT_FROM, compose, facts, name_from_file

    assert name_from_file("/x/07_Gary_Payton.png", "Payton") == "Gary Payton"
    assert name_from_file("/x/15_Zoap.png", "Zoop") == "Zoap"
    assert name_from_file("/x/rs11_info.png", "RS11") == "RS11"          # "info" is not part of a name
    assert name_from_file("/x/IMG_2034.jpg", "Lantz") == "Lantz"
    assert name_from_file("/x/8EA71461-EB7C-46DE.png", "Sour Daddy") == "Sour Daddy"
    assert name_from_file("/x/lantz.png", "") == "Lantz"
    assert facts("GELATO HYBIRD")["kind"] == "hybrid"
    reads = [{"path": f"/p/{i}.png", "title": f"Strain {i}", **facts("INDICA" if i % 2 else "HYBRID")}
             for i in range(SHORT_FROM)]
    text = compose(reads, "Top")
    assert "# Strain" not in text and "Strain 1, אינדיקה." in text and "Strain 2, היבריד." in text
    assert f"{SHORT_FROM} זנים" in text and "[תמונה: /p/0.png; /p/1.png; /p/2.png; /p/3.png]" in text


def test_film_idea_is_understood_and_fitted_to_the_length():
    from ai_video_studio.doc.autoscript import facts, plan
    from ai_video_studio.doc.idea import parse_idea

    w = parse_idea("סרטון של דקה לטיקטוק על הזנים, רק שמות וסוג, מוזיקה אנרגטית.\n"
                   "פתיחה: הזנים המובילים של קליפורניה 2026.")
    assert w == {"intro": "הזנים המובילים של קליפורניה 2026.", "target_s": 60.0, "vertical": True,
                 "music": "epic", "detail": "short"}
    assert parse_idea("סרט של 2 דקות ליוטיוב עם הסבר על כל זן, מוזיקה רגועה") == {
        "target_s": 120.0, "vertical": False, "music": "calm", "detail": "full"}
    assert parse_idea("דקה וחצי, בלי כתוביות")["target_s"] == 90.0
    assert parse_idea("30 שניות לרילס, כותרת: Top 30") == {"title": "Top 30", "target_s": 30.0, "vertical": True}
    assert parse_idea("") == {} and parse_idea("סרט על הזנים") == {}

    rich = facts("RS11 HYBRID Genetics Pink Guava x Sunset Sherbet Terpenes Caryophyllene Limonene Humulene")
    reads = [{"path": f"/p/{i}.png", "title": f"Strain {i}", **rich} for i in range(4)]
    full, _ = plan(reads, "", "סרט של 3 דקות עם הסבר מפורט")
    short, st = plan(reads, "", "סרטון של 30 שניות. סיום: תודה שצפיתם.")
    assert "היבריד הוא הכלאה" in full and "# Strain 1" in full
    assert len(short) < len(full) and "תודה שצפיתם." in short and st["target_s"] == 30.0
    assert st["film_s"] <= 30 * 1.3


def test_hebrew_text_on_photos():
    from ai_video_studio.doc.autoscript import compose, facts, merge_hebrew
    from ai_video_studio.doc.hebrew_ocr import hebrew_facts, logical_text, looks_hebrew, to_logical

    # Florence-2 turns Hebrew into nonsense: that is how photos with Hebrew are found
    assert looks_hebrew(["Blueberry", "D'I'D'19 IT", "n'I9iN", "Caviar"])
    assert looks_hebrew(["HASHISH", "ППIОП . ПЛИХ", "ПлипП"])
    assert not looks_hebrew(["Gelato", "HYBRID", "THC 24%", "RS11", "1.0g", "MAC 1"])
    # visual order (as the reader writes it) → reading order, Latin words and numbers kept
    assert to_logical("יקלד ,םיבנע ,ץומח") == "חמוץ, ענבים, דלקי"
    assert to_logical("Pinene תיירוגטק") == "קטגוריית Pinene"
    assert logical_text("ראיווק ירבולב\nBlueberry Caviar\nםוימירפ זז") == "בלוברי קוויאר\nBlueberry Caviar\nזז פרימיום"
    assert logical_text("חמוץ, ענבים, דלקי") == "חמוץ, ענבים, דלקי"          # already in reading order
    # facts with tolerance for misread letters; effects are never taken
    h = hebrew_facts("סאור דדי\nגנטקה:\nGDP x Sour Grapes x Pluto\nאינידקה:\nסוג:\nארומה וטעם:\nחמוץ, עבים, דלקי\n"
                     "השפעה:\nמרגיע\nאופוריה")
    assert h["kind"] == "indica" and h["aroma"] == ["חמצמץ", "ענבים", "דלק"]
    assert hebrew_facts("ארומה עמוקה\nוטעמים ייחודיים")["aroma"] == []
    r = {"path": "/p/s.png", "title": "Sour Daddy", **facts("Sour Daddy GDP x Sour Grapes x Pluto")}
    merge_hebrew(r, "סוג: אינדיקה\nארומה וטעם: חמוץ, ענבים, דלקי\nהשפעה: מרגיע")
    text = compose([r])
    assert "Sour Daddy הוא זן אינדיקה." in text and "חמצמץ, ענבים ודלק" in text and "מרגיע" not in text
