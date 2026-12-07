"""Documentary page: a Hebrew narration script → a finished film with narration, scene images,
camera moves, DNA title cards, captions and music. Runs ai_video_studio.doc.build in a child process."""
from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path

from PySide6.QtCore import QProcess, Qt, QTimer, QUrl, Signal
from PySide6.QtGui import QDesktopServices, QPixmap
from PySide6.QtWidgets import (QCheckBox, QComboBox, QFileDialog, QFormLayout, QHBoxLayout, QLabel, QLineEdit,
                               QMessageBox, QPlainTextEdit, QProgressBar, QScrollArea, QSlider, QVBoxLayout, QWidget)

from ..core.paths import open_in_file_manager
from ..doc.assets import AUTO_GB, TOTAL_GB, auto_ready, documentaries_dir, doc_ready, missing_assets
from ..doc.images import STYLES
from ..doc.script import estimate, parse
from ..i18n import tr
from .jobs import Downloader
from .theme import C
from .widgets import VideoPlayer, button, card, fmt_duration, label, section

EXAMPLE = """# הקוד של החיים
בכל תא בגוף שלנו מסתתרת מולקולה קטנה ומופלאה. היא נקראת די אן איי, והיא נושאת את כל ההוראות לבניית יצור חי.
[תמונה: סליל כפול של די אן איי זוהר בחושך]

בשנת 1953 פיענחו המדענים את מבנה הסליל הכפול. התגלית הזאת שינתה את פני המדע לעד.
[תמונה: שני מדענים בשנות החמישים בוחנים דגם מתכת של סליל כפול במעבדה ישנה, צילום שחור לבן]

# תורשה
ילדים דומים להוריהם, כי הם מקבלים מהם חצי מהגנים. כך עוברות תכונות כמו צבע העיניים מדור לדור.
[תמונה: אם ובתה הולכות בשדה ירוק בשקיעה]

# העתיד
היום, מדענים במעבדות ברחבי העולם קוראים את הקוד הזה ומשתמשים בו כדי לרפא מחלות.
[תמונה: מדענית במעבדה מודרנית מסתכלת במיקרוסקופ, אור כחול רך]"""

HOWTO = """<div dir="rtl">
<p><b>כל משפט = סצנה אחת:</b> קריינות בעברית, תמונה קולנועית עם תנועת מצלמה, וכתובית.</p>
<p><b># כותרת</b> בתחילת שורה יוצרת כרטיס פתיחה של פרק, עם אנימציית סליל DNA.</p>
<p><b>[תמונה: ...]</b> בתוך פסקה קובעת מה רואים בסצנות של הפסקה, וגם בפסקאות הבאות באותו פרק. בלי זה, התמונה נוצרת לפי הטקסט של המשפט.
תיאור באנגלית עובר ישירות למודל התמונות, והוא הכי מדויק.</p>
<p><b>תסריט הפקה</b> (עם שורות <b>VISUAL PROMPT:</b>, <b>VOICEOVER:</b>, <b>ON SCREEN:</b> וכותרות כמו <b>01 – GELATO</b>) גם עובד:
רק מה שמתחת ל־VOICEOVER מוקרא, ה־VISUAL PROMPT קובע את התמונות של כל הפרק, ו־ON SCREEN מוצג בכרטיס הפרק.
שורות כמו „משך:” והנחיות הפקה לא מוקראות.</p>
<p><b>תמונות שלך:</b> לחץ <b>„הוסף תמונות שלי”</b> או גרור תמונות לתוך התסריט, במקום שבו הן צריכות להופיע.
נוספת שורה <b>[תמונה: C:\\...\\photo.jpg]</b>, והסצנות שאחריה בפרק מציגות את התמונות שלך, אחת אחרי השנייה. אפשר גם תיקייה שלמה.</p>
<p><b>סרטון מהתמונות שלך:</b> בצד, תחת <b>„התמונות שלי לסרט”</b>, בוחרים תמונות (או גוררים אותן לשם) ומדביקים את הטקסט.
התמונות מוצגות לפי הסדר של שמות הקבצים (1, 2, 3…), והקריינות מתחלקת עליהן לאורך כל הסרט.</p>
<p><b>תנועה:</b> „תנועת עומק תלת־ממדית” גורמת לכל תמונה לזוז כמו צילום אמיתי, בכמה שניות לתמונה.
„וידאו AI אמיתי” מנפיש את התמונה עצמה, אבל בלי כרטיס מסך זה כ־10 דקות לכל סצנה.</p>
<p><b>תמיד להראות:</b> מה שכותבים בשדה הזה (למשל <b>cannabis bud</b>) נוסף לכל תמונה שהמחשב יוצר.
המודל מצייר מראה כללי ולא מכיר זנים, מוצרים או אנשים מסוימים. בשבילם צריך תמונות שלך.</p>
<p><b>אורך:</b> בערך 130 מילים = דקה של סרט. לסרט של 8–10 דקות צריך כ־1,100–1,300 מילים.</p>
<p><b>טיפים:</b> כתוב משפטים ברורים באורך בינוני. כתוב מספרים בספרות (1953) — הקריין יקרא אותם נכון.
שמות באנגלית (Gelato, Wedding Cake) הקריין קורא בהגייה עברית משוערת. אם שם נשמע לא טוב, כתוב אותו באותיות עבריות (ג'לאטו).</p>
<p><b>זמן בנייה:</b> במחשב בלי כרטיס מסך כל סצנה לוקחת כ־25 שניות, כך שסרט של 10 דקות נבנה בערך שעה וחצי.
אפשר לעצור בכל רגע — בבנייה הבאה כל מה שכבר נוצר נשמר ולא נוצר מחדש.</p>
</div>"""


def _is_photo_line(visual: str) -> bool:
    from ..doc.images import own_images

    try:
        return bool(own_images(visual))
    except FileNotFoundError:
        return True


AI_CPU_S = 12 * 60     # one AI-animated scene without a graphics card (25 frames, 16 steps: ~7–10 min on a 4-core CPU)


class _ScriptEdit(QPlainTextEdit):
    """The script box. Photos dropped on it become [image: path] lines for the scenes there."""

    def insert_photos(self, paths: list[str]):
        c = self.textCursor()
        c.movePosition(c.MoveOperation.StartOfBlock)
        c.insertText("[תמונה: " + "; ".join(str(Path(p)) for p in paths) + "]\n")
        self.setTextCursor(c)

    def _photos(self, mime) -> list[str]:
        from ..doc.images import IMAGE_EXT

        out = []
        for u in mime.urls() if mime.hasUrls() else []:
            p = Path(u.toLocalFile())
            if p.is_dir() or p.suffix.lower() in IMAGE_EXT:
                out.append(str(p))
        return out

    def dragEnterEvent(self, e):
        if self._photos(e.mimeData()):
            e.acceptProposedAction()
        else:
            super().dragEnterEvent(e)

    def dragMoveEvent(self, e):
        if self._photos(e.mimeData()):
            self.setTextCursor(self.cursorForPosition(e.position().toPoint()))
            e.acceptProposedAction()
        else:
            super().dragMoveEvent(e)

    def dropEvent(self, e):
        photos = self._photos(e.mimeData())
        if photos:
            self.setTextCursor(self.cursorForPosition(e.position().toPoint()))
            self.insert_photos(photos)
            e.acceptProposedAction()
        else:
            super().dropEvent(e)


def _safe(name: str) -> str:
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", name).strip().strip(".")
    return name[:60] or "film"


class DocPage(QWidget):
    toast = Signal(str, str)

    def __init__(self):
        super().__init__()
        self.proc: QProcess | None = None
        self.auto_proc: QProcess | None = None
        self._auto_after_dl = False
        self.folder: Path | None = None
        self.dl = Downloader()
        self.dl.progress.connect(self._dl_progress)
        self.dl.finished.connect(self._dl_done)

        root = QHBoxLayout(self)
        root.setContentsMargins(28, 22, 28, 22)
        root.setSpacing(20)

        # ------------------------------------------------------------ main column
        main = QVBoxLayout()
        main.setSpacing(12)
        main.addWidget(label(tr("Documentary"), "PageTitle"))
        main.addWidget(label(tr("Write a narration script in Hebrew. The studio turns it into a complete film: "
                                "narration, cinematic scenes, captions and music — on this computer."), "PageSub",
                             wrap=True))

        self.setup_card = card()
        sl = QVBoxLayout(self.setup_card)
        sl.setContentsMargins(16, 14, 16, 14)
        sl.addWidget(label(tr("One-time download: the documentary tools"), "CardTitle"))
        sl.addWidget(label(tr("A Hebrew narrator voice, an image model for the scenes and the Hebrew translator "
                              "(about {g:.1f} GB, open licenses). After this everything runs offline.").format(g=TOTAL_GB),
                           "Muted", wrap=True))
        r = QHBoxLayout()
        self.dl_status = label("", "Small")
        r.addWidget(self.dl_status, 1)
        self.dl_btn = button(tr("Download the documentary tools"), "download", "Primary")
        self.dl_btn.clicked.connect(self._download)
        r.addWidget(self.dl_btn)
        sl.addLayout(r)
        self.dl_bar = QProgressBar()
        self.dl_bar.setFixedHeight(6)
        self.dl_bar.setRange(0, 1000)
        self.dl_bar.hide()
        sl.addWidget(self.dl_bar)
        main.addWidget(self.setup_card)

        # ------------------------------------------------------------ idea → film, in one click
        ic = card()
        il = QVBoxLayout(ic)
        il.setContentsMargins(16, 14, 16, 14)
        il.setSpacing(8)
        il.addWidget(label(tr("Film from photos and an idea"), "CardTitle"))
        il.addWidget(label(tr("Choose photos, write the idea in a sentence or two, and press the button. The "
                              "computer writes the narration from what is printed on the photos and builds the "
                              "film. Say the length, the format, the music and how much to explain, and add "
                              "\"opening:\" or \"ending:\" for lines of your own."), "Muted", wrap=True))
        self.idea = QPlainTextEdit()
        self.idea.setPlaceholderText(tr("e.g. A one-minute TikTok video about the strains, just names and type, "
                                        "energetic music. opening: The leading strains of California 2026."))
        self.idea.setFixedHeight(64)
        self.idea.setPlainText(str(self._qs_get("idea")))
        self.idea.textChanged.connect(lambda: (self._qs_set("idea", self.idea.toPlainText()), self._est_timer.start(400)))
        il.addWidget(self.idea)
        ir = QHBoxLayout()
        self.idea_btn = button(tr("Make the film"), "film", "Primary")
        self.idea_btn.setToolTip(tr("Writes the narration from your photos and the idea, then builds the film."))
        self.idea_btn.clicked.connect(self._make_from_idea)
        ir.addWidget(self.idea_btn)
        self.idea_lbl = label("", "Small", wrap=True)
        ir.addWidget(self.idea_lbl, 1)
        il.addLayout(ir)
        main.addWidget(ic)

        sc = card()
        scl = QVBoxLayout(sc)
        scl.setContentsMargins(16, 14, 16, 14)
        scl.setSpacing(8)
        row = QHBoxLayout()
        row.addWidget(label(tr("Film title"), "Muted"))
        self.title = QLineEdit()
        self.title.setPlaceholderText(tr("e.g. The Secrets of Genetics"))
        row.addWidget(self.title, 1)
        scl.addLayout(row)
        self.script = _ScriptEdit()
        self.script.setPlaceholderText(tr("Write the narration here, in Hebrew…\n\n# Chapter title\nA sentence of "
                                          "narration. Another sentence.\n[image: what to show]"))
        self.script.textChanged.connect(lambda: self._est_timer.start(400))
        scl.addWidget(self.script, 1)
        bot = QHBoxLayout()
        ex = button(tr("Example script"), "sparkles", "Ghost")
        ex.clicked.connect(self._example)
        mine = button(tr("Add my photos"), "image", "Ghost")
        mine.setToolTip(tr("Use your own photos for the scenes here, instead of generated pictures. "
                           "You can also drag photos into the script."))
        mine.clicked.connect(self._add_photos)
        bot.addWidget(mine)
        how = button(tr("How to write a script"), "help", "Ghost")
        how.clicked.connect(lambda: QMessageBox.information(self, tr("How to write a script"), HOWTO))
        bot.addWidget(ex)
        bot.addWidget(how)
        bot.addStretch()
        scl.addLayout(bot)
        self.est_lbl = label("", "Small", wrap=True)
        scl.addWidget(self.est_lbl)
        main.addWidget(sc, 1)

        # progress / result
        self.prog_card = card()
        pl = QVBoxLayout(self.prog_card)
        pl.setContentsMargins(16, 12, 16, 12)
        pl.setSpacing(8)
        r1 = QHBoxLayout()
        self.stage_lbl = label(tr("Ready"), "CardTitle")
        self.msg_lbl = label("", "Muted")
        r1.addWidget(self.stage_lbl)
        r1.addSpacing(8)
        r1.addWidget(self.msg_lbl, 1)
        self.cancel_btn = button(tr("Stop"), "stop", "Danger", tr("Stop building. Finished scenes are kept for next time."))
        self.cancel_btn.clicked.connect(self._cancel)
        self.cancel_btn.hide()
        self.open_btn = button(tr("Open folder"), "folder", "Ghost")
        self.open_btn.clicked.connect(lambda: open_in_file_manager(self.folder or documentaries_dir()))
        r1.addWidget(self.cancel_btn)
        r1.addWidget(self.open_btn)
        pl.addLayout(r1)
        self.bar = QProgressBar()
        self.bar.setFixedHeight(8)
        self.bar.setRange(0, 1000)
        pl.addWidget(self.bar)
        r2 = QHBoxLayout()
        self.step_lbl = label("", "Small")
        self.eta_lbl = label("", "Small")
        r2.addWidget(self.step_lbl)
        r2.addStretch()
        r2.addWidget(self.eta_lbl)
        pl.addLayout(r2)
        main.addWidget(self.prog_card)
        root.addLayout(main, 1)

        # ------------------------------------------------------------ side panel
        panel = QWidget()
        pv = QVBoxLayout(panel)
        pv.setContentsMargins(0, 0, 6, 0)
        pv.setSpacing(12)
        self.player = VideoPlayer(tr("The film will play here"))
        self.player.setMinimumHeight(190)
        pv.addWidget(self.player)
        self.thumb = QLabel()
        self.thumb.setAlignment(Qt.AlignCenter)
        self.thumb.setMinimumHeight(0)
        self.thumb.hide()
        pv.addWidget(self.thumb)

        # photos for the whole film
        pv.addWidget(section(tr("My photos for the film")))
        self.photos: list[str] = []
        self.photos_lbl = label(tr("None — the computer creates the pictures."), "Small", wrap=True)
        pv.addWidget(self.photos_lbl)
        prow = QHBoxLayout()
        pick = button(tr("Choose photos…"), "image", "Ghost")
        pick.setToolTip(tr("Choose photos (or drag them here). They are shown in order, by file name, spread "
                           "over the narration from start to end. Scenes with their own [image: …] line keep it."))
        pick.clicked.connect(self._pick_film_photos)
        self.photos_clear = button(tr("Clear"), "trash", "Ghost")
        self.photos_clear.clicked.connect(lambda: self._set_film_photos([]))
        self.photos_clear.hide()
        prow.addWidget(pick)
        prow.addWidget(self.photos_clear)
        prow.addStretch()
        pv.addLayout(prow)
        self.auto_btn = button(tr("Write narration from the photos"), "create", "Ghost")
        self.auto_btn.setToolTip(tr("The computer reads what is printed on your photos (the name, genetics, aroma, "
                                    "terpenes, product type) and writes a Hebrew script that explains each strain or "
                                    "product: a chapter per photo. Everything runs on this computer. Edit the text as "
                                    "you like before building."))
        self.auto_btn.clicked.connect(lambda: self._auto_write(ask=True))
        self.auto_btn.hide()
        pv.addWidget(self.auto_btn)
        self.auto_lbl = label("", "Small", wrap=True)
        self.auto_lbl.hide()
        pv.addWidget(self.auto_lbl)
        self.heb_btn = button(tr("Read the Hebrew text too"), "download", "Ghost")
        self.heb_btn.setToolTip(tr("Downloads a reader for Hebrew text on photos (Qwen3-VL 2B, Apache 2.0, about "
                                   "4.3 GB, once) and writes the narration again. It runs on this computer only; "
                                   "without a graphics card it takes about a minute per photo with Hebrew text."))
        self.heb_btn.clicked.connect(self._get_hebrew)
        self.heb_btn.hide()
        pv.addWidget(self.heb_btn)
        panel.setAcceptDrops(True)
        panel.installEventFilter(self)

        pv.addWidget(section(tr("Film settings")))
        f = QFormLayout()
        f.setSpacing(10)
        self.style_cb = QComboBox()
        for k, (name, _s) in STYLES.items():
            self.style_cb.addItem(tr(name), k)
        f.addRow(label(tr("Visual style"), "Muted"), self.style_cb)
        self.subject = QLineEdit()
        self.subject.setPlaceholderText(tr("e.g. cannabis bud"))
        self.subject.setToolTip(tr("Added to every generated picture, so all scenes show it. Write it in English for "
                                   "the best result. The image model draws a general look: for a specific variety, "
                                   "use your own photos."))
        f.addRow(label(tr("Always show"), "Muted"), self.subject)
        from PySide6.QtCore import QSettings

        self._qs = QSettings("AI-Video-Studio", "documentary")
        self.subject.setText(str(self._qs.value("subject", "") or ""))
        self.subject.editingFinished.connect(lambda: self._qs.setValue("subject", self.subject.text().strip()))
        self.res_cb = QComboBox()
        self.res_cb.addItem("720p", "720p")
        self.res_cb.addItem("1080p", "1080p")
        self.res_cb.addItem(tr("Vertical 9:16 · 720p"), "vertical-720p")
        self.res_cb.addItem(tr("Vertical 9:16 · 1080p"), "vertical-1080p")
        self.res_cb.setToolTip(tr("Vertical 9:16 is for phones: Reels, TikTok, Stories."))
        f.addRow(label(tr("Resolution"), "Muted"), self.res_cb)
        self.music_cb = QComboBox()
        for k, n in [("wonder", "Wonder"), ("mystery", "Mystery"), ("epic", "Epic"), ("calm", "Calm"),
                     ("file", "My own music file…"), ("none", "No music")]:
            self.music_cb.addItem(tr(n), k)
        self.music_cb.activated.connect(self._music_changed)
        f.addRow(label(tr("Music"), "Muted"), self.music_cb)
        self.music_file = ""
        self.music_lbl = label("", "Small", wrap=True)
        f.addRow("", self.music_lbl)
        self.vol = QSlider(Qt.Horizontal)
        self.vol.setRange(0, 100)
        self.vol.setValue(35)
        f.addRow(label(tr("Music volume"), "Muted"), self.vol)
        self.speed = QSlider(Qt.Horizontal)
        self.speed.setRange(80, 125)
        self.speed.setValue(100)
        self.speed.setToolTip(tr("How fast the narrator speaks"))
        f.addRow(label(tr("Narration speed"), "Muted"), self.speed)
        self.motion_cb = QComboBox()
        for k, n in [("depth", "3D depth motion (recommended)"), ("kenburns", "Simple camera move"),
                     ("ai_chapters", "Real AI video: first scene of each chapter (slow)"),
                     ("ai_all", "Real AI video: every scene (very slow)")]:
            self.motion_cb.addItem(tr(n), k)
        self.motion_cb.setToolTip(tr(
            "3D depth motion: the computer measures what is near and far in each picture, and the camera moves "
            "through it like a real shot. Seconds per picture.\n\nReal AI video: the video model animates the "
            "picture itself (leaves move, light changes). Without a graphics card this takes about 10 minutes "
            "per scene. Needs the video model with image-to-video."))
        self.motion_cb.setSizeAdjustPolicy(QComboBox.AdjustToMinimumContentsLengthWithIcon)
        self.motion_cb.setMinimumContentsLength(12)
        self.motion_cb.currentIndexChanged.connect(self._estimate)
        f.addRow(label(tr("Motion"), "Muted"), self.motion_cb)
        self.subs = QCheckBox(tr("Hebrew captions"))
        self.subs.setChecked(True)
        f.addRow("", self.subs)
        pv.addLayout(f)
        pv.addSpacing(6)
        self.build_btn = button(tr("Build the film"), "sparkles", "Primary")
        self.build_btn.setMinimumHeight(44)
        self.build_btn.clicked.connect(self.build)
        pv.addWidget(self.build_btn)
        pv.addWidget(label(tr("Finished films are saved in Documents/AI-Video-Studio/Documentaries, together with "
                              "a subtitles file (.srt) and all scene images."), "Small", wrap=True))
        pv.addStretch()
        scroll = QScrollArea()
        scroll.setWidget(panel)
        scroll.setWidgetResizable(True)
        scroll.setFixedWidth(340)
        scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        root.addWidget(scroll)

        self._est_timer = QTimer(self)
        self._est_timer.setSingleShot(True)
        self._est_timer.timeout.connect(self._estimate)
        self.refresh()

    # ------------------------------------------------------------------ setup
    def refresh(self):
        ready = doc_ready()
        self.setup_card.setVisible(not ready)
        self.build_btn.setEnabled(ready and self.proc is None and self.auto_proc is None)
        self.idea_btn.setEnabled(ready and self.proc is None and self.auto_proc is None)
        if not ready and not self.dl.busy("doc"):
            miss = ", ".join(tr(a["name"]) for a in missing_assets())
            self.dl_status.setText(tr("Missing: ") + miss)

    def _download(self):
        self.dl.start("doc", ["--doc"])
        self.dl_btn.setEnabled(False)
        self.dl_bar.show()
        self.dl_status.setText(tr("Connecting to huggingface.co…"))

    def _dl_progress(self, k, b, total, speed):
        if k == "hebrew":
            self.auto_lbl.setText(tr("Downloading the Hebrew reader: {a} / {b} GB").format(
                a=f"{b / 1e9:.2f}", b=f"{total / 1e9:.2f}"))
            return
        if k == "auto":
            self.auto_lbl.setText(tr("Downloading the photo reader: {a} / {b} GB").format(
                a=f"{b / 1e9:.2f}", b=f"{total / 1e9:.2f}"))
            return
        self.dl_bar.setValue(int(b / max(1, total) * 1000))
        self.dl_status.setText(f"{b / 1e9:.2f} / {total / 1e9:.2f} GB · {speed / 1e6:.1f} MB/s")

    def _dl_done(self, k, ok, msg):
        if k == "hebrew":
            self.heb_btn.setEnabled(True)
            if ok:
                self.heb_btn.hide()
                self.toast.emit(tr("The Hebrew reader is installed."), "success")
                self._auto_write(ask=False, confirmed=True)
            else:
                self.auto_lbl.setText(tr("Download failed: {e}").format(e=msg[:200]))
            return
        if k == "auto":
            self.auto_btn.setEnabled(True)
            if ok and self._auto_after_dl:
                self._auto_after_dl = False
                self._auto_write(ask=False, confirmed=True)
            elif not ok:
                self.auto_lbl.setText(tr("Download failed: {e}").format(e=msg[:200]))
            return
        self.dl_btn.setEnabled(True)
        self.dl_bar.hide()
        if ok:
            self.toast.emit(tr("The documentary tools are installed."), "success")
        else:
            self.dl_status.setText(tr("Download failed: {e}").format(e=msg[:200]))
        self.refresh()

    # ------------------------------------------------------------------ script helpers
    def _pick_film_photos(self):
        files, _ = QFileDialog.getOpenFileNames(self, tr("Choose photos for the film"), "",
                                                tr("Images") + " (*.jpg *.jpeg *.png *.webp *.bmp)")
        if files:
            self._set_film_photos(self.photos + files)
            self._photos_added()

    def _photos_added(self):
        """New photos: if there is no script yet, write one from them."""
        if self.photos and not self.script.toPlainText().strip():
            self._auto_write(ask=False)

    def _set_film_photos(self, paths: list[str]):
        from ..doc.images import own_images, natural_key

        files = []
        for p in paths:
            try:
                files += [str(f) for f in own_images(p)]
            except FileNotFoundError:
                pass
        self.photos = sorted(dict.fromkeys(files), key=natural_key)
        self.photos_clear.setVisible(bool(self.photos))
        self.auto_btn.setVisible(bool(self.photos))
        if self.photos:
            self.photos_lbl.setText(tr("{n} photos, shown in order of their file names. The narration is spread "
                                       "over them from start to end.").format(n=len(self.photos)))
        else:
            self.photos_lbl.setText(tr("None — the computer creates the pictures."))
        self._estimate()

    def eventFilter(self, obj, e):
        from PySide6.QtCore import QEvent

        if e.type() in (QEvent.DragEnter, QEvent.DragMove) and self.script._photos(e.mimeData()):
            e.acceptProposedAction()
            return True
        if e.type() == QEvent.Drop:
            photos = self.script._photos(e.mimeData())
            if photos:
                self._set_film_photos(self.photos + photos)
                self._photos_added()
                e.acceptProposedAction()
                return True
        return super().eventFilter(obj, e)

    def _qs_get(self, key: str):
        from PySide6.QtCore import QSettings

        return QSettings("AI-Video-Studio", "documentary").value(key, "") or ""

    def _qs_set(self, key: str, value):
        from PySide6.QtCore import QSettings

        QSettings("AI-Video-Studio", "documentary").setValue(key, value)

    def _want(self) -> dict:
        from ..doc.idea import parse_idea

        return parse_idea(self.idea.toPlainText())

    def _make_from_idea(self):
        """Photos + idea → script → film, in one go."""
        if self.busy() or self.auto_proc is not None:
            return
        if not doc_ready():
            self.toast.emit(tr("First download the documentary tools (the button above)."), "warning")
            return
        if not self.photos:
            files, _ = QFileDialog.getOpenFileNames(self, tr("Choose photos for the film"), "",
                                                    tr("Images") + " (*.jpg *.jpeg *.png *.webp *.bmp)")
            if not files:
                return
            self._set_film_photos(files)
            if not self.photos:
                return
        if self.script.toPlainText().strip() and QMessageBox.question(
                self, tr("Make the film"),
                tr("Replace the current script with a new one written from the photos and the idea?")) != QMessageBox.Yes:
            return
        self._then_build = True
        self.idea_lbl.setText(tr("Writing the narration…"))
        self._auto_write(ask=False, confirmed=True)

    def _apply_settings(self, st: dict):
        """The film settings the idea asked for: title, format, music, captions."""
        if st.get("title"):
            self.title.setText(st["title"])
        if "vertical" in st:
            cur = self.res_cb.currentData() or "1080p"
            q = "720p" if "720" in cur else "1080p"
            i = self.res_cb.findData(("vertical-" + q) if st["vertical"] else q)
            if i >= 0:
                self.res_cb.setCurrentIndex(i)
        if st.get("music"):
            i = self.music_cb.findData(st["music"])
            if i >= 0:
                self.music_cb.setCurrentIndex(i)
        if "subtitles" in st:
            self.subs.setChecked(bool(st["subtitles"]))

    # ------------------------------------------------------------------ narration from photos
    def _auto_write(self, ask: bool = True, confirmed: bool = False):
        if self.auto_proc is not None or self.busy() or not self.photos:
            return
        if not confirmed and self.script.toPlainText().strip() and QMessageBox.question(
                self, tr("Write narration from the photos"),
                tr("Replace the current script with a new one written from the photos?")) != QMessageBox.Yes:
            return
        if not auto_ready():
            if QMessageBox.question(self, tr("Write narration from the photos"), tr(
                    "To write narration from photos, the computer needs a small photo reader ({gb} GB, once). "
                    "It runs on this computer only. Download now?")
                    .format(gb=f"{AUTO_GB:.1f}")) != QMessageBox.Yes:
                return
            self._auto_after_dl = True
            self.auto_btn.setEnabled(False)
            self.auto_lbl.setText(tr("Connecting to huggingface.co…"))
            self.auto_lbl.show()
            self.dl.start("auto", ["--doc-auto"])
            return
        work = documentaries_dir() / ".narration"
        work.mkdir(parents=True, exist_ok=True)
        job = {"photos": list(self.photos), "title": self.title.text().strip(), "idea": self.idea.toPlainText(),
               "out": str(work / "script.txt")}
        (work / "job.json").write_text(json.dumps(job, ensure_ascii=False), encoding="utf-8")
        from ..core.paths import python_exe

        p = QProcess(self)
        p.setProgram(python_exe())
        p.setArguments(["-u", "-m", "ai_video_studio.doc.autoscript", str(work / "job.json")])
        p.setWorkingDirectory(str(Path(__file__).resolve().parents[2]))
        p.setProcessChannelMode(QProcess.SeparateChannels)
        self._abuf, self._aout, self._aerr, self._asettings = "", "", "", {}
        p.readyReadStandardOutput.connect(self._auto_read)
        p.finished.connect(self._auto_finished)
        self.auto_proc = p
        p.start()
        self.auto_btn.setEnabled(False)
        self.build_btn.setEnabled(False)
        self.auto_lbl.setText(tr("Looking at the photos…"))
        self.auto_lbl.show()

    def _get_hebrew(self):
        from ..doc.assets import HEBREW_ASSET, asset_installed

        if asset_installed(HEBREW_ASSET["id"]):
            self._auto_write(ask=False, confirmed=True)
            return
        if QMessageBox.question(self, tr("Read the Hebrew text too"), tr(
                "Download the reader for Hebrew text on photos ({gb} GB, once)? It runs on this computer only. "
                "Afterwards the narration is written again, with what the Hebrew text says.").format(
                gb=f"{HEBREW_ASSET['gb']:.1f}")) != QMessageBox.Yes:
            return
        self.heb_btn.setEnabled(False)
        self.auto_lbl.setText(tr("Connecting to huggingface.co…"))
        self.auto_lbl.show()
        self.dl.start("hebrew", ["--doc-hebrew"])

    def _auto_read(self):
        self._abuf += bytes(self.auto_proc.readAllStandardOutput()).decode("utf-8", errors="replace")
        while "\n" in self._abuf:
            line, self._abuf = self._abuf.split("\n", 1)
            try:
                e = json.loads(line)
            except json.JSONDecodeError:
                continue
            if e.get("event") == "hebrew":
                if e["i"] < e["n"]:
                    self.auto_lbl.setText(tr("Reading the Hebrew text: photo {a} of {b}…").format(a=e["i"] + 1, b=e["n"]))
                else:
                    self.auto_lbl.setText(tr("Writing the Hebrew text…"))
            elif e.get("event") == "status" and e.get("message") == "hebrew":
                self.auto_lbl.setText(tr("Loading the Hebrew reader…"))
            elif e.get("event") == "progress":
                if e["i"] < e["n"]:
                    self.auto_lbl.setText(tr("Looking at photo {a} of {b}…").format(a=e["i"] + 1, b=e["n"]))
                else:
                    self.auto_lbl.setText(tr("Writing the Hebrew text…"))
            elif e.get("event") == "done":
                self._aout = e["out"]
                self._asettings = e.get("settings") or {}
            elif e.get("event") == "error":
                self._aerr = e.get("message", "")

    def _auto_finished(self, code, _status):
        self._auto_read()
        self.auto_proc = None
        self.auto_btn.setEnabled(True)
        self.refresh()
        then_build, self._then_build = getattr(self, "_then_build", False), False
        unread = int(self._asettings.get("hebrew_unread") or 0)
        self.heb_btn.setVisible(unread > 0)
        if self._aout and Path(self._aout).exists():
            self._apply_settings(self._asettings)
            self.script.setPlainText(Path(self._aout).read_text(encoding="utf-8"))
            if then_build:
                self.auto_lbl.setText(tr("The narration is ready in the script box. Check it and fix anything, then "
                                         "press Build."))
                self.idea_lbl.setText(tr("The narration is written. Building the film…"))
                self.build()
                return
            self.auto_lbl.setText(tr("The narration is ready in the script box. Check it and fix anything, then "
                                     "press Build."))
            self.toast.emit(tr("The narration was written from your photos."), "success")
            if unread:
                self.auto_lbl.setText(tr("{n} photos have Hebrew text that was not read yet. Press \"Read the Hebrew "
                                         "text too\" to add it.").format(n=unread))
        else:
            self.auto_lbl.setText(tr("Writing the narration failed: {e}").format(
                e=(self._aerr or str(code))[:200]))
            self.idea_lbl.setText(self.auto_lbl.text())

    def _add_photos(self):
        files, _ = QFileDialog.getOpenFileNames(self, tr("Choose photos for these scenes"), "",
                                                tr("Images") + " (*.jpg *.jpeg *.png *.webp *.bmp)")
        if files:
            self.script.insert_photos(files)

    def load_script(self, text: str):
        """Take a script pasted elsewhere (e.g. the Create page)."""
        if self.busy():
            return
        lines = text.splitlines()
        if not self.title.text().strip():
            for ln in lines:
                if ln.strip().startswith("#"):
                    self.title.setText(ln.strip().lstrip("#").strip())
                    break
        self.script.setPlainText(text)

    def _example(self):
        if self.script.toPlainText().strip() and QMessageBox.question(
                self, tr("Example script"), tr("Replace the current script with the example?")) != QMessageBox.Yes:
            return
        self.title.setText("סודות הגנטיקה")
        self.script.setPlainText(EXAMPLE)

    def _estimate(self):
        text = self.script.toPlainText()
        if not text.strip():
            self.est_lbl.setText("")
            return
        from ..core.hardware import detect

        cpu = not getattr(self, "_gpu", None)
        if not hasattr(self, "_gpu"):
            try:
                self._gpu = detect().accelerator in ("cuda", "mps")
            except Exception:
                self._gpu = False
            cpu = not self._gpu
        sc = parse(text, self.title.text())
        self._last_sc = sc
        e = estimate(sc, cpu=cpu)
        m = self.motion_cb.currentData()
        if m in ("ai_chapters", "ai_all"):
            e["build_s"] += self._ai_scenes() * (AI_CPU_S if cpu else 90)
        elif m == "depth":
            e["build_s"] += len(sc.shots) * 2 + e["film_s"] * 0.3
        if self.photos:                       # no pictures to generate for scenes that show the user's photos
            gen = sum(1 for x in sc.shots if x.visual and not _is_photo_line(x.visual))
            e["build_s"] -= (len(sc.shots) - gen) * (25 if cpu else 2)
        txt = tr("{w} words · {n} scenes · film ≈ {f} · build ≈ {b}").format(
            w=e["words"], n=e["shots"], f=fmt_duration(e["film_s"]), b=fmt_duration(e["build_s"]))
        tgt = self._want().get("target_s")
        if tgt:
            txt += " · " + tr("length set by the idea: {t} (the narration speed is fitted)").format(t=fmt_duration(tgt))
        self.est_lbl.setText(txt)

    def _cpu(self) -> bool:
        if not hasattr(self, "_gpu"):
            from ..core.hardware import detect

            try:
                self._gpu = detect().accelerator in ("cuda", "mps")
            except Exception:
                self._gpu = False
        return not self._gpu

    def _ai_scenes(self) -> int:
        from ..doc.script import Card

        sc = parse(self.script.toPlainText(), self.title.text())
        if self.motion_cb.currentData() == "ai_all":
            return len(sc.shots)
        n, new = 0, True
        for item in sc.items:
            if isinstance(item, Card):
                new = True
            elif new:
                n, new = n + 1, False
        return n

    def _music_changed(self):
        if self.music_cb.currentData() == "file":
            p, _ = QFileDialog.getOpenFileName(self, tr("Choose a music file"), str(Path.home()),
                                               tr("Audio (*.mp3 *.wav *.m4a *.aac *.ogg *.flac)"))
            if p:
                self.music_file = p
                self.music_lbl.setText(Path(p).name)
            else:
                self.music_cb.setCurrentIndex(0)
        else:
            self.music_lbl.setText("")

    # ------------------------------------------------------------------ build
    def build(self):
        text = self.script.toPlainText().strip()
        if not text:
            self.toast.emit(tr("Write a script first (or insert the example)."), "warning")
            return
        if self.motion_cb.currentData() in ("ai_chapters", "ai_all"):
            from ..core.models import get_model, installed_modes

            if "i2v" not in installed_modes(get_model("wan21-t2v-1.3b")):
                QMessageBox.warning(self, tr("Real AI video"), tr(
                    "Real AI video needs Wan 2.1 1.3B with image-to-video. Install it on the Models page, or "
                    "choose 3D depth motion."))
                return
            n = self._ai_scenes()
            if self._cpu() and QMessageBox.question(self, tr("Real AI video"), tr(
                    "This computer has no graphics card, so each AI scene takes about 10 minutes. "
                    "{n} scenes ≈ {t}. You can stop at any time: finished scenes are kept and the next build "
                    "continues. Start?").format(n=n, t=fmt_duration(n * AI_CPU_S))) != QMessageBox.Yes:
                return
        title = self.title.text().strip()
        self.folder = documentaries_dir() / _safe(title or datetime.now().strftime("film-%Y%m%d-%H%M"))
        self.folder.mkdir(parents=True, exist_ok=True)
        proj = {"title": title, "script": text, "style": self.style_cb.currentData(),
                "resolution": self.res_cb.currentData(), "music": self.music_cb.currentData(),
                "music_file": self.music_file, "music_volume": self.vol.value() / 100,
                "subject": self.subject.text().strip(), "photos": list(self.photos),
                "motion": self.motion_cb.currentData(), "target_s": self._want().get("target_s") or 0,
                "voice_speed": self.speed.value() / 100, "subtitles": self.subs.isChecked(), "seed": 11,
                "file_name": _safe(title) if title else "film"}
        pj = self.folder / "project.json"
        pj.write_text(json.dumps(proj, ensure_ascii=False, indent=1), encoding="utf-8")
        from ..core.paths import python_exe

        p = QProcess(self)
        p.setProgram(python_exe())
        p.setArguments(["-u", "-m", "ai_video_studio.doc.build", str(pj)])
        p.setWorkingDirectory(str(Path(__file__).resolve().parents[2]))
        p.setProcessChannelMode(QProcess.SeparateChannels)
        self._buf = ""
        self._result = None
        self._error = ""
        p.readyReadStandardOutput.connect(self._read)
        p.finished.connect(self._finished)
        self.proc = p
        p.start()
        self.build_btn.setEnabled(False)
        self.cancel_btn.show()
        self.bar.setValue(0)
        self.stage_lbl.setText(tr("Starting…"))
        self.msg_lbl.setText("")
        self.step_lbl.setText("")
        self.eta_lbl.setText("")
        self.toast.emit(tr("Building the film. You can keep using the computer."), "info")

    STAGES = {"narration": "Recording the narration", "prompts": "Planning the scenes", "images": "Creating scene images",
              "depth": "Measuring depth in the pictures", "animate": "Animating scenes with AI",
              "music": "Composing the music", "render": "Editing the film"}

    def _read(self):
        self._buf += bytes(self.proc.readAllStandardOutput()).decode("utf-8", errors="replace")
        while "\n" in self._buf:
            line, self._buf = self._buf.split("\n", 1)
            try:
                e = json.loads(line)
            except json.JSONDecodeError:
                continue
            ev = e.get("event")
            if ev == "progress":
                if e["stage"] != "images" or e.get("i", 0) > 0:
                    self.msg_lbl.setText("")
                self.bar.setValue(int(e["overall"] * 1000))
                self.stage_lbl.setText(tr(self.STAGES.get(e["stage"], e["stage"])))
                if e["stage"] in ("images", "narration", "prompts"):
                    self.step_lbl.setText(tr("Scene {a} of {b}").format(a=min(e["i"] + 1, e["n"]), b=e["n"]))
                else:
                    self.step_lbl.setText(e.get("message", ""))
                self.eta_lbl.setText(tr("Elapsed {a}  ·  About {b} left").format(
                    a=fmt_duration(e["elapsed"]), b=fmt_duration(e["eta"])) if e.get("eta") else
                    fmt_duration(e["elapsed"]))
            elif ev == "image":
                pm = QPixmap(e["path"])
                if not pm.isNull():
                    self.thumb.setPixmap(pm.scaledToWidth(310, Qt.SmoothTransformation))
                    self.thumb.show()
            elif ev == "status":
                self.msg_lbl.setText(tr("Loading the image model…"))
            elif ev == "done":
                self._result = e
            elif ev == "error":
                self._error = e.get("message", "")

    def _finished(self, code, _status):
        self._read()
        self.proc = None
        self.cancel_btn.hide()
        self.refresh()
        if self._result:
            self.bar.setValue(1000)
            self.stage_lbl.setText(tr("The film is ready"))
            self.msg_lbl.setText(Path(self._result["video"]).name)
            self.thumb.hide()
            self.player.load(self._result["video"])
            self.toast.emit(tr("The film is ready — saved in the Documentaries folder."), "success")
            if self.idea_lbl.text():
                self.idea_lbl.setText(tr("The film is ready. To change something, edit the idea or the script "
                                         "and press the button again."))
        elif getattr(self, "_cancelled", False):
            self.stage_lbl.setText(tr("Stopped"))
            self.msg_lbl.setText(tr("Finished scenes were kept. Press Build again to continue."))
        else:
            self.stage_lbl.setText(tr("Failed"))
            msg = self._error or tr("The build process stopped unexpectedly (exit code {c}).").format(c=code)
            if msg.startswith("animate-model-missing"):
                msg = tr("Real AI video needs Wan 2.1 1.3B with image-to-video. Install it on the Models page, or "
                         "choose 3D depth motion.")
            elif msg.startswith("animate-failed: "):
                msg = tr("Animating a scene failed: {e}").format(e=msg.split(": ", 1)[1])
            if msg.startswith("image-file-missing: "):
                msg = tr("A photo named in the script was not found: {p}").format(p=msg.split(": ", 1)[1])
            if "memory" in msg.lower() or code in (-1073741819, -1073741571, 137, -9):
                msg += "\n" + tr("This usually means the computer ran out of memory. Close other programs and try again.")
            self.msg_lbl.setText(msg[:300])
            self.msg_lbl.setWordWrap(True)
        self._cancelled = False

    def _cancel(self):
        if self.proc:
            self._cancelled = True
            self.proc.kill()

    def shutdown(self):
        for k in ("auto", "hebrew"):
            if k in self.dl.procs:
                self.dl.cancel(k)
        if self.auto_proc:
            self.auto_proc.kill()
            self.auto_proc.waitForFinished(3000)
        if self.proc:
            self.proc.kill()
            self.proc.waitForFinished(3000)
        for k in list(self.dl.procs):
            self.dl.cancel(k)

    def busy(self) -> bool:
        return self.proc is not None
