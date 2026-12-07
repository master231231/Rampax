"""Library (video gallery with preview, metadata, export/delete/open) and History (all generations)."""
from __future__ import annotations

import json
import shutil
from datetime import datetime
from pathlib import Path

from PySide6.QtCore import QObject, QRect, QSize, Qt, QThread, Signal
from PySide6.QtGui import QColor, QFont, QIcon, QPainter, QPainterPath, QPixmap
from PySide6.QtWidgets import (QAbstractItemView, QComboBox, QDialog, QDialogButtonBox, QFileDialog, QFormLayout,
                               QGridLayout, QHBoxLayout, QHeaderView, QLabel, QLineEdit, QListView, QListWidget,
                               QListWidgetItem, QMessageBox, QPlainTextEdit, QProgressDialog, QPushButton,
                               QStyledItemDelegate, QStyle, QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget)

from ..i18n import is_rtl, tr
from ..core import media
from ..core.paths import generated_dir, open_in_file_manager
from ..library.db import Library
from .theme import C
from .widgets import VideoPlayer, badge, button, card, fmt_duration, label, section

THUMB_W, THUMB_H = 260, 146


def _start():
    return Qt.AlignRight if is_rtl() else Qt.AlignLeft


def _when(iso: str | None) -> str:
    if not iso:
        return "—"
    try:
        d = datetime.fromisoformat(iso)
        from ..i18n import is_rtl

        return d.strftime("%d/%m/%Y  %H:%M") if is_rtl() else d.strftime("%b %d, %Y  %H:%M")
    except ValueError:
        return iso


class CardDelegate(QStyledItemDelegate):
    """Draws a gallery card: rounded thumbnail, prompt, meta line."""

    def sizeHint(self, option, index):
        return QSize(THUMB_W + 16, THUMB_H + 70)

    def paint(self, p: QPainter, option, index):
        row = index.data(Qt.UserRole)
        pm: QPixmap = index.data(Qt.DecorationRole + 100)
        r = option.rect.adjusted(6, 6, -6, -6)
        p.save()
        p.setRenderHint(QPainter.Antialiasing)
        sel = option.state & QStyle.State_Selected
        hover = option.state & QStyle.State_MouseOver
        bg = QColor(C["surface2"] if (sel or hover) else C["surface"])
        path = QPainterPath()
        path.addRoundedRect(r, 14, 14)
        p.fillPath(path, bg)
        if sel:
            p.setPen(QColor(C["accent"]))
            p.drawPath(path)
        tr = QRect(r.x() + 6, r.y() + 6, r.width() - 12, THUMB_H - 6)
        clip = QPainterPath()
        clip.addRoundedRect(tr, 10, 10)
        p.setClipPath(clip)
        p.fillRect(tr, QColor("#05060A"))
        if pm and not pm.isNull():
            s = pm.scaled(tr.size(), Qt.KeepAspectRatioByExpanding, Qt.SmoothTransformation)
            p.drawPixmap(tr, s, QRect((s.width() - tr.width()) // 2, (s.height() - tr.height()) // 2, tr.width(), tr.height()))
        p.setClipping(False)
        # duration pill
        dur = f"{row.get('duration') or 0:.1f}s"
        f = QFont(p.font())
        f.setPointSizeF(8.5)
        f.setBold(True)
        p.setFont(f)
        pw = p.fontMetrics().horizontalAdvance(dur) + 14
        pill = QRect(tr.right() - pw - 6, tr.bottom() - 24, pw, 18)
        pp = QPainterPath()
        pp.addRoundedRect(pill, 9, 9)
        p.fillPath(pp, QColor(0, 0, 0, 170))
        p.setPen(QColor("white"))
        p.drawText(pill, Qt.AlignCenter, dur)
        if row.get("mode") == "i2v":
            ip = QRect(tr.x() + 6, tr.bottom() - 24, 34, 18)
            ipp = QPainterPath()
            ipp.addRoundedRect(ip, 9, 9)
            p.fillPath(ipp, QColor(139, 108, 255, 210))
            p.drawText(ip, Qt.AlignCenter, "I2V")
        # text
        f.setPointSizeF(9.5)
        f.setBold(False)
        f.setWeight(QFont.Medium)
        p.setFont(f)
        p.setPen(QColor(C["text"]))
        text = (row.get("user_prompt") or row.get("prompt") or "").replace("\n", " ")
        tr2 = QRect(r.x() + 10, tr.bottom() + 8, r.width() - 20, 18)
        p.drawText(tr2, _start() | Qt.AlignVCenter, p.fontMetrics().elidedText(text, Qt.ElideRight, tr2.width()))
        f.setPointSizeF(8.5)
        f.setWeight(QFont.Normal)
        p.setFont(f)
        p.setPen(QColor(C["muted"]))
        meta = f"{row.get('model_name') or row.get('model_id')} · {row.get('width')}×{row.get('height')} · {_when(row.get('created'))[:5] if is_rtl() else _when(row.get('created'))[:6]}"
        tr3 = QRect(r.x() + 10, tr2.bottom() + 4, r.width() - 20, 16)
        p.drawText(tr3, _start() | Qt.AlignVCenter, p.fontMetrics().elidedText(meta, Qt.ElideRight, tr3.width()))
        p.restore()


class ExportWorker(QObject):
    done = Signal(bool, str)

    def __init__(self, src: str, dst: str, fps: float | None, upscale: int | None):
        super().__init__()
        self.args = (src, dst, fps, upscale)

    def run(self):
        src, dst, fps, up = self.args
        try:
            if not fps and not up:
                shutil.copy2(src, dst)
            else:
                media.transcode(Path(src), Path(dst), target_fps=fps, upscale_height=up)
            self.done.emit(True, dst)
        except Exception as e:  # noqa: BLE001
            self.done.emit(False, str(e))


class ExportDialog(QDialog):
    def __init__(self, parent, row: dict):
        super().__init__(parent)
        self.setWindowTitle(tr("Export MP4"))
        self.setMinimumWidth(460)
        self.row = row
        lay = QVBoxLayout(self)
        lay.setContentsMargins(22, 20, 22, 20)
        lay.setSpacing(14)
        lay.addWidget(label(tr("Export MP4"), "CardTitle"))
        lay.addWidget(label(tr("Source: {w}×{h}, {f} fps, {d} s, H.264").format(w=row['width'], h=row['height'], f=row.get('fps'), d=row.get('duration')), "Muted"))
        form = QFormLayout()
        form.setSpacing(10)
        self.fps = QComboBox()
        self.fps.addItem(tr("Keep ({f} fps)").format(f=row.get('fps')), 0)
        for f in (24, 30, 60):
            if f > (row.get("fps") or 0):
                self.fps.addItem(tr("{f} fps (motion-interpolated)").format(f=f), f)
        self.res = QComboBox()
        self.res.addItem(tr("Keep ({h}p)").format(h=row['height']), 0)
        for h in (720, 1080, 1440, 2160):
            if h > (row.get("height") or 0):
                self.res.addItem(tr("Upscale to {h}p (Lanczos)").format(h=h), h)
        form.addRow(tr("Frame rate"), self.fps)
        form.addRow(tr("Resolution"), self.res)
        lay.addLayout(form)
        bb = QDialogButtonBox(QDialogButtonBox.Ok | QDialogButtonBox.Cancel)
        bb.button(QDialogButtonBox.Ok).setText(tr("Choose location…"))
        bb.button(QDialogButtonBox.Ok).setObjectName("Primary")
        bb.accepted.connect(self.accept)
        bb.rejected.connect(self.reject)
        lay.addWidget(bb)


class LibraryPage(QWidget):
    reuse = Signal(dict)
    toast = Signal(str, str)

    def __init__(self, lib: Library):
        super().__init__()
        self.lib = lib
        self.rows: list[dict] = []
        self.current: dict | None = None
        self._threads = []
        root = QHBoxLayout(self)
        root.setContentsMargins(28, 22, 22, 22)
        root.setSpacing(20)

        left = QVBoxLayout()
        left.setSpacing(14)
        head = QHBoxLayout()
        tl = QVBoxLayout()
        tl.setSpacing(2)
        tl.addWidget(label(tr("Library"), "PageTitle"))
        self.sub = label("", "PageSub")
        tl.addWidget(self.sub)
        head.addLayout(tl)
        head.addStretch()
        self.search = QLineEdit()
        self.search.setPlaceholderText(tr("Search prompts, models…"))
        self.search.setFixedWidth(260)
        self.search.textChanged.connect(self.refresh)
        head.addWidget(self.search)
        of = button(tr("Open folder"), "folder", "", tr("Open the Generated folder"))
        of.clicked.connect(lambda: open_in_file_manager(generated_dir()))
        head.addWidget(of)
        left.addLayout(head)

        self.grid = QListWidget()
        self.grid.setViewMode(QListView.IconMode)
        self.grid.setResizeMode(QListView.Adjust)
        self.grid.setMovement(QListView.Static)
        self.grid.setSpacing(4)
        self.grid.setUniformItemSizes(True)
        self.grid.setMouseTracking(True)
        self.grid.setItemDelegate(CardDelegate(self.grid))
        self.grid.setSelectionMode(QAbstractItemView.SingleSelection)
        self.grid.currentItemChanged.connect(self._select)
        self.grid.setVerticalScrollMode(QAbstractItemView.ScrollPerPixel)
        left.addWidget(self.grid, 1)
        self.empty = label(tr("No videos yet. Generated videos appear here automatically."), "Muted")
        self.empty.setAlignment(Qt.AlignCenter)
        left.addWidget(self.empty)
        root.addLayout(left, 1)

        # detail panel
        self.detail = card()
        self.detail.setFixedWidth(400)
        dl = QVBoxLayout(self.detail)
        dl.setContentsMargins(16, 16, 16, 16)
        dl.setSpacing(12)
        self.player = VideoPlayer(tr("Select a video"))
        self.player.setMinimumHeight(230)
        dl.addWidget(self.player)
        dl.addWidget(section(tr("Prompt")))
        self.prompt = QPlainTextEdit()
        self.prompt.setReadOnly(True)
        self.prompt.setMaximumHeight(110)
        dl.addWidget(self.prompt)
        self.meta = QGridLayout()
        self.meta.setHorizontalSpacing(12)
        self.meta.setVerticalSpacing(6)
        dl.addLayout(self.meta)
        dl.addStretch()
        br = QGridLayout()
        br.setSpacing(8)
        self.export_btn = button(tr("Export MP4"), "export", "Primary")
        self.reuse_btn = button(tr("Reuse settings"), "reuse")
        self.folder_btn = button(tr("Show in folder"), "folder")
        self.delete_btn = button(tr("Delete"), "trash", "Danger")
        br.addWidget(self.export_btn, 0, 0, 1, 2)
        br.addWidget(self.reuse_btn, 1, 0)
        br.addWidget(self.folder_btn, 1, 1)
        br.addWidget(self.delete_btn, 2, 0, 1, 2)
        dl.addLayout(br)
        self.export_btn.clicked.connect(self.export)
        self.reuse_btn.clicked.connect(self._reuse)
        self.folder_btn.clicked.connect(lambda: self.current and open_in_file_manager(Path(self.current["video_path"])))
        self.delete_btn.clicked.connect(self.delete)
        root.addWidget(self.detail)
        self._enable(False)

    def _enable(self, on: bool):
        for b in (self.export_btn, self.reuse_btn, self.folder_btn, self.delete_btn):
            b.setEnabled(on)

    def refresh(self, *_):
        self.rows = self.lib.videos(self.search.text().strip())
        keep = self.current["id"] if self.current else None
        self.grid.clear()
        for row in self.rows:
            it = QListWidgetItem()
            it.setData(Qt.UserRole, row)
            tp = row.get("thumbnail_path")
            it.setData(Qt.DecorationRole + 100, QPixmap(tp) if tp and Path(tp).exists() else QPixmap())
            it.setSizeHint(QSize(THUMB_W + 16, THUMB_H + 70))
            self.grid.addItem(it)
            if row["id"] == keep:
                self.grid.setCurrentItem(it)
        n = len(self.rows)
        total = sum((r.get("duration") or 0) for r in self.rows)
        self.sub.setText(tr("{n} videos · {t:.0f} s of footage · stored in {d}").format(n=n, t=total, d=generated_dir()))
        self.empty.setVisible(n == 0)
        self.grid.setVisible(n > 0)
        if n and not self.grid.currentItem():
            self.grid.setCurrentRow(0)
        if not n:
            self.current = None
            self.player.clear("Select a video")
            self._enable(False)

    def show_job(self, job_id: str):
        for i in range(self.grid.count()):
            if self.grid.item(i).data(Qt.UserRole)["id"] == job_id:
                self.grid.setCurrentRow(i)
                return

    def _select(self, it, _prev=None):
        if not it:
            return
        row = it.data(Qt.UserRole)
        self.current = row
        self.player.load(row["video_path"])
        self.prompt.setPlainText(row.get("prompt") or "")
        while self.meta.count():
            w = self.meta.takeAt(0).widget()
            if w:
                w.deleteLater()
        items = [
            ("Created", _when(row.get("created"))),
            ("Model", row.get("model_name") or row.get("model_id")),
            ("Mode", tr("Image → Video") if row.get("mode") == "i2v" else tr("Text → Video")),
            ("Resolution", f"{row.get('width')}×{row.get('height')}  ({row.get('aspect')})"),
            ("Duration", tr("{d} s · {n} frames @ {f} fps").format(d=row.get('duration'), n=row.get('num_frames'), f=row.get('fps'))),
            ("Seed · Steps", tr("{s} · {st}  (guidance {g})").format(s=row.get('seed'), st=row.get('steps'), g=row.get('guidance'))),
            ("Render time", fmt_duration(row.get("seconds_taken"))),
            ("File", Path(row["video_path"]).name),
        ]
        if row.get("user_prompt") and row.get("user_prompt") != row.get("prompt"):
            items.insert(0, ("Your text", row["user_prompt"]))
        for i, (k, v) in enumerate(items):
            self.meta.addWidget(label(tr(k), "Small"), i, 0)
            vl = label(str(v), "Value")
            vl.setTextInteractionFlags(Qt.TextSelectableByMouse)
            vl.setWordWrap(True)
            self.meta.addWidget(vl, i, 1)
        self._enable(True)

    def _reuse(self):
        if self.current:
            req = json.loads(self.current.get("request_json") or "{}")
            self.reuse.emit(req or self.current)

    def export(self):
        if not self.current:
            return
        row = self.current
        dlg = ExportDialog(self, row)
        if dlg.exec() != QDialog.Accepted:
            return
        fps, up = dlg.fps.currentData() or None, dlg.res.currentData() or None
        name = Path(row["video_path"]).stem + (f"_{up}p" if up else "") + (f"_{fps}fps" if fps else "") + ".mp4"
        dst, _ = QFileDialog.getSaveFileName(self, tr("Export MP4"), str(Path.home() / "Videos" / name), tr("MP4 video (*.mp4)"))
        if not dst:
            return
        if not dst.lower().endswith(".mp4"):
            dst += ".mp4"
        Path(dst).parent.mkdir(parents=True, exist_ok=True)
        prog = QProgressDialog(tr("Exporting…"), None, 0, 0, self)
        prog.setWindowModality(Qt.WindowModal)
        prog.setMinimumDuration(300)
        th = QThread(self)
        w = ExportWorker(row["video_path"], dst, fps, up)
        w.moveToThread(th)
        th.started.connect(w.run)

        def finished(ok, msg):
            prog.close()
            th.quit()
            self.toast.emit(tr("Exported to {p}").format(p=msg) if ok else tr("Export failed: {e}").format(e=msg[:120]), "success" if ok else "error")

        w.done.connect(finished)
        self._threads.append((th, w))
        th.start()

    def delete(self):
        if not self.current:
            return
        if QMessageBox.question(self, tr("Delete video"),
                                tr("Delete this video and its thumbnail from disk? This cannot be undone.")) != QMessageBox.Yes:
            return
        self.player.clear("Select a video")
        self.lib.delete(self.current["id"])
        self.current = None
        self.refresh()
        self.toast.emit(tr("Video deleted."), "info")


class HistoryPage(QWidget):
    reuse = Signal(dict)
    retry = Signal(str)
    showInLibrary = Signal(str)

    COLS = ["When", "Status", "Model", "Mode", "Prompt", "Output", "Seed", "Time"]

    def __init__(self, lib: Library):
        super().__init__()
        self.lib = lib
        root = QVBoxLayout(self)
        root.setContentsMargins(28, 22, 28, 22)
        root.setSpacing(14)
        head = QHBoxLayout()
        tl = QVBoxLayout()
        tl.setSpacing(2)
        tl.addWidget(label(tr("History"), "PageTitle"))
        tl.addWidget(label(tr("Every prompt and generation, including failed and cancelled runs."), "PageSub"))
        head.addLayout(tl)
        head.addStretch()
        self.retry_btn = button(tr("Retry"), "retry")
        self.reuse_btn = button(tr("Reuse prompt"), "reuse")
        self.lib_btn = button(tr("Show in library"), "library")
        self.del_btn = button(tr("Remove entry"), "trash", "Danger")
        for b in (self.retry_btn, self.reuse_btn, self.lib_btn, self.del_btn):
            head.addWidget(b)
        root.addLayout(head)
        c = card()
        cl = QVBoxLayout(c)
        cl.setContentsMargins(6, 6, 6, 6)
        self.table = QTableWidget(0, len(self.COLS))
        self.table.setHorizontalHeaderLabels([tr(x).upper() for x in self.COLS])
        self.table.verticalHeader().setVisible(False)
        self.table.setSelectionBehavior(QAbstractItemView.SelectRows)
        self.table.setSelectionMode(QAbstractItemView.SingleSelection)
        self.table.setEditTriggers(QAbstractItemView.NoEditTriggers)
        self.table.setShowGrid(False)
        self.table.setWordWrap(False)
        hh = self.table.horizontalHeader()
        hh.setSectionResizeMode(QHeaderView.ResizeToContents)
        hh.setSectionResizeMode(4, QHeaderView.Stretch)
        self.table.verticalHeader().setDefaultSectionSize(40)
        self.table.itemSelectionChanged.connect(self._sel)
        self.table.doubleClicked.connect(lambda _i: self._reuse())
        cl.addWidget(self.table)
        root.addWidget(c, 1)
        self.err = QPlainTextEdit()
        self.err.setReadOnly(True)
        self.err.setMaximumHeight(90)
        self.err.setObjectName("Mono")
        self.err.hide()
        root.addWidget(self.err)
        self.retry_btn.clicked.connect(lambda: self._row() and self.retry.emit(self._row()["id"]))
        self.reuse_btn.clicked.connect(self._reuse)
        self.lib_btn.clicked.connect(lambda: self._row() and self.showInLibrary.emit(self._row()["id"]))
        self.del_btn.clicked.connect(self._delete)
        self.rows: list[dict] = []
        self._sel()

    def refresh(self):
        self.rows = self.lib.history()
        self.table.setRowCount(len(self.rows))
        colors = {"done": C["success"], "failed": C["danger"], "cancelled": C["warning"], "running": C["info"], "queued": C["muted"]}
        for i, r in enumerate(self.rows):
            out = f"{r['width']}×{r['height']} · {r.get('duration') or '—'}s" if r.get("width") else (r.get("resolution") or "—")
            vals = [_when(r["created"]), tr(r["status"].capitalize()), r.get("model_name") or r["model_id"],
                    tr("I2V") if r["mode"] == "i2v" else tr("T2V"), (r.get("user_prompt") or r.get("prompt") or "").replace("\n", " "),
                    out, str(r.get("seed") if r.get("seed") is not None else "—"), fmt_duration(r.get("seconds_taken"))]
            for j, v in enumerate(vals):
                it = QTableWidgetItem(v)
                if j == 1:
                    it.setForeground(QColor(colors.get(r["status"], C["text"])))
                if j == 4:
                    it.setToolTip(r.get("prompt") or "")
                self.table.setItem(i, j, it)
        self._sel()

    def _row(self) -> dict | None:
        i = self.table.currentRow()
        return self.rows[i] if 0 <= i < len(self.rows) and self.table.selectedItems() else None

    def _sel(self):
        r = self._row()
        self.retry_btn.setEnabled(bool(r and r.get("request_json")))
        self.reuse_btn.setEnabled(bool(r))
        self.lib_btn.setEnabled(bool(r and r["status"] == "done"))
        self.del_btn.setEnabled(bool(r and r["status"] not in ("running", "queued")))
        if r and r.get("error"):
            self.err.setPlainText(r["error"])
            self.err.show()
        else:
            self.err.hide()

    def _reuse(self):
        r = self._row()
        if r:
            self.reuse.emit(json.loads(r.get("request_json") or "{}") or r)

    def _delete(self):
        r = self._row()
        if not r:
            return
        files = r["status"] == "done"
        msg = tr("Remove this entry and delete its video file?") if files else tr("Remove this entry from history?")
        if QMessageBox.question(self, tr("Remove"), msg) == QMessageBox.Yes:
            self.lib.delete(r["id"], delete_files=files)
            self.refresh()
