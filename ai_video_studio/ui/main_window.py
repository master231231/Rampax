"""Main window: sidebar navigation + pages."""
from __future__ import annotations

from PySide6.QtCore import QSize, Qt, QTimer
from PySide6.QtWidgets import (QButtonGroup, QHBoxLayout, QLabel, QMainWindow, QMessageBox, QPushButton,
                               QStackedWidget, QVBoxLayout, QWidget)

from ..i18n import tr
from .. import APP_NAME, __version__
from ..core.models import MODELS, installed_modes
from ..core.paths import generated_dir
from ..core.settings import Settings
from ..library.db import Library
from .create_page import CreatePage
from .jobs import JobManager
from .library_page import HistoryPage, LibraryPage
from .doc_page import DocPage
from .help_page import HelpPage
from .models_page import ModelsPage, SettingsPage
from .setup_wizard import SetupWizard
from .theme import C, icon
from .widgets import Toast, label


class MainWindow(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle(APP_NAME)
        self.resize(1480, 920)
        self.setMinimumSize(1180, 760)
        self.lib = Library()
        self.lib.mark_interrupted()
        self.lib.import_sidecars(generated_dir())
        self.jobs = JobManager(self.lib)

        root = QWidget()
        root.setObjectName("Root")
        self.setCentralWidget(root)
        h = QHBoxLayout(root)
        h.setContentsMargins(0, 0, 0, 0)
        h.setSpacing(0)

        # ---------- sidebar
        side = QWidget()
        side.setObjectName("Sidebar")
        side.setFixedWidth(220)
        sl = QVBoxLayout(side)
        sl.setContentsMargins(14, 22, 14, 16)
        sl.setSpacing(4)
        brand = QHBoxLayout()
        logo = QLabel()
        logo.setFixedSize(34, 34)
        logo.setStyleSheet(f"border-radius:10px; background: qlineargradient(x1:0,y1:0,x2:1,y2:1, "
                           f"stop:0 {C['accent']}, stop:1 {C['accent2']});")
        logo.setPixmap(icon("film", "#FFFFFF", 18).pixmap(18, 18))
        logo.setAlignment(Qt.AlignCenter)
        brand.addWidget(logo)
        bt = QVBoxLayout()
        bt.setSpacing(0)
        bt.addWidget(label(tr("AI Video Studio"), "Brand"))
        bt.addWidget(label(tr("Local · v{v}").format(v=__version__), "BrandSub"))
        brand.addLayout(bt)
        brand.addStretch()
        sl.addLayout(brand)
        sl.addSpacing(22)

        self.stack = QStackedWidget()
        self.nav = QButtonGroup(self)
        self.create = CreatePage(self.jobs)
        self.library = LibraryPage(self.lib)
        self.history = HistoryPage(self.lib)
        self.models = ModelsPage()
        self.settings = SettingsPage()
        self.help = HelpPage()
        self.doc = DocPage()
        pages = [("create", "Create", self.create), ("film", "Documentary", self.doc), ("library", "Library", self.library),
                 ("history", "History", self.history), ("models", "Models", self.models),
                 ("settings", "Settings", self.settings), ("help", "Help", self.help)]
        for i, (ic, name, page) in enumerate(pages):
            b = QPushButton("   " + tr(name))
            b.setObjectName("NavButton")
            b.setIcon(icon(ic, C["text2"], 18))
            b.setIconSize(QSize(18, 18))
            b.setCheckable(True)
            b.setCursor(Qt.PointingHandCursor)
            b.setShortcut(f"Ctrl+{i + 1}")
            self.nav.addButton(b, i)
            sl.addWidget(b)
            self.stack.addWidget(page)
        self.nav.idClicked.connect(self.go)
        sl.addStretch()

        self.engine_lbl = label(tr("Engine idle"), "Small")
        sl.addWidget(self.engine_lbl)
        sl.addSpacing(8)
        priv = label(tr("●  100% local · offline inference\nNo cloud, no accounts, no ports"), "")
        priv.setObjectName("PrivacyChip")
        sl.addWidget(priv)
        h.addWidget(side)
        h.addWidget(self.stack, 1)
        self.toast = Toast(root)

        # ---------- wiring
        for p in (self.create, self.doc, self.library, self.models, self.settings):
            p.toast.connect(self.notify)
        self.library.reuse.connect(self._reuse)
        self.history.reuse.connect(self._reuse)
        self.create.toDocumentary.connect(self._to_documentary)
        self.history.retry.connect(self._retry)
        self.history.showInLibrary.connect(self._show_in_library)
        self.models.changed.connect(self.create.refresh_models)
        self.settings.changed.connect(self.create.refresh_models)
        self.settings.rerunSetup.connect(self.run_setup)
        self.jobs.jobFinished.connect(self._job_finished)
        self.jobs.engineState.connect(self._engine_state)
        self.jobs.jobUpdated.connect(self._job_progress)

        self.go(0)
        s = Settings.load()
        if not s.setup_complete or not any(installed_modes(m) for m in MODELS):
            QTimer.singleShot(400, self.run_setup)

    def go(self, i: int):
        self.nav.button(i).setChecked(True)
        self.stack.setCurrentIndex(i)
        w = self.stack.currentWidget()
        if w is self.library:
            self.library.refresh()
        elif w is self.history:
            self.history.refresh()
        elif w is self.doc:
            self.doc.refresh()

    def notify(self, text: str, kind: str = "info"):
        self.toast.show_message(text, kind=kind)

    def run_setup(self):
        wiz = SetupWizard(self.jobs, self)
        wiz.completed.connect(self.create.refresh_models)
        wiz.completed.connect(self.models.rebuild)
        wiz.exec()

    def _to_documentary(self, text: str):
        self.doc.load_script(text)
        self.go(self.stack.indexOf(self.doc))
        self.notify(tr("Script moved to the Documentary page. Check the title and press Build."), "info")

    def _reuse(self, req: dict):
        self.create.load_request(req)
        self.go(0)
        self.notify(tr("Settings loaded into Create."), "info")

    def _retry(self, job_id: str):
        jid = self.jobs.retry(job_id)
        if jid:
            self.go(0)
            self.notify(tr("Retrying with the same settings."), "info")
        else:
            self.notify(tr("This entry has no saved settings to retry."), "warning")

    def _show_in_library(self, job_id: str):
        self.go(self.stack.indexOf(self.library))
        self.library.show_job(job_id)

    def _job_finished(self, _jid: str, _status: str):
        w = self.stack.currentWidget()
        if w is self.library:
            self.library.refresh()
        elif w is self.history:
            self.history.refresh()

    def _engine_state(self, st: str):
        self.engine_lbl.setText(tr({"idle": "Engine idle", "busy": "Engine working…"}.get(st, st)))

    def _job_progress(self, jid: str):
        j = self.jobs.jobs.get(jid)
        if j and j.status in ("running", "paused") and j.total and j.step:
            self.engine_lbl.setText(f"{tr('Paused') if j.status == 'paused' else tr('Rendering')} · {int(j.step / j.total * 100)}%")
            self.setWindowTitle(f"{int(j.step / j.total * 100)}% — {APP_NAME}")
        elif j and j.status in ("done", "failed", "cancelled"):
            self.setWindowTitle(APP_NAME)

    def closeEvent(self, e):
        running = [j for j in self.jobs.jobs.values() if j.status in ("running", "paused", "queued")]
        if running and QMessageBox.question(
                self, tr("Quit"), tr("{n} generation(s) in progress or queued. Quit and stop them?").format(n=len(running))) != QMessageBox.Yes:
            e.ignore()
            return
        if self.doc.busy() and QMessageBox.question(
                self, tr("Quit"), tr("A documentary is being built. Quit and stop it? Finished scenes are kept.")) != QMessageBox.Yes:
            e.ignore()
            return
        self.doc.shutdown()
        self.jobs.shutdown()
        e.accept()
