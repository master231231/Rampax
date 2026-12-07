"""Models page (hardware report, compatibility, install/remove) and Settings page."""
from __future__ import annotations

import shutil

from PySide6.QtCore import QObject, Qt, QThread, QUrl, Signal
from PySide6.QtGui import QDesktopServices
from PySide6.QtWidgets import (QCheckBox, QComboBox, QFileDialog, QFormLayout, QGridLayout, QHBoxLayout, QLineEdit,
                               QMessageBox, QPlainTextEdit, QProgressBar, QPushButton, QScrollArea, QSpinBox,
                               QVBoxLayout, QWidget)

from ..core.hardware import HardwareReport, detect
from ..core.models import (MODELS, PROMPT_LLMS, Compatibility, assess, installed_modes, is_installed, model_path,
                           recommend)
from ..core.paths import models_dir, open_in_file_manager, studio_root
from ..core.settings import DEFAULT_NEGATIVE, Settings
from ..prompt.enhancer import llm_installed
from .jobs import Downloader
from .theme import C
from .widgets import badge, button, card, label, section

LEVEL = {
    "recommended": ("Recommended", C["success"]),
    "good": ("Compatible", C["info"]),
    "limited": ("Limited", C["warning"]),
    "slow": ("CPU — slow", C["warning"]),
    "incompatible": ("Not compatible", C["danger"]),
}


class HardwareThread(QThread):
    ready = Signal(object)

    def run(self):
        self.ready.emit(detect())


def confirm_license(parent, name: str, license_name: str, url: str, gb: float) -> bool:
    box = QMessageBox(parent)
    box.setWindowTitle("Download model weights")
    box.setText(f"<b>{name}</b> — about {gb:.0f} GB from the official Hugging Face repository.")
    box.setInformativeText(f"License: <a href='{url}'>{license_name}</a><br><br>"
                           "By downloading you agree to the model's license terms. "
                           "After this download the model runs fully offline.")
    box.setTextFormat(Qt.RichText)
    box.setStandardButtons(QMessageBox.Yes | QMessageBox.Cancel)
    box.button(QMessageBox.Yes).setText("Accept && download")
    return box.exec() == QMessageBox.Yes


class ModelCard(QWidget):
    def __init__(self, page: "ModelsPage", spec, comp: Compatibility):
        super().__init__()
        self.page, self.spec = page, spec
        c = card()
        outer = QVBoxLayout(self)
        outer.setContentsMargins(0, 0, 0, 0)
        outer.addWidget(c)
        lay = QVBoxLayout(c)
        lay.setContentsMargins(18, 16, 18, 16)
        lay.setSpacing(8)
        top = QHBoxLayout()
        top.addWidget(label(spec.name, "CardTitle"))
        txt, col = LEVEL[comp.level]
        top.addWidget(badge(txt, col))
        modes = installed_modes(spec)
        if modes:
            top.addWidget(badge("Installed: " + " + ".join(m.upper() for m in modes), C["success"]))
        top.addStretch()
        caps = " + ".join({"t2v": "Text→Video", "i2v": "Image→Video"}[m] for m in spec.modes)
        top.addWidget(label(caps, "Small"))
        lay.addLayout(top)
        lay.addWidget(label(spec.description, "Muted", wrap=True))
        g = QGridLayout()
        g.setHorizontalSpacing(18)
        facts = [("Parameters", spec.params), ("Native", f"{', '.join(spec.resolutions)} · {spec.native_fps} fps · "
                                                       f"up to {spec.max_seconds():.0f}s"),
                 ("GPU memory", f"{spec.min_vram_gb:.0f} GB min (offload) · {spec.rec_vram_gb:.0f} GB recommended"),
                 ("Download", f"{spec.download_gb:.0f} GB" + (" (+ separate I2V weights)" if spec.i2v_repo_id else ""))]
        for i, (k, v) in enumerate(facts):
            g.addWidget(label(k, "Small"), i // 2, (i % 2) * 2)
            g.addWidget(label(v, "Value"), i // 2, (i % 2) * 2 + 1)
        lay.addLayout(g)
        lay.addWidget(label("On this computer: " + " ".join(comp.reasons), "Small", wrap=True))
        lic = QPushButton(f"License: {spec.license_name}  ↗")
        lic.setObjectName("Ghost")
        lic.setStyleSheet(f"text-align:left; color:{C['accent2']}; padding:2px 0;")
        lic.setCursor(Qt.PointingHandCursor)
        lic.clicked.connect(lambda: QDesktopServices.openUrl(QUrl(spec.license_url)))
        lay.addWidget(lic)

        self.bar = QProgressBar()
        self.bar.setRange(0, 1000)
        self.bar.hide()
        self.status = label("", "Small")
        self.status.hide()
        lay.addWidget(self.bar)
        lay.addWidget(self.status)
        row = QHBoxLayout()
        row.addStretch()
        self.buttons = []
        if not is_installed(spec.id):
            b = button(f"Download ({spec.download_gb:.0f} GB)", "download", "Primary" if comp.level == "recommended" else "")
            b.clicked.connect(lambda: page.download(spec, False))
            b.setEnabled(comp.usable or True)
            self.buttons.append(b)
        if spec.i2v_repo_id and is_installed(spec.id) and not is_installed(spec.id, i2v=True):
            gb = spec.extra.get("i2v_download_gb", spec.download_gb)
            b = button(f"Add image-to-video ({gb:.0f} GB)", "download")
            b.clicked.connect(lambda: page.download(spec, True))
            self.buttons.append(b)
        if is_installed(spec.id):
            b = button("Show files", "folder", "Ghost")
            b.clicked.connect(lambda: open_in_file_manager(model_path(spec.id)))
            self.buttons.append(b)
            b = button("Remove", "trash", "Danger")
            b.clicked.connect(lambda: page.remove(spec))
            self.buttons.append(b)
        self.cancel_btn = button("Cancel download", "x", "Danger")
        self.cancel_btn.hide()
        self.cancel_btn.clicked.connect(lambda: page.dl.cancel(self.key))
        self.buttons.append(self.cancel_btn)
        for b in self.buttons:
            row.addWidget(b)
        lay.addLayout(row)
        self.key = spec.id

    def downloading(self, on: bool):
        for b in self.buttons:
            b.setVisible(not on if b is not self.cancel_btn else on)
        self.bar.setVisible(on)
        self.status.setVisible(on)


class ModelsPage(QWidget):
    changed = Signal()
    toast = Signal(str, str)

    def __init__(self):
        super().__init__()
        self.hw: HardwareReport | None = None
        self.cards: dict[str, ModelCard] = {}
        self.dl = Downloader()
        self.dl.progress.connect(self._progress)
        self.dl.info.connect(self._info)
        self.dl.finished.connect(self._finished)
        root = QVBoxLayout(self)
        root.setContentsMargins(28, 22, 22, 22)
        root.setSpacing(14)
        head = QHBoxLayout()
        tl = QVBoxLayout()
        tl.setSpacing(2)
        tl.addWidget(label("Models", "PageTitle"))
        tl.addWidget(label("Open-weight video models that run on your own hardware.", "PageSub"))
        head.addLayout(tl)
        head.addStretch()
        rs = button("Re-scan hardware", "cpu")
        rs.clicked.connect(self.scan)
        head.addWidget(rs)
        root.addLayout(head)
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        self.body = QWidget()
        self.bl = QVBoxLayout(self.body)
        self.bl.setContentsMargins(0, 0, 8, 0)
        self.bl.setSpacing(14)
        scroll.setWidget(self.body)
        root.addWidget(scroll, 1)
        self._th = None
        self.scan()

    def scan(self):
        self._th = HardwareThread()
        self._th.ready.connect(self._got_hw)
        self._th.start()

    def _got_hw(self, hw: HardwareReport):
        self.hw = hw
        self.rebuild()

    def rebuild(self):
        while self.bl.count():
            it = self.bl.takeAt(0)
            if it.widget():
                it.widget().deleteLater()
        self.cards.clear()
        hw = self.hw
        if not hw:
            return
        hc = card()
        hl = QVBoxLayout(hc)
        hl.setContentsMargins(18, 16, 18, 16)
        hl.addWidget(section("This computer"))
        g = QGridLayout()
        g.setHorizontalSpacing(24)
        g.setVerticalSpacing(6)
        for i, (k, v) in enumerate(hw.summary_lines()):
            g.addWidget(label(k, "Small"), i % 4, (i // 4) * 2)
            g.addWidget(label(v, "Value"), i % 4, (i // 4) * 2 + 1)
        hl.addLayout(g)
        for n in hw.notes:
            hl.addWidget(label("• " + n, "Small", wrap=True))
        self.bl.addWidget(hc)
        primary, results = recommend(hw)
        self.bl.addWidget(section("Video models"))
        for comp in results:
            mc = ModelCard(self, comp.model, comp)
            self.cards[comp.model.id] = mc
            self.bl.addWidget(mc)
            for key in (comp.model.id, comp.model.id + ":i2v"):
                if self.dl.busy(key):
                    mc.key = key
                    mc.downloading(True)
        self.bl.addWidget(section("Prompt assistant (optional local LLM)"))
        for llm in PROMPT_LLMS:
            self.bl.addWidget(self._llm_card(llm))
        self.bl.addStretch()

    def _llm_card(self, llm: dict) -> QWidget:
        c = card()
        lay = QVBoxLayout(c)
        lay.setContentsMargins(18, 16, 18, 16)
        top = QHBoxLayout()
        top.addWidget(label(llm["name"], "CardTitle"))
        inst = llm_installed(llm["id"])
        active = Settings.load().prompt_llm == llm["id"]
        if inst:
            top.addWidget(badge("Installed", C["success"]))
        if active:
            top.addWidget(badge("In use", C["accent"]))
        top.addStretch()
        lay.addLayout(top)
        lay.addWidget(label(llm["description"] + " Without it, the built-in director (rules engine) is used.", "Muted", wrap=True))
        lay.addWidget(label(f"{llm['download_gb']:.1f} GB · {llm['license_name']}", "Small"))
        row = QHBoxLayout()
        row.addStretch()
        if not inst:
            b = button(f"Download ({llm['download_gb']:.1f} GB)", "download")
            b.clicked.connect(lambda: self._dl_llm(llm))
            row.addWidget(b)
        else:
            b = button("Use built-in director" if active else "Use for prompt assistant")
            b.clicked.connect(lambda: self._use_llm("" if active else llm["id"]))
            row.addWidget(b)
        lay.addLayout(row)
        return c

    def _use_llm(self, llm_id: str):
        s = Settings.load()
        s.prompt_llm = llm_id
        s.save()
        self.rebuild()
        self.changed.emit()

    def _dl_llm(self, llm):
        if not confirm_license(self, llm["name"], llm["license_name"], llm["license_url"], llm["download_gb"]):
            return
        self.dl.start("llm:" + llm["id"], ["--llm", llm["id"]])
        self.toast.emit(f"Downloading {llm['name']}…", "info")

    def download(self, spec, i2v: bool):
        gb = spec.extra.get("i2v_download_gb", spec.download_gb) if i2v else spec.download_gb
        if not confirm_license(self, spec.name + (" (image-to-video)" if i2v else ""), spec.license_name,
                               spec.license_url, gb):
            return
        s = Settings.load()
        if spec.id not in s.accepted_licenses:
            s.accepted_licenses.append(spec.id)
            s.save()
        key = spec.id + (":i2v" if i2v else "")
        self.dl.start(key, [spec.id] + (["--i2v"] if i2v else []))
        mc = self.cards.get(spec.id)
        if mc:
            mc.key = key
            mc.downloading(True)
            mc.status.setText("Connecting to huggingface.co…")

    def remove(self, spec):
        if QMessageBox.question(self, "Remove model", f"Delete the {spec.name} weights from disk "
                                f"({model_path(spec.id)})?") != QMessageBox.Yes:
            return
        shutil.rmtree(model_path(spec.id), ignore_errors=True)
        shutil.rmtree(model_path(spec.id, i2v=True), ignore_errors=True)
        self.rebuild()
        self.changed.emit()

    def _card_for(self, key: str):
        return self.cards.get(key.split(":")[0])

    def _progress(self, key, b, total, speed):
        mc = self._card_for(key)
        if mc:
            mc.bar.setValue(int(b / max(1, total) * 1000))
            eta = (total - b) / speed if speed > 1e5 else None
            mc.status.setText(f"{b / 1e9:.2f} / {total / 1e9:.2f} GB · {speed / 1e6:.1f} MB/s"
                              + (f" · {int(eta // 60)}m {int(eta % 60)}s left" if eta else ""))

    def _info(self, key, e):
        mc = self._card_for(key)
        if mc and e.get("verifying"):
            mc.status.setText("Verifying files…")

    def _finished(self, key, ok, msg):
        if ok:
            self.toast.emit("Model installed. It now runs fully offline.", "success")
        else:
            self.toast.emit(f"Download failed: {msg[:140]}", "error")
        self.rebuild()
        self.changed.emit()


class SettingsPage(QWidget):
    changed = Signal()
    rerunSetup = Signal()
    toast = Signal(str, str)

    def __init__(self):
        super().__init__()
        root = QVBoxLayout(self)
        root.setContentsMargins(28, 22, 28, 22)
        root.setSpacing(14)
        tl = QVBoxLayout()
        tl.setSpacing(2)
        tl.addWidget(label("Settings", "PageTitle"))
        tl.addWidget(label("Everything is stored locally in " + str(studio_root()), "PageSub"))
        root.addLayout(tl)
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        body = QWidget()
        bl = QVBoxLayout(body)
        bl.setContentsMargins(0, 0, 8, 0)
        bl.setSpacing(14)
        scroll.setWidget(body)
        root.addWidget(scroll, 1)

        def group(title):
            c = card()
            l = QFormLayout(c)
            l.setContentsMargins(18, 16, 18, 16)
            l.setSpacing(10)
            l.setLabelAlignment(Qt.AlignLeft)
            l.addRow(section(title))
            bl.addWidget(c)
            return l

        g = group("Storage")
        self.out = QLineEdit()
        self.out.setPlaceholderText(str(studio_root() / "Generated"))
        g.addRow("Videos folder", self._browse(self.out))
        self.mdir = QLineEdit()
        self.mdir.setPlaceholderText(str(studio_root() / "Models"))
        g.addRow("Models folder", self._browse(self.mdir))

        g = group("Performance")
        self.mem = QComboBox()
        for k, v in [("auto", "Automatic (recommended)"), ("gpu", "Full GPU — fastest, most VRAM"),
                     ("model_offload", "Model CPU offload — balanced"),
                     ("sequential_offload", "Sequential offload — lowest VRAM, slowest"), ("cpu", "CPU only")]:
            self.mem.addItem(v, k)
        g.addRow("Memory mode", self.mem)
        self.prec = QComboBox()
        for k, v in [("auto", "Automatic"), ("bf16", "BF16"), ("fp16", "FP16"), ("fp32", "FP32 (CPU, slow)")]:
            self.prec.addItem(v, k)
        g.addRow("Precision", self.prec)
        self.keep = QCheckBox("Keep the model loaded between generations (faster, uses memory)")
        g.addRow("", self.keep)
        self.tiling = QCheckBox("VAE tiling (lower memory when decoding frames)")
        g.addRow("", self.tiling)
        self.crf = QSpinBox()
        self.crf.setRange(10, 30)
        self.crf.setToolTip("H.264 CRF: lower = higher quality / bigger files. 16 is visually lossless.")
        g.addRow("MP4 quality (CRF)", self.crf)

        g = group("Prompting")
        self.neg = QPlainTextEdit()
        self.neg.setMaximumHeight(90)
        g.addRow("Default negative prompt", self.neg)
        reset = button("Reset to default", "", "Ghost")
        reset.clicked.connect(lambda: self.neg.setPlainText(DEFAULT_NEGATIVE))
        g.addRow("", reset)

        g = group("Privacy")
        g.addRow(label("• Inference runs in a local child process with Hugging Face offline mode forced on.\n"
                       "• The app opens no network ports and uses no cloud APIs or accounts.\n"
                       "• The network is only used when you click Download on the Models page.\n"
                       "• Videos, prompts and history never leave this computer.", "Muted", wrap=True))
        rs = button("Run setup wizard again", "retry")
        rs.clicked.connect(self.rerunSetup.emit)
        g.addRow("", rs)

        row = QHBoxLayout()
        row.addStretch()
        save = button("Save settings", "check", "Primary")
        save.clicked.connect(self.save)
        row.addWidget(save)
        bl.addLayout(row)
        bl.addStretch()
        self.load()

    def _browse(self, edit: QLineEdit) -> QWidget:
        w = QWidget()
        l = QHBoxLayout(w)
        l.setContentsMargins(0, 0, 0, 0)
        l.addWidget(edit, 1)
        b = button("Browse…")
        b.clicked.connect(lambda: (lambda d: d and edit.setText(d))(QFileDialog.getExistingDirectory(self, "Choose folder")))
        l.addWidget(b)
        return w

    def load(self):
        s = Settings.load()
        self.out.setText(s.output_dir)
        self.mdir.setText(s.models_dir)
        self.mem.setCurrentIndex(max(0, self.mem.findData(s.memory_mode)))
        self.prec.setCurrentIndex(max(0, self.prec.findData(s.precision)))
        self.keep.setChecked(s.keep_model_loaded)
        self.tiling.setChecked(s.vae_tiling)
        self.crf.setValue(s.video_crf)
        self.neg.setPlainText(s.default_negative_prompt)

    def save(self):
        s = Settings.load()
        s.output_dir = self.out.text().strip()
        s.models_dir = self.mdir.text().strip()
        s.memory_mode = self.mem.currentData()
        s.precision = self.prec.currentData()
        s.keep_model_loaded = self.keep.isChecked()
        s.vae_tiling = self.tiling.isChecked()
        s.video_crf = self.crf.value()
        s.default_negative_prompt = self.neg.toPlainText().strip()
        s.save()
        self.changed.emit()
        self.toast.emit("Settings saved.", "success")
