import os
import tempfile
import time
import unittest
from pathlib import Path

from PIL import Image
from PySide6.QtCore import Qt
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication

from ui.history_dialog import HistoryDialog
from ui.main_window import MainWindow
from ui.theme import apply_theme


class DesktopWorkflow(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
        cls.app = QApplication.instance() or QApplication([])
        apply_theme(cls.app)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name).resolve()
        self.root = base / "Dataset"
        folder = self.root / "Insects" / "Beetles"
        folder.mkdir(parents=True)
        for name, color in (("a.png", "forestgreen"), ("b.png", "goldenrod"), ("c.png", "royalblue")):
            Image.new("RGB", (410, 260), color).save(folder / name)
        self.window = MainWindow(base / "studio.sqlite3", self.root)
        self.addCleanup(self.window.close)
        self.window.show()
        self.window.activateWindow()
        self.until(lambda: self.window.actions.accept.isEnabled())

    def until(self, condition):
        deadline = time.monotonic() + 8
        while not condition() and time.monotonic() < deadline:
            QTest.qWait(15)
        self.assertTrue(condition(), self.window.notice.text())

    def key(self, key, modifiers=Qt.KeyboardModifier.NoModifier):
        QTest.keyClick(self.window, key, modifiers)

    def test_keyboard_review_history_and_completion(self):
        self.assertEqual(self.window.filename.text(), "a.png")
        self.assertTrue(all(not shortcut.autoRepeat() for shortcut in self.window.shortcuts))
        self.window.sidebar.setFocus()
        self.key(Qt.Key.Key_Right)
        self.until(lambda: self.window.filename.text() == "b.png" and self.window.actions.reject.isEnabled())
        self.key(Qt.Key.Key_Left)
        self.until(lambda: self.window.filename.text() == "c.png" and self.window.actions.skip.isEnabled())
        self.key(Qt.Key.Key_Up)
        self.until(lambda: self.window.views.currentWidget() == self.window.completion)
        self.assertEqual(self.window.stats.counts, {"Pending": 0, "Accepted": 1, "Rejected": 1, "Skipped": 1})
        self.key(Qt.Key.Key_Z, Qt.KeyboardModifier.ControlModifier)
        self.until(lambda: self.window.filename.text() == "c.png" and not self.window.busy)
        self.key(Qt.Key.Key_Y, Qt.KeyboardModifier.ControlModifier)
        self.until(lambda: self.window.snapshot["image"]["status"] == "Skipped" and not self.window.busy)
        self.window.show_history()
        dialog = self.window.findChild(HistoryDialog)
        self.until(lambda: dialog.table.topLevelItemCount() == 5)
        dialog.table.setCurrentItem(dialog.table.topLevelItem(0))
        dialog.revisit.click()
        self.until(lambda: self.window.findChild(HistoryDialog) is None and self.window.filter.currentText() == "All")
        self.window.activateWindow()
        self.until(lambda: self.window.isActiveWindow())
        self.key(Qt.Key.Key_F)
        self.until(lambda: self.window.fullscreen)
        self.key(Qt.Key.Key_Escape)
        self.until(lambda: not self.window.fullscreen)
        self.window.activateWindow()
        self.until(lambda: self.window.isActiveWindow() and not self.window.busy)
        self.key(Qt.Key.Key_S, Qt.KeyboardModifier.ControlModifier)
        self.until(lambda: self.window.notice.text() == "Session saved.")
