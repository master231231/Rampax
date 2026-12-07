"""Launch the desktop app:  python -m ai_video_studio   (or: python -m ai_video_studio cli …)"""
from __future__ import annotations

import os
import sys


def main() -> int:
    if len(sys.argv) > 1 and sys.argv[1] == "cli":
        from .cli import main as cli_main

        return cli_main(sys.argv[2:])
    if "--check" in sys.argv:
        from .cli import main as cli_main

        return cli_main(["recommend"])

    os.environ.setdefault("QT_ENABLE_HIGHDPI_SCALING", "1")
    os.environ.setdefault("QT_LOGGING_RULES", "qt.multimedia.*=false")
    from PySide6.QtCore import Qt
    from PySide6.QtGui import QGuiApplication, QIcon
    from PySide6.QtWidgets import QApplication

    from . import APP_NAME
    from .ui import theme

    QGuiApplication.setHighDpiScaleFactorRoundingPolicy(Qt.HighDpiScaleFactorRoundingPolicy.PassThrough)
    app = QApplication(sys.argv)
    app.setApplicationName(APP_NAME)
    app.setOrganizationName("AI-Video-Studio")
    app.setWindowIcon(theme.icon("film", theme.C["accent"], 64))
    theme.apply(app)

    def report(exc: BaseException) -> None:
        """pythonw has no console: write the error to a log and show it in a window."""
        import traceback

        text = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
        try:
            from .core.paths import studio_root

            log = studio_root() / "logs" / "app_error.log"
            log.parent.mkdir(parents=True, exist_ok=True)
            log.write_text(text, encoding="utf-8")
        except Exception:
            log = None
        from PySide6.QtWidgets import QMessageBox

        from .i18n import tr

        QMessageBox.critical(None, APP_NAME, tr("Something went wrong:") + f"\n\n{exc}\n\n"
                             + (tr("Details were saved to:") + f"\n{log}" if log else text[-1500:]))

    sys.excepthook = lambda t, e, tb: report(e)
    try:
        from .ui.main_window import MainWindow

        w = MainWindow()
        w.show()
    except Exception as e:  # noqa: BLE001
        report(e)
        return 1
    return app.exec()


if __name__ == "__main__":
    sys.exit(main())
