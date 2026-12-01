import argparse
import sys
from pathlib import Path

from PySide6.QtCore import QLockFile, QStandardPaths
from PySide6.QtWidgets import QApplication, QMessageBox

from app.config import NAME
from ui.main_window import MainWindow
from ui.theme import apply_theme


def main():
    parser = argparse.ArgumentParser(description=NAME)
    parser.add_argument("dataset", nargs="?", type=Path, help="Open a dataset folder on startup")
    arguments = parser.parse_args()
    application = QApplication([sys.argv[0]])
    application.setApplicationName(NAME)
    application.setOrganizationName("DatasetReviewStudio")
    apply_theme(application)
    data = Path(QStandardPaths.writableLocation(QStandardPaths.StandardLocation.AppLocalDataLocation))
    try:
        data.mkdir(parents=True, exist_ok=True)
    except OSError as error:
        QMessageBox.critical(None, NAME, f"Cannot create the local session directory.\n{error}")
        return 1
    lock = QLockFile(str(data / "studio.lock"))
    lock.setStaleLockTime(0)
    if not lock.tryLock(0):
        QMessageBox.warning(None, NAME, "Close the other Dataset Review Studio window or check access to the session directory.")
        return 1
    window = MainWindow(data / "sessions.sqlite3", arguments.dataset)
    window.show()
    try:
        return application.exec()
    finally:
        lock.unlock()


if __name__ == "__main__":
    raise SystemExit(main())
