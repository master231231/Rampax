"""Reusable widgets: cards, segmented control, image drop zone, video player, helpers."""
from __future__ import annotations

from pathlib import Path

from PySide6.QtCore import QEasingCurve, QPropertyAnimation, QSize, Qt, QTimer, QUrl, Signal
from PySide6.QtGui import QColor, QPainter, QPainterPath, QPixmap
from PySide6.QtMultimedia import QMediaPlayer
from PySide6.QtMultimediaWidgets import QVideoWidget
from PySide6.QtWidgets import (QButtonGroup, QFileDialog, QFrame, QGraphicsDropShadowEffect, QHBoxLayout, QLabel,
                               QPushButton, QSizePolicy, QSlider, QStackedLayout, QVBoxLayout, QWidget)

from ..i18n import is_rtl, tr
from .theme import C, icon

IMAGE_FILTER = "Images (*.png *.jpg *.jpeg *.webp *.bmp *.tif *.tiff)"


def card(name: str = "Card") -> QFrame:
    f = QFrame()
    f.setObjectName(name)
    return f


def label(text: str = "", name: str = "", wrap: bool = False) -> QLabel:
    lb = QLabel(text)
    if name:
        lb.setObjectName(name)
    lb.setWordWrap(wrap)
    return lb


def section(text: str) -> QLabel:
    return label(text.upper(), "SectionTitle")


def button(text: str = "", icon_name: str = "", name: str = "", tip: str = "", icon_color: str | None = None) -> QPushButton:
    b = QPushButton(text)
    if name:
        b.setObjectName(name)
    if icon_name:
        b.setIcon(icon(icon_name, icon_color or ("#FFFFFF" if name == "Primary" else C["text2"])))
        b.setIconSize(QSize(16, 16))
    if tip:
        b.setToolTip(tip)
    b.setCursor(Qt.PointingHandCursor)
    return b


def shadow(w: QWidget, blur: int = 40, alpha: int = 120, dy: int = 12) -> None:
    eff = QGraphicsDropShadowEffect(w)
    eff.setBlurRadius(blur)
    eff.setColor(QColor(0, 0, 0, alpha))
    eff.setOffset(0, dy)
    w.setGraphicsEffect(eff)


def fmt_duration(s: float | None) -> str:
    if s is None or s < 0:
        return "—"
    s = int(round(s))
    if s >= 3600:
        return tr("{h}h {m:02d}m").format(h=s // 3600, m=s // 60 % 60)
    if s >= 60:
        return tr("{m}m {s:02d}s").format(m=s // 60, s=s % 60)
    return tr("{s}s").format(s=s)


def badge(text: str, color: str) -> QLabel:
    lb = QLabel(text)
    lb.setStyleSheet(f"color:{color}; background: rgba({QColor(color).red()},{QColor(color).green()},"
                     f"{QColor(color).blue()},0.12); border:1px solid rgba({QColor(color).red()},"
                     f"{QColor(color).green()},{QColor(color).blue()},0.35); border-radius:9px; padding:2px 8px;"
                     f"font-size:11px; font-weight:600;")
    lb.setSizePolicy(QSizePolicy.Maximum, QSizePolicy.Fixed)
    return lb


class Segmented(QFrame):
    changed = Signal(str)

    def __init__(self, options: list[str] | None = None):
        super().__init__()
        self.setObjectName("SegGroup")
        self.lay = QHBoxLayout(self)
        self.lay.setContentsMargins(3, 3, 3, 3)
        self.lay.setSpacing(2)
        self.group = QButtonGroup(self)
        self.group.setExclusive(True)
        self.group.buttonClicked.connect(lambda b: self.changed.emit(b.property("value")))
        self.set_options(options or [])

    def set_options(self, options: list[str], labels: dict | None = None) -> None:
        current = self.value()
        for b in self.group.buttons():
            self.group.removeButton(b)
            self.lay.removeWidget(b)
            b.setParent(None)
            b.deleteLater()
        for opt in options:
            b = QPushButton((labels or {}).get(opt, opt))
            b.setObjectName("Seg")
            b.setCheckable(True)
            b.setCursor(Qt.PointingHandCursor)
            b.setProperty("value", opt)
            self.group.addButton(b)
            self.lay.addWidget(b)
        if options:
            self.set_value(current if current in options else options[0], emit=False)

    def value(self) -> str:
        b = self.group.checkedButton()
        return b.property("value") if b else ""

    def set_value(self, v: str, emit: bool = True) -> None:
        for b in self.group.buttons():
            if b.property("value") == v:
                b.setChecked(True)
                if emit:
                    self.changed.emit(v)


class ImageDropZone(QFrame):
    """Click or drop an image. Shows a rounded preview once loaded."""
    imageChanged = Signal(str)

    def __init__(self):
        super().__init__()
        self.setObjectName("Inset")
        self.setAcceptDrops(True)
        self.setCursor(Qt.PointingHandCursor)
        self.setMinimumSize(170, 120)
        self.path = ""
        lay = QVBoxLayout(self)
        lay.setContentsMargins(10, 10, 10, 10)
        self.preview = QLabel()
        self.preview.setAlignment(Qt.AlignCenter)
        self.hint = QLabel(tr("Drop a reference image\nor click to browse"))
        self.hint.setAlignment(Qt.AlignCenter)
        self.hint.setObjectName("Muted")
        self.ic = QLabel()
        self.ic.setAlignment(Qt.AlignCenter)
        self.ic.setPixmap(icon("image", C["muted"], 28).pixmap(28, 28))
        lay.addStretch()
        lay.addWidget(self.ic)
        lay.addWidget(self.hint)
        lay.addWidget(self.preview)
        lay.addStretch()
        self.preview.hide()
        self.clear_btn = button("", "x", "Ghost", tr("Remove image"))
        self.clear_btn.setParent(self)
        self.clear_btn.setFixedSize(26, 26)
        self.clear_btn.hide()
        self.clear_btn.clicked.connect(self.clear)

    def resizeEvent(self, e):
        self.clear_btn.move(6 if is_rtl() else self.width() - 32, 6)
        if self.path:
            self._render()
        super().resizeEvent(e)

    def mousePressEvent(self, e):
        if e.button() == Qt.LeftButton:
            p, _ = QFileDialog.getOpenFileName(self, tr("Choose reference image"), str(Path.home()), IMAGE_FILTER)
            if p:
                self.set_image(p)

    def dragEnterEvent(self, e):
        if e.mimeData().hasUrls():
            e.acceptProposedAction()

    def dropEvent(self, e):
        for u in e.mimeData().urls():
            p = u.toLocalFile()
            if p.lower().endswith((".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff")):
                self.set_image(p)
                break

    def set_image(self, path: str) -> None:
        self.path = path
        self.ic.hide()
        self.hint.hide()
        self.preview.show()
        self.clear_btn.show()
        self.clear_btn.raise_()
        self._render()
        self.imageChanged.emit(path)

    def _render(self):
        pm = QPixmap(self.path)
        if pm.isNull():
            return
        w, h = max(60, self.width() - 20), max(60, self.height() - 20)
        pm = pm.scaled(w, h, Qt.KeepAspectRatio, Qt.SmoothTransformation)
        out = QPixmap(pm.size())
        out.fill(Qt.transparent)
        p = QPainter(out)
        p.setRenderHint(QPainter.Antialiasing)
        path = QPainterPath()
        path.addRoundedRect(0, 0, pm.width(), pm.height(), 10, 10)
        p.setClipPath(path)
        p.drawPixmap(0, 0, pm)
        p.end()
        self.preview.setPixmap(out)

    def clear(self):
        self.path = ""
        self.preview.clear()
        self.preview.hide()
        self.ic.show()
        self.hint.show()
        self.clear_btn.hide()
        self.imageChanged.emit("")


class VideoPlayer(QFrame):
    """Looping preview player with play/pause, scrubber and time display."""

    def __init__(self, placeholder: str = ""):
        placeholder = placeholder or tr("Your video will appear here")
        super().__init__()
        self.setObjectName("PreviewFrame")
        self.player = QMediaPlayer(self)
        self.video = QVideoWidget()
        self.video.setAspectRatioMode(Qt.KeepAspectRatio)
        self.video.setStyleSheet("background: #05060A;")
        self.player.setVideoOutput(self.video)
        self.player.setLoops(QMediaPlayer.Infinite)

        self.empty = QWidget()
        el = QVBoxLayout(self.empty)
        el.setAlignment(Qt.AlignCenter)
        ic = QLabel()
        ic.setPixmap(icon("film", C["border2"], 44).pixmap(44, 44))
        ic.setAlignment(Qt.AlignCenter)
        self.empty_text = label(placeholder, "Muted")
        self.empty_text.setAlignment(Qt.AlignCenter)
        el.addWidget(ic)
        el.addWidget(self.empty_text)

        self.stack = QStackedLayout()
        self.stack.addWidget(self.empty)
        self.stack.addWidget(self.video)
        holder = QWidget()
        holder.setLayout(self.stack)

        self.play_btn = button("", "play", "Ghost", tr("Play / pause (Space)"))
        self.play_btn.setFixedSize(32, 32)
        self.play_btn.clicked.connect(self.toggle)
        self.slider = QSlider(Qt.Horizontal)
        self.slider.setRange(0, 0)
        self.slider.sliderMoved.connect(self.player.setPosition)
        self.time = label(tr("0:00 / 0:00"), "Small")
        self.loop_btn = button("", "loop", "Ghost", tr("Loop"))
        self.loop_btn.setCheckable(True)
        self.loop_btn.setChecked(True)
        self.loop_btn.setFixedSize(32, 32)
        self.loop_btn.toggled.connect(lambda on: self.player.setLoops(QMediaPlayer.Infinite if on else 1))
        bar = QHBoxLayout()
        bar.setContentsMargins(10, 4, 10, 8)
        bar.addWidget(self.play_btn)
        bar.addWidget(self.slider, 1)
        bar.addWidget(self.time)
        bar.addWidget(self.loop_btn)
        self.controls = QWidget()
        self.controls.setLayout(bar)
        self.controls.setLayoutDirection(Qt.LeftToRight)

        lay = QVBoxLayout(self)
        lay.setContentsMargins(1, 1, 1, 1)
        lay.setSpacing(0)
        lay.addWidget(holder, 1)
        lay.addWidget(self.controls)
        self.controls.setEnabled(False)

        self.player.positionChanged.connect(self._pos)
        self.player.durationChanged.connect(lambda d: self.slider.setRange(0, d))
        self.player.playbackStateChanged.connect(self._state)
        self.source = ""

    def load(self, path: str, autoplay: bool = True) -> None:
        self.source = path
        self.player.setSource(QUrl.fromLocalFile(path))
        self.stack.setCurrentIndex(1)
        self.controls.setEnabled(True)
        if autoplay:
            QTimer.singleShot(50, self.player.play)

    def clear(self, text: str | None = None) -> None:
        self.player.stop()
        self.player.setSource(QUrl())
        self.source = ""
        self.stack.setCurrentIndex(0)
        self.controls.setEnabled(False)
        if text:
            self.empty_text.setText(text)

    def toggle(self):
        if self.player.playbackState() == QMediaPlayer.PlayingState:
            self.player.pause()
        else:
            self.player.play()

    def _state(self, st):
        self.play_btn.setIcon(icon("pause" if st == QMediaPlayer.PlayingState else "play", C["text2"]))

    def _pos(self, ms: int):
        if not self.slider.isSliderDown():
            self.slider.setValue(ms)
        d = self.player.duration()
        self.time.setText(f"{ms // 60000}:{ms // 1000 % 60:02d} / {d // 60000}:{d // 1000 % 60:02d}")


class Collapsible(QWidget):
    def __init__(self, title: str, content: QWidget, expanded: bool = False):
        super().__init__()
        self.btn = QPushButton(("▾  " if expanded else _closed_arrow()) + title)
        self.btn.setObjectName("Ghost")
        self.btn.setStyleSheet(f"text-align:{'right' if is_rtl() else 'left'}; padding:6px 2px; font-weight:600;")
        self.btn.setCursor(Qt.PointingHandCursor)
        self.title = title
        self.content = content
        lay = QVBoxLayout(self)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(6)
        lay.addWidget(self.btn)
        lay.addWidget(content)
        content.setVisible(expanded)
        self.btn.clicked.connect(self.toggle)

    def toggle(self):
        on = not self.content.isVisible()
        self.content.setVisible(on)
        self.btn.setText(("▾  " if on else _closed_arrow()) + self.title)


class Toast(QLabel):
    """Small transient notification shown at the bottom of the main window."""

    def __init__(self, parent: QWidget):
        super().__init__(parent)
        self.setStyleSheet(f"background:{C['surface3']}; border:1px solid {C['border2']}; border-radius:10px;"
                           f"padding:10px 16px; color:{C['text']};")
        self.hide()
        self._timer = QTimer(self)
        self._timer.setSingleShot(True)
        self._timer.timeout.connect(self.hide)
        self._anim = QPropertyAnimation(self, b"windowOpacity")
        self._anim.setEasingCurve(QEasingCurve.OutCubic)

    def show_message(self, text: str, ms: int = 3500, kind: str = "info"):
        col = {"info": C["text"], "success": C["success"], "error": C["danger"], "warning": C["warning"]}[kind]
        self.setStyleSheet(f"background:{C['surface3']}; border:1px solid {C['border2']}; border-radius:10px;"
                           f"padding:10px 16px; color:{col}; font-weight:500;")
        self.setText(text)
        self.adjustSize()
        p = self.parentWidget()
        self.move((p.width() - self.width()) // 2 + (-110 if is_rtl() else 110), 18)
        self.show()
        self.raise_()
        self._timer.start(ms)


def _closed_arrow() -> str:
    from ..i18n import is_rtl

    return "◂  " if is_rtl() else "▸  "
