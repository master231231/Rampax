"""Create page: prompt → video. Text-to-video and image-to-video with live progress and preview."""
from __future__ import annotations

import random
import shutil
import uuid
from pathlib import Path

from PySide6.QtCore import Qt, QTimer, Signal
from PySide6.QtGui import QKeySequence, QShortcut
from PySide6.QtWidgets import (QCheckBox, QComboBox, QDoubleSpinBox, QFormLayout, QFrame, QGridLayout, QHBoxLayout,
                               QLabel, QMessageBox, QPlainTextEdit, QProgressBar, QScrollArea, QSizePolicy, QSlider,
                               QSpinBox, QVBoxLayout, QWidget)

from ..core.models import MODELS, ModelSpec, get_model, installed_modes
from ..core.paths import inputs_dir, open_in_file_manager
from ..core.settings import Settings
from ..prompt import enhancer as E
from .jobs import Job, JobManager
from .theme import C, icon
from .widgets import (Collapsible, ImageDropZone, Segmented, VideoPlayer, badge, button, card, fmt_duration, label,
                      section)

EXAMPLES = [
    "A cinematic video of a luxury greenhouse with golden sunlight, realistic plants, slow camera movement and professional commercial lighting.",
    "A red fox trotting through fresh snow in a quiet pine forest at dawn, breath visible in the cold air.",
    "Macro shot of coffee being poured into a glass cup, swirling crema, soft morning window light.",
    "Aerial drone shot over turquoise ocean waves crashing against black volcanic cliffs at sunset.",
]

STAGE_LABEL = {
    "queued": "Queued", "starting": "Starting engine", "encoding": "Understanding prompt", "loading": "Loading model",
    "denoising": "Generating", "decoding": "Decoding frames", "encoding_video": "Encoding MP4",
}


class CreatePage(QWidget):
    openInLibrary = Signal(str)
    toast = Signal(str, str)

    def __init__(self, jobs: JobManager):
        super().__init__()
        self.jobs = jobs
        self.settings = Settings.load()
        self.active_job: str | None = None
        self.last_job: str | None = None
        self._enhanced_text = ""
        self._enhance_req = ""
        self._cpu_only = not _has_gpu()
        self._build()
        self.refresh_models()
        jobs.jobAdded.connect(self._job_changed)
        jobs.jobUpdated.connect(self._job_changed)
        jobs.jobFinished.connect(self._job_finished)
        jobs.enhanceDone.connect(self._enhanced)
        jobs.enhanceFailed.connect(self._enhance_failed)
        QShortcut(QKeySequence("Ctrl+Return"), self, activated=self.generate)

    # ================================================================== layout
    def _build(self) -> None:
        root = QHBoxLayout(self)
        root.setContentsMargins(28, 22, 18, 22)
        root.setSpacing(20)

        # ---------------- left: header, preview, prompt
        left = QVBoxLayout()
        left.setSpacing(16)
        head = QHBoxLayout()
        tl = QVBoxLayout()
        tl.setSpacing(2)
        tl.addWidget(label("Create", "PageTitle"))
        tl.addWidget(label("Describe a scene. Everything renders on this computer.", "PageSub"))
        head.addLayout(tl)
        head.addStretch()
        self.mode = Segmented(["t2v", "i2v"])
        self.mode.set_options(["t2v", "i2v"], {"t2v": "Text → Video", "i2v": "Image → Video"})
        self.mode.changed.connect(self._mode_changed)
        head.addWidget(self.mode)
        left.addLayout(head)

        self.player = VideoPlayer()
        self.player.setMinimumHeight(300)
        self.player.setSizePolicy(QSizePolicy.Expanding, QSizePolicy.Expanding)
        left.addWidget(self.player, 5)

        # progress strip
        self.progress_card = card()
        pl = QVBoxLayout(self.progress_card)
        pl.setContentsMargins(16, 12, 16, 12)
        pl.setSpacing(8)
        r1 = QHBoxLayout()
        self.stage_lbl = label("Ready", "CardTitle")
        self.msg_lbl = label("", "Muted")
        self.msg_lbl.setTextInteractionFlags(Qt.TextSelectableByMouse)
        r1.addWidget(self.stage_lbl)
        r1.addSpacing(8)
        r1.addWidget(self.msg_lbl, 1)
        self.queue_lbl = label("", "Small")
        r1.addWidget(self.queue_lbl)
        self.pause_btn = button("Pause", "pause", "", "Pause after the current denoising step")
        self.cancel_btn = button("Cancel", "stop", "Danger")
        self.retry_btn = button("Retry", "retry", "", "Run the same settings again")
        self.open_btn = button("Show file", "folder", "Ghost")
        for b in (self.pause_btn, self.cancel_btn, self.retry_btn, self.open_btn):
            r1.addWidget(b)
        self.pause_btn.clicked.connect(self._toggle_pause)
        self.cancel_btn.clicked.connect(lambda: self.active_job and self.jobs.cancel(self.active_job))
        self.retry_btn.clicked.connect(self._retry)
        self.open_btn.clicked.connect(self._open_file)
        pl.addLayout(r1)
        self.bar = QProgressBar()
        self.bar.setFixedHeight(8)
        self.bar.setRange(0, 1000)
        self.bar.setValue(0)
        pl.addWidget(self.bar)
        r2 = QHBoxLayout()
        self.step_lbl = label("", "Small")
        self.eta_lbl = label("", "Small")
        r2.addWidget(self.step_lbl)
        r2.addStretch()
        r2.addWidget(self.eta_lbl)
        pl.addLayout(r2)
        left.addWidget(self.progress_card)
        self._set_controls(None)

        # prompt card
        pc = card()
        pcl = QVBoxLayout(pc)
        pcl.setContentsMargins(16, 16, 16, 16)
        pcl.setSpacing(10)
        row = QHBoxLayout()
        row.setSpacing(12)
        self.drop = ImageDropZone()
        self.drop.setFixedWidth(190)
        self.drop.hide()
        row.addWidget(self.drop)
        self.prompt = QPlainTextEdit()
        self.prompt.setObjectName("PromptEdit")
        self.prompt.setPlaceholderText("Describe your video… e.g. “" + EXAMPLES[0] + "”")
        self.prompt.setMinimumHeight(110)
        self.prompt.setMaximumHeight(170)
        self.prompt.textChanged.connect(self._prompt_changed)
        row.addWidget(self.prompt, 1)
        pcl.addLayout(row)

        self.neg = QPlainTextEdit(self.settings.default_negative_prompt)
        self.neg.setPlaceholderText("Negative prompt: things to avoid")
        self.neg.setMaximumHeight(64)
        self.neg_wrap = Collapsible("Negative prompt", self.neg)
        pcl.addWidget(self.neg_wrap)

        ar = QHBoxLayout()
        self.enhance_btn = button("Enhance prompt", "wand", "", "Expand your idea into a detailed cinematic prompt (runs locally)")
        self.enhance_btn.clicked.connect(self.enhance)
        self.revert_btn = button("Undo enhance", "", "Ghost")
        self.revert_btn.hide()
        self.revert_btn.clicked.connect(self._revert_enhance)
        self.example_btn = button("Inspire me", "", "Ghost", "Insert an example prompt")
        self.example_btn.clicked.connect(lambda: self.prompt.setPlainText(random.choice(EXAMPLES)))
        self.image_btn = button("Image", "image", "Ghost", "Add a reference image (image-to-video)")
        self.image_btn.clicked.connect(lambda: (self.mode.set_value("i2v"), self.drop.mousePressEvent(_LeftClick())))
        self.count_lbl = label("", "Small")
        ar.addWidget(self.enhance_btn)
        ar.addWidget(self.revert_btn)
        ar.addWidget(self.example_btn)
        ar.addWidget(self.image_btn)
        ar.addStretch()
        ar.addWidget(self.count_lbl)
        self.est_lbl = label("", "Small")
        ar.addWidget(self.est_lbl)
        self.gen_btn = button("Generate Video", "create", "Primary")
        self.gen_btn.setMinimumWidth(190)
        self.gen_btn.clicked.connect(self.generate)
        ar.addWidget(self.gen_btn)
        pcl.addLayout(ar)
        left.addWidget(pc)
        root.addLayout(left, 1)

        # ---------------- right: settings panel
        panel = QWidget()
        pv = QVBoxLayout(panel)
        pv.setContentsMargins(0, 0, 8, 0)
        pv.setSpacing(16)

        pv.addWidget(section("Model"))
        self.model_cb = QComboBox()
        self.model_cb.currentIndexChanged.connect(self._model_changed)
        pv.addWidget(self.model_cb)
        self.model_info = label("", "Small", wrap=True)
        pv.addWidget(self.model_info)

        pv.addWidget(section("Aspect ratio"))
        self.aspect = Segmented(["16:9", "9:16", "1:1"])
        self.aspect.changed.connect(lambda _v: self._update_estimate())
        pv.addWidget(self.aspect)

        grid = QGridLayout()
        grid.setHorizontalSpacing(10)
        grid.setVerticalSpacing(6)
        grid.addWidget(section("Resolution"), 0, 0)
        grid.addWidget(section("Duration"), 0, 1)
        self.res_cb = QComboBox()
        self.res_cb.currentIndexChanged.connect(lambda _i: self._update_estimate())
        self.dur_cb = QComboBox()
        self.dur_cb.currentIndexChanged.connect(lambda _i: self._update_estimate())
        grid.addWidget(self.res_cb, 1, 0)
        grid.addWidget(self.dur_cb, 1, 1)
        grid.addWidget(section("Frame rate"), 2, 0, 1, 2)
        self.fps_cb = QComboBox()
        self.fps_cb.currentIndexChanged.connect(lambda _i: self._update_estimate())
        grid.addWidget(self.fps_cb, 3, 0, 1, 2)
        pv.addLayout(grid)
        self.frames_lbl = label("", "Small", wrap=True)
        pv.addWidget(self.frames_lbl)

        # direction (prompt-driven) controls
        dirw = QWidget()
        df = QFormLayout(dirw)
        df.setContentsMargins(0, 0, 0, 0)
        df.setSpacing(8)
        df.setLabelAlignment(Qt.AlignLeft)
        self.camera_cb = self._combo(E.CAMERA_MOVES)
        self.light_cb = self._combo(E.LIGHTING)
        self.dof_cb = self._combo(E.DEPTH_OF_FIELD)
        self.style_cb = self._combo(E.STYLES)
        df.addRow(label("Camera", "Muted"), self.camera_cb)
        df.addRow(label("Lighting", "Muted"), self.light_cb)
        df.addRow(label("Depth of field", "Muted"), self.dof_cb)
        df.addRow(label("Style", "Muted"), self.style_cb)
        self.motion = QSlider(Qt.Horizontal)
        self.motion.setRange(0, 5)
        self.motion.setValue(0)
        self.motion_lbl = label("Auto", "Small")
        self.motion.valueChanged.connect(lambda v: self.motion_lbl.setText(
            "Auto" if v == 0 else ["", "Very subtle", "Calm", "Moderate", "Lively", "Dynamic"][v]))
        mr = QHBoxLayout()
        mr.addWidget(self.motion, 1)
        mr.addWidget(self.motion_lbl)
        df.addRow(label("Motion", "Muted"), mr)
        self.realistic = QCheckBox("Realistic motion && physics")
        self.realistic.setChecked(True)
        df.addRow("", self.realistic)
        hint = label("These models are steered by text, so direction controls are added to your prompt. "
                     "They work with every model.", "Small", wrap=True)
        df.addRow(hint)
        pv.addWidget(Collapsible("Camera && look", dirw, expanded=True))

        adv = QWidget()
        af = QFormLayout(adv)
        af.setContentsMargins(0, 0, 0, 0)
        af.setSpacing(8)
        sr = QHBoxLayout()
        self.seed = QSpinBox()
        self.seed.setRange(-1, 2_147_483_647)
        self.seed.setValue(-1)
        self.seed.setSpecialValueText("Random")
        dice = button("", "dice", "Ghost", "New random seed")
        dice.setFixedWidth(34)
        dice.clicked.connect(lambda: self.seed.setValue(random.randint(0, 2_147_483_647)))
        rnd = button("", "x", "Ghost", "Use a random seed each time")
        rnd.setFixedWidth(34)
        rnd.clicked.connect(lambda: self.seed.setValue(-1))
        sr.addWidget(self.seed, 1)
        sr.addWidget(dice)
        sr.addWidget(rnd)
        af.addRow(label("Seed", "Muted"), sr)
        self.steps = QSpinBox()
        self.steps.valueChanged.connect(lambda _v: self._update_estimate())
        af.addRow(label("Steps", "Muted"), self.steps)
        self.guidance = QDoubleSpinBox()
        self.guidance.setSingleStep(0.5)
        self.guidance.setDecimals(1)
        af.addRow(label("Guidance", "Muted"), self.guidance)
        self.upscale = QCheckBox("Upscale output to 1080p (Lanczos)")
        self.upscale.setToolTip("No listed open model renders native 1080p; this upscales the finished video.")
        af.addRow("", self.upscale)
        self.adv_note = label("", "Small", wrap=True)
        af.addRow(self.adv_note)
        pv.addWidget(Collapsible("Advanced", adv, expanded=False))
        pv.addStretch()

        for cb in panel.findChildren(QComboBox):
            # Don't let long item texts widen the panel.
            cb.setSizeAdjustPolicy(QComboBox.AdjustToMinimumContentsLengthWithIcon)
            cb.setMinimumContentsLength(6)
            cb.view().setMinimumWidth(260)
        self.motion_lbl.setFixedWidth(64)
        scroll = QScrollArea()
        scroll.setWidget(panel)
        scroll.setWidgetResizable(True)
        scroll.setFixedWidth(330)
        scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        root.addWidget(scroll)

    def _combo(self, mapping: dict) -> QComboBox:
        cb = QComboBox()
        for k in mapping:
            cb.addItem("Auto" if k == "auto" else k.capitalize(), k)
        return cb

    # ================================================================== models & options
    def refresh_models(self) -> None:
        self.settings = Settings.load()
        cur = self.model_cb.currentData() or self.settings.default_model
        self.model_cb.blockSignals(True)
        self.model_cb.clear()
        for m in MODELS:
            modes = installed_modes(m)
            tag = "" if modes else "  (not installed)"
            caps = " · T2V" + (" + I2V" if "i2v" in m.modes else "")
            self.model_cb.addItem(f"{m.name}{caps}{tag}", m.id)
        idx = self.model_cb.findData(cur)
        if idx < 0:
            idx = next((i for i, m in enumerate(MODELS) if installed_modes(m)), 0)
        self.model_cb.setCurrentIndex(idx)
        self.model_cb.blockSignals(False)
        self._model_changed()

    @property
    def spec(self) -> ModelSpec:
        return get_model(self.model_cb.currentData())

    def _model_changed(self, *_):
        spec = self.spec
        modes = installed_modes(spec)
        info = f"{spec.params} · {spec.native_fps} fps native · {spec.license_name}"
        if not modes:
            info = "Not installed — download it on the Models page.  " + info
        elif self.mode.value() == "i2v" and "i2v" not in modes:
            info = ("This model has no image-to-video mode installed. " if "i2v" in spec.modes else
                    "This model is text-to-video only. ") + info
        self.model_info.setText(info)
        # resolutions
        self.res_cb.blockSignals(True)
        prev = self.res_cb.currentText()
        self.res_cb.clear()
        for r in spec.resolutions:
            self.res_cb.addItem(r)
        i = self.res_cb.findText(prev)
        self.res_cb.setCurrentIndex(i if i >= 0 else self.res_cb.findText(spec.default_resolution))
        self.res_cb.blockSignals(False)
        self.aspect.set_options(spec.aspects())
        # durations
        self.dur_cb.blockSignals(True)
        prev_d = self.dur_cb.currentData()
        self.dur_cb.clear()
        seen = set()
        for s in [1, 2, 3, 4, 5, 6, 8, 10]:
            n = spec.frames_for_seconds(s)
            if n in seen:
                continue
            seen.add(n)
            self.dur_cb.addItem(f"{n / spec.native_fps:.1f} s  ({n} frames)", s)
        i = self.dur_cb.findData(prev_d) if prev_d else -1
        self.dur_cb.setCurrentIndex(i if i >= 0 else min(2, self.dur_cb.count() - 1))
        self.dur_cb.blockSignals(False)
        # fps
        self.fps_cb.blockSignals(True)
        self.fps_cb.clear()
        self.fps_cb.addItem(f"{spec.native_fps} fps (native)", 0)
        for f in (24, 30, 60):
            if f > spec.native_fps:
                self.fps_cb.addItem(f"{f} fps (motion-interpolated)", f)
        self.fps_cb.blockSignals(False)
        # advanced
        self.steps.setRange(*spec.steps_range)
        self.steps.setValue(spec.default_steps)
        self.guidance.setRange(*spec.guidance_range)
        self.guidance.setValue(spec.default_guidance)
        self.neg_wrap.setVisible(spec.supports_negative)
        self.adv_note.setText("" if spec.supports_negative else f"{spec.name} does not use a negative prompt.")
        self.mode.set_options(["t2v", "i2v"] if "i2v" in spec.modes else ["t2v"],
                              {"t2v": "Text → Video", "i2v": "Image → Video"})
        self._mode_changed(self.mode.value())
        self._update_estimate()

    def _mode_changed(self, mode: str):
        self.drop.setVisible(mode == "i2v")
        self.image_btn.setVisible("i2v" in self.spec.modes and mode != "i2v")
        self._update_gen_state()

    def _prompt_changed(self):
        n = len(self.prompt.toPlainText())
        self.count_lbl.setText(f"{n} chars" if n else "")
        if self._enhanced_text and self.prompt.toPlainText() != self._enhanced_text:
            self.revert_btn.hide()
        self._update_gen_state()

    def _update_gen_state(self):
        spec = self.spec
        ok = bool(installed_modes(spec)) and self.mode.value() in installed_modes(spec)
        self.gen_btn.setEnabled(ok)
        self.gen_btn.setToolTip("" if ok else "Install this model (or its image-to-video weights) on the Models page.")

    def _update_estimate(self):
        spec = self.spec
        res = self.res_cb.currentText() or spec.default_resolution
        sizes = spec.resolutions.get(res, {})
        w, h = sizes.get(self.aspect.value(), next(iter(sizes.values()), (0, 0)))
        secs = self.dur_cb.currentData() or 3
        n = spec.frames_for_seconds(secs)
        fps = self.fps_cb.currentData() or spec.native_fps
        self.frames_lbl.setText(f"{w}×{h} · {n} frames · {n / spec.native_fps:.1f} s at {spec.native_fps} fps"
                                + (f" → {fps} fps" if fps != spec.native_fps else ""))

    # ================================================================== prompt assistant
    def _direction(self) -> dict:
        return {"camera": self.camera_cb.currentData(), "lighting": self.light_cb.currentData(),
                "dof": self.dof_cb.currentData(), "style": self.style_cb.currentData(),
                "motion": self.motion.value() or None, "realistic_motion": self.realistic.isChecked()}

    def enhance(self):
        text = self.prompt.toPlainText().strip()
        if not text:
            self.toast.emit("Type an idea first, then Enhance.", "warning")
            return
        self._before_enhance = text
        llm = Settings.load().prompt_llm
        if llm and E.llm_installed(llm):
            self.enhance_btn.setEnabled(False)
            self.enhance_btn.setText("Thinking…")
            self._enhance_req = self.jobs.enhance(text, self._direction(), llm, self.spec.family)
        else:
            self._apply_enhanced(E.rules_enhance(text, self._direction()))

    def _enhanced(self, rid: str, res: dict):
        if rid == self._enhance_req:
            self._apply_enhanced(res)

    def _enhance_failed(self, rid: str, msg: str):
        if rid == self._enhance_req:
            self.enhance_btn.setEnabled(True)
            self.enhance_btn.setText("Enhance prompt")
            self._apply_enhanced(E.rules_enhance(self._before_enhance, self._direction()))
            self.toast.emit(f"Local LLM unavailable ({msg[:60]}); used built-in director.", "warning")

    def _apply_enhanced(self, res: dict):
        self.enhance_btn.setEnabled(True)
        self.enhance_btn.setText("Enhance prompt")
        self._enhanced_text = res["prompt"]
        self.prompt.setPlainText(res["prompt"])
        if self.spec.supports_negative:
            self.neg.setPlainText(res["negative_prompt"])
        self.revert_btn.show()
        who = "local LLM" if res.get("engine") != "built-in" else "built-in director"
        self.toast.emit(res.get("note") or f"Prompt expanded by the {who}.", "success")

    def _revert_enhance(self):
        if getattr(self, "_before_enhance", ""):
            self.prompt.setPlainText(self._before_enhance)
        self.revert_btn.hide()

    # ================================================================== generation
    def build_request(self) -> dict | None:
        spec = self.spec
        text = self.prompt.toPlainText().strip()
        if not text:
            self.toast.emit("Describe the video you want first.", "warning")
            return None
        mode = self.mode.value()
        image = ""
        if mode == "i2v":
            if not self.drop.path:
                self.toast.emit("Add a reference image for image-to-video.", "warning")
                return None
            src = Path(self.drop.path)
            image = str(inputs_dir() / f"{uuid.uuid4().hex[:8]}_{src.name}")
            shutil.copy2(src, image)
        direction = self._direction()
        already = self._enhanced_text and text == self._enhanced_text
        prompt = text if already else E.apply_direction(text, direction)
        res = self.res_cb.currentText()
        w, h = spec.resolutions[res].get(self.aspect.value(), next(iter(spec.resolutions[res].values())))
        return {
            "model_id": spec.id, "mode": mode, "prompt": prompt, "user_prompt": getattr(self, "_before_enhance", text) if already else text,
            "negative_prompt": self.neg.toPlainText().strip() if spec.supports_negative else "",
            "image_path": image, "aspect": self.aspect.value(), "resolution": res, "width": w, "height": h,
            "seconds": self.dur_cb.currentData() or 3, "num_frames": spec.frames_for_seconds(self.dur_cb.currentData() or 3),
            "output_fps": self.fps_cb.currentData() or 0, "upscale_height": 1080 if self.upscale.isChecked() else 0,
            "steps": self.steps.value(), "guidance": self.guidance.value(), "seed": self.seed.value(),
            "direction": direction,
        }

    def generate(self):
        if not self.gen_btn.isEnabled():
            return
        req = self.build_request()
        if not req:
            return
        spec = self.spec
        if self._cpu_only and req["width"] * req["height"] > 500 * 300 and not getattr(self, "_cpu_warned", False):
            self._cpu_warned = True
            if QMessageBox.question(self, "Rendering on CPU",
                                    "No GPU is available, so this renders on the CPU. Resolutions above Draft "
                                    "can take an hour or more. Continue?") != QMessageBox.Yes:
                return
        jid = self.jobs.submit(req)
        if not self.active_job or self.jobs.jobs[self.active_job].status in ("done", "failed", "cancelled"):
            self.active_job = jid
        self._job_changed(jid)
        s = Settings.load()
        s.default_model = spec.id
        s.save()

    def load_request(self, req: dict) -> None:
        """Re-use settings from the library/history."""
        i = self.model_cb.findData(req.get("model_id"))
        if i >= 0:
            self.model_cb.setCurrentIndex(i)
        self._enhanced_text = ""
        self.prompt.setPlainText(req.get("user_prompt") or req.get("prompt") or "")
        if req.get("negative_prompt"):
            self.neg.setPlainText(req["negative_prompt"])
        if req.get("resolution"):
            j = self.res_cb.findText(req["resolution"])
            if j >= 0:
                self.res_cb.setCurrentIndex(j)
        if req.get("aspect"):
            self.aspect.set_value(req["aspect"])
        if req.get("seed") is not None:
            self.seed.setValue(int(req["seed"]))
        if req.get("steps"):
            self.steps.setValue(int(req["steps"]))
        if req.get("guidance"):
            self.guidance.setValue(float(req["guidance"]))
        d = req.get("direction") or {}
        for cb, k in ((self.camera_cb, "camera"), (self.light_cb, "lighting"), (self.dof_cb, "dof"), (self.style_cb, "style")):
            j = cb.findData(d.get(k, "auto"))
            cb.setCurrentIndex(max(0, j))
        self.motion.setValue(int(d.get("motion") or 0))
        if req.get("mode") == "i2v" and req.get("image_path") and Path(req["image_path"]).exists():
            self.mode.set_value("i2v")
            self.drop.set_image(req["image_path"])
        else:
            self.mode.set_value("t2v")

    # ================================================================== job display
    def _set_controls(self, job: Job | None):
        running = bool(job and job.status in ("running", "paused", "queued"))
        self.pause_btn.setVisible(bool(job and job.status in ("running", "paused")))
        self.cancel_btn.setVisible(running)
        self.retry_btn.setVisible(bool(job and job.status in ("failed", "cancelled", "done")))
        self.retry_btn.setText("Retry" if job and job.status != "done" else "Re-roll")
        self.open_btn.setVisible(bool(job and job.status == "done"))
        if job and job.status == "paused":
            self.pause_btn.setText("Resume")
            self.pause_btn.setIcon(icon("play", C["text2"]))
        else:
            self.pause_btn.setText("Pause")
            self.pause_btn.setIcon(icon("pause", C["text2"]))

    def _job_changed(self, jid: str):
        if self.active_job is None or self.jobs.jobs.get(self.active_job, None) is None or \
                self.jobs.jobs[self.active_job].status in ("done", "failed", "cancelled") and \
                self.jobs.jobs[jid].status in ("running", "paused"):
            self.active_job = jid
        q = len(self.jobs.queued())
        self.queue_lbl.setText(f"{q} queued" if q else "")
        if jid != self.active_job:
            return
        job = self.jobs.jobs[jid]
        self._set_controls(job)
        color = {"failed": C["danger"], "cancelled": C["warning"], "done": C["success"], "paused": C["warning"]}.get(job.status)
        title = {"done": "Complete", "failed": "Failed", "cancelled": "Cancelled", "paused": "Paused"}.get(
            job.status, STAGE_LABEL.get(job.stage, job.stage.title()))
        self.stage_lbl.setText(title)
        self.stage_lbl.setStyleSheet(f"color:{color};" if color else "")
        self.msg_lbl.setText(job.message)
        self.msg_lbl.setToolTip(job.trace[-1500:] if job.trace else job.message)
        if job.total and job.step:
            frac = job.step / job.total
            # reserve the last 8% for VAE decode + MP4 encode
            v = int(frac * 920) if job.status != "done" else 1000
            self.bar.setValue(v)
            self.step_lbl.setText(f"Step {job.step} / {job.total}")
            self.eta_lbl.setText(f"Elapsed {fmt_duration(job.elapsed)}  ·  About {fmt_duration(job.eta)} left"
                                 if job.status in ("running", "paused") and job.stage == "denoising" else "")
        else:
            self.bar.setValue(1000 if job.status == "done" else 0)
            self.step_lbl.setText("")
            self.eta_lbl.setText("")
        if job.stage in ("decoding", "encoding_video") and job.status == "running":
            self.bar.setValue(960)
        if job.status == "done":
            self.step_lbl.setText(f"{job.result['width']}×{job.result['height']} · {job.result['num_frames']} frames · "
                                  f"seed {job.req.get('seed')}")
            self.eta_lbl.setText(f"{job.result['device'].upper()} · {job.result['precision']} · {job.result['seconds_taken']:.0f}s")

    def _job_finished(self, jid: str, status: str):
        job = self.jobs.jobs[jid]
        self.last_job = jid
        if status == "done":
            self.player.load(job.result["video_path"])
            self.toast.emit("Video ready — saved to your library.", "success")
        elif status == "failed":
            self.toast.emit("Generation failed: " + job.error[:120], "error")
        nxt = next((j for j in self.jobs.order if self.jobs.jobs[j].status in ("running", "queued")), None)
        if nxt and jid == self.active_job:
            QTimer.singleShot(2500, lambda: self._job_changed(nxt))

    def _toggle_pause(self):
        job = self.jobs.jobs.get(self.active_job or "")
        if not job:
            return
        if job.status == "paused":
            self.jobs.resume()
        else:
            self.jobs.pause()
            self.msg_lbl.setText("Pausing after the current step…")

    def _retry(self):
        if self.active_job:
            job = self.jobs.jobs[self.active_job]
            jid = self.jobs.retry(self.active_job, new_seed=job.status == "done")
            if jid:
                self.active_job = jid
                self._job_changed(jid)

    def _open_file(self):
        job = self.jobs.jobs.get(self.active_job or "")
        if job and job.result:
            open_in_file_manager(Path(job.result["video_path"]))


class _LeftClick:
    def button(self):
        return Qt.LeftButton


def _has_gpu() -> bool:
    """Cheap GPU check for the GUI process (doesn't import torch)."""
    from ..core.hardware import _apple_gpu, _nvidia_smi, _rocm_smi

    try:
        return bool(_nvidia_smi()[0] or _rocm_smi() or _apple_gpu(16))
    except Exception:
        return True
