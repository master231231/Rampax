"""Premium dark theme: palette, typography, Qt stylesheet and a small SVG icon set."""
from __future__ import annotations

from PySide6.QtCore import QByteArray, QSize, Qt
from PySide6.QtGui import QColor, QFont, QFontDatabase, QIcon, QPainter, QPalette, QPixmap
from PySide6.QtSvg import QSvgRenderer

C = {
    "bg": "#0A0B10",
    "bg2": "#0F1117",
    "surface": "#141720",
    "surface2": "#1A1E29",
    "surface3": "#212635",
    "border": "#262B3A",
    "border2": "#323849",
    "text": "#ECEEF4",
    "text2": "#B4B9C8",
    "muted": "#7D8499",
    "accent": "#8B6CFF",
    "accent2": "#4FA3FF",
    "accent_hover": "#9D82FF",
    "success": "#38D996",
    "warning": "#FFB547",
    "danger": "#FF5D7A",
    "info": "#4FA3FF",
}

FONT_STACK_HE = ["Rubik", "Heebo", "Assistant", "Segoe UI Variable", "Segoe UI", "SF Pro Display", "Arial Hebrew",
                 "Noto Sans Hebrew", "Arial", "DejaVu Sans"]
FONT_STACK = ["Inter", "Inter Variable", "SF Pro Display", "Segoe UI Variable", "Segoe UI", "Helvetica Neue",
              "Cantarell", "Noto Sans", "DejaVu Sans"]


def pick_font() -> str:
    from ..i18n import is_rtl

    fams = set(QFontDatabase.families())
    for f in (FONT_STACK_HE if is_rtl() else FONT_STACK):
        if f in fams:
            return f
    return QFont().defaultFamily()


def stylesheet(font: str, arrow: str = "", rtl: bool = False) -> str:
    c = C
    start, end = ("right", "left") if rtl else ("left", "right")
    return f"""
* {{ font-family: "{font}"; color: {c['text']}; outline: none; }}
QWidget {{ background: transparent; font-size: 13px; }}
QMainWindow, QDialog, #Root {{ background: {c['bg']}; }}
QToolTip {{ background: {c['surface3']}; color: {c['text']}; border: 1px solid {c['border2']};
            padding: 6px 8px; border-radius: 6px; }}

/* ---------- sidebar ---------- */
#Sidebar {{ background: {c['bg2']}; border-right: 1px solid {c['border']}; }}
#Brand {{ font-size: 15px; font-weight: 700; letter-spacing: 0.2px; }}
#BrandSub {{ color: {c['muted']}; font-size: 11px; }}
QPushButton#NavButton {{ text-align: {start}; padding: 10px 14px; border-radius: 10px; border: none;
    color: {c['text2']}; font-size: 13px; font-weight: 500; background: transparent; }}
QPushButton#NavButton:hover {{ background: {c['surface']}; color: {c['text']}; }}
QPushButton#NavButton:checked {{ background: {c['surface2']}; color: {c['text']};
    border-{start}: 3px solid {c['accent']}; padding-{start}: 11px; }}
#PrivacyChip {{ background: rgba(56,217,150,0.08); border: 1px solid rgba(56,217,150,0.25);
    border-radius: 10px; padding: 8px 10px; color: {c['success']}; font-size: 11px; }}

/* ---------- typography ---------- */
#PageTitle {{ font-size: 22px; font-weight: 700; }}
#PageSub {{ color: {c['muted']}; font-size: 13px; }}
#SectionTitle {{ font-size: 11px; font-weight: 700; color: {c['muted']}; letter-spacing: 1.2px; }}
#CardTitle {{ font-size: 15px; font-weight: 600; }}
#Muted {{ color: {c['muted']}; }}
#Small {{ color: {c['muted']}; font-size: 11px; }}
#Value {{ color: {c['text']}; font-weight: 500; }}
#Mono {{ font-family: "JetBrains Mono", "Cascadia Code", "Menlo", "Consolas", monospace; font-size: 12px; color: {c['text2']}; }}

/* ---------- cards ---------- */
#Card {{ background: {c['surface']}; border: 1px solid {c['border']}; border-radius: 16px; }}
#CardFlat {{ background: {c['surface']}; border-radius: 14px; }}
#Inset {{ background: {c['bg2']}; border: 1px solid {c['border']}; border-radius: 12px; }}
#PreviewFrame {{ background: #05060A; border: 1px solid {c['border']}; border-radius: 16px; }}

/* ---------- inputs ---------- */
QLineEdit, QPlainTextEdit, QTextEdit, QSpinBox, QDoubleSpinBox, QComboBox {{
    background: {c['bg2']}; border: 1px solid {c['border']}; border-radius: 10px;
    padding: 8px 10px; selection-background-color: {c['accent']}; }}
QLineEdit:focus, QPlainTextEdit:focus, QTextEdit:focus, QSpinBox:focus, QDoubleSpinBox:focus, QComboBox:focus {{
    border: 1px solid {c['accent']}; }}
QLineEdit:disabled, QComboBox:disabled, QSpinBox:disabled {{ color: {c['muted']}; }}
QPlainTextEdit#PromptEdit {{ font-size: 15px; line-height: 150%; padding: 14px 16px; border-radius: 14px;
    background: {c['bg2']}; }}
QComboBox::drop-down {{ border: none; width: 26px; subcontrol-position: center {end}; }}
QComboBox::down-arrow {{ image: url("{arrow}"); width: 12px; height: 12px; margin-{end}: 10px; }}
QComboBox QAbstractItemView {{ background: {c['surface2']}; border: 1px solid {c['border2']};
    border-radius: 8px; padding: 4px; selection-background-color: {c['surface3']}; }}
QSpinBox::up-button, QSpinBox::down-button, QDoubleSpinBox::up-button, QDoubleSpinBox::down-button {{ width: 0; border: none; }}
QCheckBox {{ spacing: 8px; color: {c['text2']}; }}
QCheckBox::indicator {{ width: 18px; height: 18px; border-radius: 5px; border: 1px solid {c['border2']};
    background: {c['bg2']}; }}
QCheckBox::indicator:checked {{ background: {c['accent']}; border-color: {c['accent']}; }}
QRadioButton {{ spacing: 8px; }}
QRadioButton::indicator {{ width: 18px; height: 18px; border-radius: 10px; border: 1px solid {c['border2']}; background: {c['bg2']}; }}
QRadioButton::indicator:checked {{ background: qradialgradient(cx:0.5, cy:0.5, radius:0.5, fx:0.5, fy:0.5, stop:0 {c['accent']}, stop:0.45 {c['accent']}, stop:0.55 {c['bg2']}, stop:1 {c['bg2']}); border: 1px solid {c['accent']}; }}

QSlider::groove:horizontal {{ height: 4px; background: {c['surface3']}; border-radius: 2px; }}
QSlider::sub-page:horizontal {{ background: qlineargradient(x1:0,y1:0,x2:1,y2:0, stop:0 {c['accent']}, stop:1 {c['accent2']}); border-radius: 2px; }}
QSlider::handle:horizontal {{ width: 14px; height: 14px; margin: -5px 0; border-radius: 7px; background: white; }}

/* ---------- buttons ---------- */
QPushButton {{ background: {c['surface2']}; border: 1px solid {c['border']}; border-radius: 10px;
    padding: 8px 14px; font-weight: 500; color: {c['text']}; }}
QPushButton:hover {{ background: {c['surface3']}; border-color: {c['border2']}; }}
QPushButton:pressed {{ background: {c['border']}; }}
QPushButton:disabled {{ color: {c['muted']}; background: {c['surface']}; border-color: {c['border']}; }}
QPushButton#Primary {{ border: none; color: white; font-weight: 600; font-size: 14px; padding: 12px 22px;
    border-radius: 12px; background: qlineargradient(x1:0,y1:0,x2:1,y2:1, stop:0 {c['accent']}, stop:1 {c['accent2']}); }}
QPushButton#Primary:hover {{ background: qlineargradient(x1:0,y1:0,x2:1,y2:1, stop:0 {c['accent_hover']}, stop:1 #6BB4FF); }}
QPushButton#Primary:disabled {{ background: {c['surface3']}; color: {c['muted']}; }}
QPushButton#Ghost {{ background: transparent; border: 1px solid transparent; color: {c['text2']}; }}
QPushButton#Ghost:hover {{ background: {c['surface2']}; color: {c['text']}; }}
QPushButton#Danger {{ color: {c['danger']}; }}
QPushButton#Danger:hover {{ background: rgba(255,93,122,0.12); border-color: rgba(255,93,122,0.4); }}
QPushButton#Seg {{ border-radius: 8px; padding: 7px 12px; background: transparent; border: 1px solid transparent; color: {c['text2']}; }}
QPushButton#Seg:checked {{ background: {c['surface3']}; border: 1px solid {c['border2']}; color: {c['text']}; }}
QPushButton#Seg:hover:!checked {{ color: {c['text']}; }}
#SegGroup {{ background: {c['bg2']}; border: 1px solid {c['border']}; border-radius: 10px; }}
QPushButton#Chip {{ border-radius: 14px; padding: 5px 12px; font-size: 12px; background: {c['surface2']}; color: {c['text2']}; }}
QPushButton#Chip:hover {{ color: {c['text']}; }}

/* ---------- progress ---------- */
QProgressBar {{ background: {c['surface3']}; border: none; border-radius: 4px; height: 8px; text-align: center; color: transparent; }}
QProgressBar::chunk {{ border-radius: 4px; background: qlineargradient(x1:0,y1:0,x2:1,y2:0, stop:0 {c['accent']}, stop:1 {c['accent2']}); }}

/* ---------- lists / tables ---------- */
QListWidget, QTableWidget, QTreeWidget {{ background: transparent; border: none; }}
QListWidget::item {{ border-radius: 12px; }}
QHeaderView::section {{ background: {c['bg2']}; color: {c['muted']}; border: none; border-bottom: 1px solid {c['border']};
    padding: 8px; font-size: 11px; font-weight: 700; letter-spacing: 0.8px; }}
QTableWidget {{ gridline-color: transparent; selection-background-color: {c['surface2']}; alternate-background-color: {c['bg2']}; }}
QTableWidget::item {{ padding: 6px; border-bottom: 1px solid {c['border']}; }}
QTableWidget::item:selected {{ background: {c['surface3']}; color: {c['text']}; }}

/* ---------- scrollbars ---------- */
QScrollArea {{ border: none; background: transparent; }}
QScrollBar:vertical {{ background: transparent; width: 10px; margin: 2px; }}
QScrollBar::handle:vertical {{ background: {c['surface3']}; border-radius: 4px; min-height: 30px; }}
QScrollBar::handle:vertical:hover {{ background: {c['border2']}; }}
QScrollBar:horizontal {{ background: transparent; height: 10px; margin: 2px; }}
QScrollBar::handle:horizontal {{ background: {c['surface3']}; border-radius: 4px; min-width: 30px; }}
QScrollBar::add-line, QScrollBar::sub-line, QScrollBar::add-page, QScrollBar::sub-page {{ background: none; border: none; width: 0; height: 0; }}

QMenu {{ background: {c['surface2']}; border: 1px solid {c['border2']}; border-radius: 10px; padding: 6px; }}
QMenu::item {{ padding: 7px 18px; border-radius: 6px; }}
QMenu::item:selected {{ background: {c['surface3']}; }}
QMessageBox {{ background: {c['surface']}; }}
QSplitter::handle {{ background: transparent; }}
"""


def _arrow_file() -> str:
    """Write the combo-box chevron as an SVG file (Qt stylesheets need a file URL)."""
    import tempfile
    from pathlib import Path

    p = Path(tempfile.gettempdir()) / "aivs_chevron.svg"
    p.write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" '
                 f'stroke="{C["muted"]}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">'
                 '<path d="M6 9l6 6 6-6"/></svg>', encoding="utf-8")
    return p.as_posix()


def apply(app) -> str:
    font = pick_font()
    f = QFont(font, 10)
    f.setHintingPreference(QFont.PreferNoHinting)
    f.setStyleStrategy(QFont.PreferAntialias)
    app.setFont(f)
    pal = QPalette()
    pal.setColor(QPalette.Window, QColor(C["bg"]))
    pal.setColor(QPalette.Base, QColor(C["bg2"]))
    pal.setColor(QPalette.Text, QColor(C["text"]))
    pal.setColor(QPalette.WindowText, QColor(C["text"]))
    pal.setColor(QPalette.Button, QColor(C["surface2"]))
    pal.setColor(QPalette.ButtonText, QColor(C["text"]))
    pal.setColor(QPalette.Highlight, QColor(C["accent"]))
    pal.setColor(QPalette.HighlightedText, QColor("white"))
    pal.setColor(QPalette.PlaceholderText, QColor(C["muted"]))
    pal.setColor(QPalette.ToolTipBase, QColor(C["surface3"]))
    pal.setColor(QPalette.ToolTipText, QColor(C["text"]))
    app.setPalette(pal)
    from ..i18n import is_rtl

    app.setLayoutDirection(Qt.RightToLeft if is_rtl() else Qt.LeftToRight)
    if is_rtl():
        # Translate Qt's own buttons (Yes/No/Cancel/OK) and dialogs.
        from PySide6.QtCore import QLibraryInfo, QTranslator

        app._qt_translators = []
        for name in ("qtbase_he", "qt_he"):
            t = QTranslator(app)
            if t.load(name, QLibraryInfo.path(QLibraryInfo.TranslationsPath)):
                app.installTranslator(t)
                app._qt_translators.append(t)
    app.setStyleSheet(stylesheet(font, _arrow_file(), is_rtl()))
    return font


# ------------------------------------------------------------------------- icons (Lucide-style, MIT)
_ICONS = {
    "help": '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>',
    "create": '<path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/>',
    "library": '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    "history": '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
    "models": '<path d="M12 2l9 5v10l-9 5-9-5V7z"/><path d="M12 22V12"/><path d="M21 7l-9 5-9-5"/>',
    "settings": '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    "play": '<polygon points="7 4 20 12 7 20 7 4" fill="currentColor"/>',
    "pause": '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor"/>',
    "stop": '<rect x="5" y="5" width="14" height="14" rx="2"/>',
    "retry": '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
    "folder": '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    "export": '<path d="M12 3v12"/><path d="M7 8l5-5 5 5"/><path d="M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>',
    "trash": '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/>',
    "image": '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="M21 15l-5-5L5 21"/>',
    "wand": '<path d="M15 4V2"/><path d="M15 16v-2"/><path d="M8 9h2"/><path d="M20 9h2"/><path d="M17.8 11.8L19 13"/><path d="M15 9h0"/><path d="M17.8 6.2L19 5"/><path d="M3 21l9-9"/><path d="M12.2 6.2L11 5"/>',
    "dice": '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
    "download": '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M5 21h14"/>',
    "check": '<path d="M20 6L9 17l-5-5"/>',
    "shield": '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>',
    "cpu": '<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
    "loop": '<path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
    "x": '<path d="M18 6L6 18M6 6l12 12"/>',
    "reuse": '<path d="M4 4h16v12H5.2L4 17.2z"/><path d="M8 9h8M8 12h5"/>',
    "film": '<rect x="2" y="3" width="20" height="18" rx="2"/><path d="M7 3v18M17 3v18M2 8h5M2 13h5M2 18h5M17 8h5M17 13h5M17 18h5"/>',
}


def icon(name: str, color: str = C["text2"], size: int = 18) -> QIcon:
    body = _ICONS.get(name, "")
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{color}" '
           f'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" color="{color}">{body}</svg>')
    r = QSvgRenderer(QByteArray(svg.encode()))
    ic = QIcon()
    for scale in (1, 2):
        pm = QPixmap(QSize(size * scale, size * scale))
        pm.fill(Qt.transparent)
        p = QPainter(pm)
        r.render(p)
        p.end()
        pm.setDevicePixelRatio(scale)
        ic.addPixmap(pm)
    return ic
