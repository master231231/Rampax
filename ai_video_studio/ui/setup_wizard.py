"""First-launch setup: detect hardware → recommend model → download (with license) → verify load →
short local test generation."""
from __future__ import annotations

from PySide6.QtCore import Qt, QUrl, Signal
from PySide6.QtGui import QDesktopServices
from PySide6.QtWidgets import (QButtonGroup, QCheckBox, QDialog, QGridLayout, QHBoxLayout, QProgressBar, QPushButton,
                               QRadioButton, QScrollArea, QStackedWidget, QVBoxLayout, QWidget)

from ..i18n import is_rtl, tr
from ..core.hardware import HardwareReport
from ..core.models import companion_i2v, is_installed, recommend
from ..core.settings import Settings
from .jobs import Downloader, JobManager
from .models_page import LEVEL, HardwareThread
from .theme import C, icon
from .widgets import VideoPlayer, badge, button, card, fmt_duration, label, section

STEPS = ["Welcome", "Hardware", "Model", "Download", "Test", "Done"]


class SetupWizard(QDialog):
    completed = Signal()

    def __init__(self, jobs: JobManager, parent=None):
        super().__init__(parent)
        self.jobs = jobs
        self.setWindowTitle(tr("AI Video Studio — Setup"))
        self.setMinimumSize(860, 640)
        self.hw: HardwareReport | None = None
        self.choice = None
        self.results = []
        self.dl = Downloader()
        self.dl.progress.connect(self._dl_progress)
        self.dl.info.connect(lambda _k, e: e.get("verifying") and self.dl_status.setText(tr("Verifying files…")))
        self.dl.finished.connect(self._dl_done)
        self.test_job = None
        jobs.jobUpdated.connect(self._job_upd)
        jobs.jobFinished.connect(self._job_fin)

        root = QHBoxLayout(self)
        root.setContentsMargins(0, 0, 0, 0)
        side = QWidget()
        side.setObjectName("Sidebar")
        side.setFixedWidth(200)
        sl = QVBoxLayout(side)
        sl.setContentsMargins(20, 26, 16, 20)
        sl.setSpacing(6)
        sl.addWidget(label(tr("Setup"), "Brand"))
        sl.addSpacing(14)
        self.step_lbls = []
        for i, s in enumerate(STEPS):
            lb = label(f"{i + 1}   {tr(s)}", "Muted")
            lb.setStyleSheet("padding:6px 0;")
            self.step_lbls.append(lb)
            sl.addWidget(lb)
        sl.addStretch()
        root.addWidget(side)

        main = QVBoxLayout()
        main.setContentsMargins(32, 28, 32, 24)
        self.stack = QStackedWidget()
        main.addWidget(self.stack, 1)
        nav = QHBoxLayout()
        self.skip_btn = button(tr("Skip setup"), "", "Ghost")
        self.skip_btn.clicked.connect(self._skip)
        self.back_btn = button(tr("Back"))
        self.back_btn.clicked.connect(lambda: self._go(self.stack.currentIndex() - 1))
        self.next_btn = button(tr("Continue"), "", "Primary")
        self.next_btn.clicked.connect(self._next)
        nav.addWidget(self.skip_btn)
        nav.addStretch()
        nav.addWidget(self.back_btn)
        nav.addWidget(self.next_btn)
        main.addLayout(nav)
        root.addLayout(main, 1)

        self._page_welcome()
        self._page_hw()
        self._page_model()
        self._page_download()
        self._page_test()
        self._page_done()
        self._go(0)

    # ------------------------------------------------------------------ pages
    def _page(self, title: str, sub: str) -> QVBoxLayout:
        w = QWidget()
        l = QVBoxLayout(w)
        l.setContentsMargins(0, 0, 0, 0)
        l.setSpacing(14)
        l.addWidget(label(title, "PageTitle"))
        l.addWidget(label(sub, "PageSub", wrap=True))
        self.stack.addWidget(w)
        return l

    def _page_welcome(self):
        l = self._page(tr("Welcome to AI Video Studio"), tr("A private video studio that runs entirely on this computer."))
        c = card()
        cl = QVBoxLayout(c)
        cl.setContentsMargins(20, 18, 20, 18)
        cl.setSpacing(10)
        for ic, t in [("shield", "No cloud: every frame is generated locally by open-weight models."),
                      ("cpu", "Setup inspects your CPU, GPU, VRAM, RAM and disk to pick a model that fits."),
                      ("download", "Model weights are downloaded once from their official repositories."),
                      ("film", "A short test render confirms everything works before you start.")]:
            r = QHBoxLayout()
            il = label()
            il.setPixmap(icon(ic, C["accent"], 20).pixmap(20, 20))
            r.addWidget(il)
            r.addWidget(label(t, "", wrap=True), 1)
            cl.addLayout(r)
        l.addWidget(c)
        l.addStretch()

    def _page_hw(self):
        l = self._page(tr("Your hardware"), tr("Detected locally. Nothing is sent anywhere."))
        self.hw_card = card()
        self.hw_grid = QGridLayout(self.hw_card)
        self.hw_grid.setContentsMargins(20, 18, 20, 18)
        self.hw_grid.setVerticalSpacing(8)
        self.hw_grid.addWidget(label(tr("Scanning…"), "Muted"), 0, 0)
        l.addWidget(self.hw_card)
        self.hw_notes = label("", "Small", wrap=True)
        l.addWidget(self.hw_notes)
        l.addStretch()

    def _page_model(self):
        l = self._page(tr("Recommended model"), tr("Chosen for the best quality and speed your hardware can sustain."))
        self.rec_area = QScrollArea()
        self.rec_area.setWidgetResizable(True)
        l.addWidget(self.rec_area, 1)
        self.lic_chk = QCheckBox(tr("I have read and accept the license of the selected model"))
        l.addWidget(self.lic_chk)
        self.lic_chk.toggled.connect(lambda _x: self._update_nav())

    def _page_download(self):
        l = self._page(tr("Downloading model"), tr("From the official Hugging Face repository. You can keep using your computer."))
        c = card()
        cl = QVBoxLayout(c)
        cl.setContentsMargins(20, 18, 20, 18)
        cl.setSpacing(10)
        self.dl_title = label("", "CardTitle")
        self.dl_bar = QProgressBar()
        self.dl_bar.setRange(0, 1000)
        self.dl_status = label("", "Muted")
        cl.addWidget(self.dl_title)
        cl.addWidget(self.dl_bar)
        cl.addWidget(self.dl_status)
        l.addWidget(c)
        self.dl_err = label("", "", wrap=True)
        self.dl_err.setStyleSheet(f"color:{C['danger']};")
        l.addWidget(self.dl_err)
        self.dl_retry = button(tr("Retry download"), "retry")
        self.dl_retry.hide()
        self.dl_retry.clicked.connect(self._start_download)
        l.addWidget(self.dl_retry, 0, Qt.AlignLeft)
        l.addStretch()

    def _page_test(self):
        l = self._page(tr("Test generation"), tr("Loads the model and renders a tiny clip to prove local generation works."))
        c = card()
        cl = QVBoxLayout(c)
        cl.setContentsMargins(20, 18, 20, 18)
        cl.setSpacing(10)
        self.t_stage = label(tr("Ready to test"), "CardTitle")
        self.t_bar = QProgressBar()
        self.t_bar.setRange(0, 1000)
        self.t_msg = label("", "Muted", wrap=True)
        cl.addWidget(self.t_stage)
        cl.addWidget(self.t_bar)
        cl.addWidget(self.t_msg)
        r = QHBoxLayout()
        self.t_btn = button(tr("Run test"), "play", "Primary")
        self.t_btn.clicked.connect(self._start_test)
        r.addWidget(self.t_btn)
        r.addStretch()
        cl.addLayout(r)
        l.addWidget(c)
        self.t_player = VideoPlayer(tr("The test clip will play here"))
        self.t_player.setMinimumHeight(220)
        l.addWidget(self.t_player, 1)

    def _page_done(self):
        l = self._page(tr("You're all set"), tr("Your private AI video studio is ready."))
        self.done_lbl = label("", "Muted", wrap=True)
        l.addWidget(self.done_lbl)
        l.addStretch()

    # ------------------------------------------------------------------ navigation
    def _go(self, i: int):
        i = max(0, min(len(STEPS) - 1, i))
        self.stack.setCurrentIndex(i)
        for j, lb in enumerate(self.step_lbls):
            lb.setStyleSheet(f"padding:6px 0; color:{C['text'] if j == i else (C['success'] if j < i else C['muted'])};"
                             f"font-weight:{'600' if j == i else '400'};")
        if i == 1 and not self.hw:
            th = HardwareThread(self)
            th.ready.connect(self._got_hw)
            th.start()
            self._hw_thread = th
        if i == 3:
            self._start_download()
        self._update_nav()

    def _update_nav(self):
        i = self.stack.currentIndex()
        self.back_btn.setVisible(0 < i < 5 and not self.dl.procs)
        self.next_btn.setText(tr({0: "Get started", 4: "Finish", 5: "Open the studio"}.get(i, "Continue")))
        ok = True
        if i == 1:
            ok = self.hw is not None
        elif i == 2:
            ok = self.choice is not None and self.lic_chk.isChecked()
        elif i == 3:
            ok = self.choice is not None and is_installed(self.choice.model.id)
        elif i == 4:
            ok = not (self.test_job and self.jobs.jobs[self.test_job].status in ("running", "queued", "paused"))
        self.next_btn.setEnabled(ok)

    def _next(self):
        i = self.stack.currentIndex()
        if i == 4 and not (self.test_job and self.jobs.jobs[self.test_job].status == "done"):
            from PySide6.QtWidgets import QMessageBox

            if QMessageBox.question(self, tr("Skip test?"), tr("The test render hasn't succeeded yet. Finish setup anyway?")) != QMessageBox.Yes:
                return
        if i == 5:
            self._finish()
            return
        if i == 2 and self.choice and is_installed(self.choice.model.id):
            self._go(4)
            return
        self._go(i + 1)

    def _skip(self):
        self._finish()

    def _finish(self):
        s = Settings.load()
        s.setup_complete = True
        if self.choice:
            s.default_model = self.choice.model.id
            if self.choice.model.id not in s.accepted_licenses:
                s.accepted_licenses.append(self.choice.model.id)
        s.save()
        self.completed.emit()
        self.accept()

    # ------------------------------------------------------------------ hardware / recommendation
    def _got_hw(self, hw: HardwareReport):
        self.hw = hw
        while self.hw_grid.count():
            w = self.hw_grid.takeAt(0).widget()
            if w:
                w.deleteLater()
        for i, (k, v) in enumerate(hw.summary_lines()):
            self.hw_grid.addWidget(label(tr(k), "Muted"), i, 0)
            self.hw_grid.addWidget(label(v, "Value"), i, 1)
        self.hw_notes.setText("\n".join("• " + n for n in hw.notes))
        primary, self.results = recommend(hw)
        self._build_choices(primary)
        self._update_nav()

    def _build_choices(self, primary):
        w = QWidget()
        l = QVBoxLayout(w)
        l.setContentsMargins(0, 0, 8, 0)
        l.setSpacing(10)
        self.group = QButtonGroup(self)
        if not primary.usable:
            l.addWidget(label(tr("No video model can run on this computer: ") + " ".join(primary.reasons) + "\n" +
                              tr("The studio needs a GPU with at least 8 GB VRAM, or 12 GB+ RAM for slow CPU "
                                 "rendering with Wan 2.1 1.3B. It will never fall back to a cloud service."), "", wrap=True))
        for comp in self.results:
            if not comp.usable:
                continue
            c = card()
            cl = QVBoxLayout(c)
            cl.setContentsMargins(16, 14, 16, 14)
            top = QHBoxLayout()
            rb = QRadioButton(comp.model.name)
            rb.setStyleSheet("font-size:15px; font-weight:600;")
            self.group.addButton(rb)
            rb.toggled.connect(lambda on, cc=comp: on and self._choose(cc))
            top.addWidget(rb)
            t, col = LEVEL[comp.level]
            top.addWidget(badge(t, col))
            if is_installed(comp.model.id):
                top.addWidget(badge(tr("Installed"), C["success"]))
            top.addStretch()
            top.addWidget(label(f"{comp.model.download_gb:.0f} GB", "Small"))
            cl.addLayout(top)
            for r in comp.reasons:
                cl.addWidget(label("• " + r, "Small", wrap=True))
            lic = QPushButton(tr("License: {l}").format(l=tr(comp.model.license_name)) + "  ↗")
            lic.setObjectName("Ghost")
            lic.setStyleSheet(f"text-align:{'right' if is_rtl() else 'left'}; color:{C['accent2']}; padding:2px 0;")
            lic.clicked.connect(lambda _x=False, u=comp.model.license_url: QDesktopServices.openUrl(QUrl(u)))
            cl.addWidget(lic)
            l.addWidget(c)
            if comp is primary:
                rb.setChecked(True)
        comp = companion_i2v(primary.model, self.results) if primary.usable else None
        if comp:
            l.addWidget(label(tr("Tip: {a} is text-to-video only. For image-to-video you can add {b} later from the Models page.").format(
                a=primary.model.name, b=comp.model.name), "Small", wrap=True))
        excluded = [c for c in self.results if not c.usable]
        if excluded:
            l.addWidget(section(tr("Not compatible with this computer")))
            for c in excluded:
                l.addWidget(label(f"{c.model.name}: {' '.join(c.reasons)}", "Small", wrap=True))
        l.addStretch()
        self.rec_area.setWidget(w)

    def _choose(self, comp):
        self.choice = comp
        self.lic_chk.setChecked(is_installed(comp.model.id) or comp.model.id in Settings.load().accepted_licenses)
        self._update_nav()

    # ------------------------------------------------------------------ download
    def _start_translator(self):
        """Hebrew UI: fetch the small local Hebrew → English prompt translator alongside the model."""
        from ..i18n import is_rtl
        from ..prompt.translate import translator_installed

        if is_rtl() and not translator_installed() and not self.dl.busy("translator"):
            self.dl.start("translator", ["--translator"])

    def _start_download(self):
        if not self.choice:
            return
        self._start_translator()
        spec = self.choice.model
        self.dl_title.setText(f"{spec.name} — {spec.download_gb:.0f} GB · {tr(spec.license_name)}")
        self.dl_err.setText("")
        self.dl_retry.hide()
        if is_installed(spec.id):
            self.dl_bar.setValue(1000)
            self.dl_status.setText(tr("Already installed."))
            self._update_nav()
            return
        self.dl_status.setText(tr("Connecting to huggingface.co…"))
        self.dl.start(spec.id, [spec.id])
        self._update_nav()

    def _dl_progress(self, _k, b, total, speed):
        if _k == "translator":
            return
        self.dl_bar.setValue(int(b / max(1, total) * 1000))
        eta = (total - b) / speed if speed > 1e5 else None
        self.dl_status.setText(f"{b / 1e9:.2f} / {total / 1e9:.2f} GB · {speed / 1e6:.1f} MB/s"
                               + (" · " + tr("about {t} left").format(t=fmt_duration(eta)) if eta else ""))

    def _dl_done(self, _k, ok, msg):
        if _k == "translator":
            self._update_nav()
            return
        if ok:
            self.dl_bar.setValue(1000)
            self.dl_status.setText(tr("Downloaded and verified."))
        else:
            self.dl_err.setText(tr("Download failed: {e}").format(e=msg) + "\n" + tr("Check your internet connection and free disk space."))
            self.dl_retry.show()
        self._update_nav()

    # ------------------------------------------------------------------ test
    def _start_test(self):
        if not self.choice:
            return
        spec = self.choice.model
        res = list(spec.resolutions)[0]
        aspect = "16:9" if "16:9" in spec.resolutions[res] else next(iter(spec.resolutions[res]))
        req = {"model_id": spec.id, "mode": "t2v",
               "prompt": "A small sailboat drifting on a calm turquoise sea at sunset, gentle waves, cinematic.",
               "user_prompt": "Setup test clip", "negative_prompt": "blurry, low quality, distorted",
               "resolution": res, "aspect": aspect, "num_frames": spec.min_frames,
               "steps": 8 if self.hw and self.hw.accelerator == "cpu" else 20, "seed": 42}
        self.test_job = self.jobs.submit(req)
        self.t_btn.setEnabled(False)
        self.t_stage.setText(tr("Starting local engine…"))
        if self.hw and self.hw.accelerator == "cpu":
            self.t_msg.setText(tr("Running on CPU: this takes a few minutes."))
        self._update_nav()

    def _job_upd(self, jid):
        if jid != self.test_job:
            return
        j = self.jobs.jobs[jid]
        self.t_stage.setText(tr(j.message) if j.stage != "denoising" else tr("Generating… step {a}/{b}").format(a=j.step, b=j.total))
        if j.total and j.step:
            self.t_bar.setValue(int(j.step / j.total * 920))
        if j.eta is not None and j.stage == "denoising":
            self.t_msg.setText(tr("about {t} left").format(t=fmt_duration(j.eta)))

    def _job_fin(self, jid, status):
        if jid != self.test_job:
            return
        j = self.jobs.jobs[jid]
        self.t_btn.setEnabled(True)
        if status == "done":
            self.t_bar.setValue(1000)
            r = j.result
            self.t_stage.setText(tr("Local generation works ✓"))
            self.t_stage.setStyleSheet(f"color:{C['success']};")
            self.t_msg.setText(tr("Rendered {n} frames at {w}×{h} on {d} ({p}) in {t}.").format(
                n=r['num_frames'], w=r['width'], h=r['height'], d=r['device'].upper(), p=r['precision'],
                t=fmt_duration(r['seconds_taken'])))
            self.t_player.load(r["video_path"])
            self.done_lbl.setText(tr("{m} is installed and verified on this computer.\n\nType a prompt on the Create page and press "
                                     "Generate. Use Enhance to expand short ideas into detailed cinematic prompts.").format(
                m=self.choice.model.name))
        else:
            self.t_stage.setText(tr("Test failed") if status == "failed" else tr("Test cancelled"))
            self.t_stage.setStyleSheet(f"color:{C['danger']};")
            self.t_msg.setText(tr(j.error or ""))
        self._update_nav()
