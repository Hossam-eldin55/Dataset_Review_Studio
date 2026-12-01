from datetime import datetime
from pathlib import Path

from PySide6.QtCore import QSize, Signal, Qt
from PySide6.QtGui import QIcon, QPixmap
from PySide6.QtWidgets import QDialog, QHBoxLayout, QHeaderView, QTreeWidget, QTreeWidgetItem, QVBoxLayout

from app.file_manager import media_path
from app.image_loader import ImageLoader, image_key
from .widgets import button, label

ROLE = Qt.ItemDataRole.UserRole
EVENTS = {"new": "", "undo": "Undo → ", "redo": "Redo → "}


class HistoryDialog(QDialog):
    page_requested = Signal(object)
    image_selected = Signal(int)

    def __init__(self, session, parent):
        super().__init__(parent)
        self.session = session
        self.pages = [None]
        self.page = 0
        self.requested_page = 0
        self.next_cursor = None
        self.keys = {}
        self.disposed = False
        self.waiting = False
        self.setWindowTitle("Review history")
        self.resize(825, 570)
        self.loader = ImageLoader(self, byte_limit=16 * 1024 * 1024)
        self.loader.ready.connect(self.on_preview)
        self.finished.connect(self.dispose)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(19, 18, 19, 17)
        layout.setSpacing(12)
        layout.addWidget(label("Review history", "dialogTitle"))
        self.table = QTreeWidget()
        self.table.setRootIsDecorated(False)
        self.table.setUniformRowHeights(True)
        self.table.setIconSize(QSize(56, 40))
        self.table.setHeaderLabels(("Image", "Class", "Decision", "Time"))
        self.table.setColumnWidth(1, 135)
        self.table.setColumnWidth(2, 162)
        self.table.setColumnWidth(3, 155)
        self.table.header().setSectionResizeMode(0, QHeaderView.ResizeMode.Stretch)
        self.table.itemDoubleClicked.connect(lambda *_: self.choose())
        self.table.itemSelectionChanged.connect(self.update_controls)
        layout.addWidget(self.table)
        footer = QHBoxLayout()
        self.notice = label("Loading decisions…", "subtle")
        self.back = button("Previous")
        self.back.clicked.connect(lambda: self.ask_page(self.page - 1))
        self.forward = button("Next")
        self.forward.clicked.connect(self.advance)
        self.revisit = button("Open in reviewer", "primary")
        self.revisit.clicked.connect(self.choose)
        done = button("Close")
        done.clicked.connect(self.reject)
        footer.addWidget(self.notice, 1)
        footer.addWidget(self.back)
        footer.addWidget(self.forward)
        footer.addWidget(done)
        footer.addWidget(self.revisit)
        layout.addLayout(footer)
        self.update_controls()

    def update_controls(self):
        self.back.setEnabled(not self.waiting and self.page > 0)
        self.forward.setEnabled(not self.waiting and self.next_cursor is not None)
        self.revisit.setEnabled(not self.waiting and bool(self.table.selectedItems()))

    def advance(self):
        if self.page + 1 == len(self.pages):
            self.pages.append(self.next_cursor)
        self.ask_page(self.page + 1)

    def ask_page(self, page=0):
        self.requested_page = page
        self.waiting = True
        self.update_controls()
        self.page_requested.emit(self.pages[page])

    def failed(self, error):
        if not self.disposed:
            self.waiting = False
            self.notice.setText(error)
            self.update_controls()

    def show_page(self, result):
        if self.disposed:
            return
        rows, has_next = result
        self.page = self.requested_page
        self.next_cursor = rows[-1]["event_id"] if has_next else None
        self.table.clear()
        self.keys.clear()
        for image in rows:
            timestamp = datetime.fromisoformat(image["event_time"]).astimezone()
            decision = EVENTS[image["event_kind"]] + image["event_status"]
            row = QTreeWidgetItem(self.table, [Path(image["path"]).name, image["class_name"] or "Root folder",
                                             decision, timestamp.strftime("%Y-%m-%d %H:%M:%S")])
            row.setData(0, ROLE, image["id"])
            row.setToolTip(0, image["path"])
            row.setSizeHint(0, QSize(80, 48))
            try:
                key = image_key(media_path(self.session, image), 100)
            except OSError:
                continue
            self.keys.setdefault(key, []).append(row)
        self.loader.set_requests(tuple(self.keys))
        for key in self.keys:
            cached = self.loader.cached(key)
            if cached:
                self.on_preview(key, cached)
        self.waiting = False
        self.notice.setText(f"Page {self.page + 1}" if rows else "No decisions yet")
        self.update_controls()

    def on_preview(self, key, decoded):
        if not self.disposed and decoded.image:
            icon = QIcon(QPixmap.fromImage(decoded.image))
            for row in self.keys.get(key, ()):
                row.setIcon(0, icon)

    def choose(self):
        selected = self.table.selectedItems()
        if selected and not self.waiting:
            image_id = selected[0].data(0, ROLE)
            self.accept()
            self.image_selected.emit(image_id)

    def dispose(self):
        self.disposed = True
        self.loader.close()
        self.deleteLater()
