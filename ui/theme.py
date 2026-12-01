from pathlib import Path

from PySide6.QtCore import QDir


def apply_theme(application):
    ui = Path(__file__).resolve().parent
    QDir.setSearchPaths("studio", [str(ui.parent / "assets" / "icons")])
    application.setStyle("Fusion")
    application.setStyleSheet((ui / "styles.qss").read_text(encoding="utf-8"))
