from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PySide6.QtCore import QObject, QRectF, Qt, QUrl, Signal
from PySide6.QtGui import (QColor, QDesktopServices, QIcon, QKeySequence, QPainter,
                           QPen, QPixmap, QShortcut)
from PySide6.QtWidgets import (QComboBox, QDialog, QFileDialog, QFormLayout, QHBoxLayout,
                               QInputDialog, QMainWindow, QMenu, QStackedWidget,
                               QVBoxLayout, QWidget)

from app.config import NAME, STATUSES
from app.file_manager import media_path
from app.image_loader import ImageLoader, image_key
from app.review_manager import ReviewManager
from .action_bar import ActionBar
from .history_dialog import HistoryDialog
from .image_viewer import ImageViewer
from .settings_dialog import SettingsDialog
from .sidebar import Sidebar
from .statistics_panel import StatisticsPanel
from .widgets import button, card, label

SHORTCUTS = (
    ("Right", "Accept image", "Right Arrow"),
    ("Left", "Reject image", "Left Arrow"),
    ("Up", "Skip image", "Up Arrow"),
    ("Ctrl+Z", "Undo last decision", "Ctrl + Z"),
    ("Ctrl+Y", "Redo decision", "Ctrl + Y"),
    ("Space", "Toggle 100% zoom / Fit", "Space"),
    ("+", "Zoom in", "+"),
    ("-", "Zoom out", "−"),
    ("F", "Toggle fullscreen viewer", "F"),
    ("Ctrl+O", "Open dataset", "Ctrl + O"),
    ("Ctrl+S", "Save session", "Ctrl + S"),
    ("Esc", "Exit fullscreen", "Esc"),
)


def studio_icon():
    pixmap = QPixmap(40, 40)
    pixmap.fill(Qt.GlobalColor.transparent)
    with QPainter(pixmap) as painter:
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        painter.setPen(Qt.PenStyle.NoPen)
        painter.setBrush(QColor("#5b8def"))
        painter.drawRoundedRect(QRectF(1, 1, 38, 38), 10, 10)
        painter.setPen(QPen(QColor("#0c1a31"), 2.2, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap))
        painter.setBrush(Qt.BrushStyle.NoBrush)
        painter.drawRoundedRect(QRectF(10, 11, 20, 18), 3, 3)
        painter.drawLine(12, 26, 18, 20)
        painter.drawLine(18, 20, 23, 25)
        painter.drawEllipse(QRectF(23, 15, 3, 3))
    return pixmap


class Store(QObject):
    completed = Signal(object, object, object, object)
    background_error = Signal(str)

    def __init__(self, path, parent):
        super().__init__(parent)
        self.path = path
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="review")
        self.manager = None

    def execute(self, method, args):
        if self.manager is None:
            self.manager = ReviewManager(self.path)
        return getattr(self.manager, method)(*args)

    def submit(self, method, args, callback=None, error_handler=None):
        future = self.pool.submit(self.execute, method, args)

        def report(task):
            try:
                value = task.result()
            except Exception as error:
                if callback:
                    self.completed.emit(callback, error_handler, None, error)
                else:
                    self.background_error.emit(str(error))
            else:
                if callback:
                    self.completed.emit(callback, error_handler, value, None)

        future.add_done_callback(report)

    def close(self):
        def close_manager():
            if self.manager:
                self.manager.close()

        self.pool.submit(close_manager)
        self.pool.shutdown(wait=True)


class MainWindow(QMainWindow):
    scan_progress = Signal(str)

    def __init__(self, data_path, initial_dataset=None):
        super().__init__()
        self.setWindowTitle(NAME)
        icon = studio_icon()
        self.setWindowIcon(QIcon(icon))
        self.resize(1340, 820)
        self.setMinimumSize(900, 610)
        self.snapshot = None
        self.saved_sessions = []
        self.busy = False
        self.fullscreen = False
        self.was_maximized = False
        self.preview_key = None
        self.full_key = None
        self.prefetch = []
        self.displayed_id = None
        self.preview_ready = False
        self.store = Store(data_path, self)
        self.store.completed.connect(self.finish_task, Qt.ConnectionType.QueuedConnection)
        self.store.background_error.connect(self.message, Qt.ConnectionType.QueuedConnection)
        self.scan_progress.connect(self.on_scan_progress, Qt.ConnectionType.QueuedConnection)
        self.loader = ImageLoader(self)
        self.loader.ready.connect(self.loaded)
        self.build(icon)
        self.bind_shortcuts()
        self.controls()
        self.task("sessions", callback=lambda result: self.show_sessions(result, initial_dataset))

    def build(self, icon):
        shell = QWidget()
        shell.setObjectName("shell")
        self.setCentralWidget(shell)
        root = QVBoxLayout(shell)
        root.setSpacing(0)
        root.setContentsMargins(0, 0, 0, 0)
        self.top = card("topBar")
        top = QHBoxLayout(self.top)
        top.setContentsMargins(17, 10, 16, 10)
        top.setSpacing(10)
        logo = label()
        logo.setPixmap(icon)
        logo.setFixedSize(40, 40)
        top.addWidget(logo)
        top.addWidget(label(NAME, "brand"))
        top.addSpacing(6)
        top.addWidget(label("│", "divider"))
        self.dataset_name = label("No dataset open", "dataset")
        self.dataset_name.setMinimumWidth(0)
        top.addWidget(self.dataset_name)
        top.addStretch()
        self.status = label("Ready", "sessionStatus")
        top.addWidget(self.status)
        top.addSpacing(4)
        self.resume_button = button("Resume…", hint="Show saved review sessions")
        self.resume_button.clicked.connect(self.pick_session)
        top.addWidget(self.resume_button)
        self.open_button = button("Open Dataset", "primary", "Open dataset (Ctrl+O)")
        self.open_button.clicked.connect(self.open_folder)
        top.addWidget(self.open_button)
        self.settings_button = button("Settings")
        self.settings_button.clicked.connect(self.show_settings)
        top.addWidget(self.settings_button)
        menu_button = button("⋯", hint="More actions")
        menu_button.setAccessibleName("More actions")
        menu = QMenu(menu_button)
        self.rescan_action = menu.addAction("Rescan dataset", self.rescan)
        menu.addAction("Keyboard shortcuts", self.show_help)
        menu_button.setMenu(menu)
        top.addWidget(menu_button)
        root.addWidget(self.top)

        work_area = QWidget()
        self.body = QHBoxLayout(work_area)
        self.body.setContentsMargins(13, 12, 13, 12)
        self.body.setSpacing(12)
        self.left = QWidget()
        self.left.setFixedWidth(265)
        side = QVBoxLayout(self.left)
        side.setContentsMargins(0, 0, 0, 0)
        side.setSpacing(11)
        self.sidebar = Sidebar()
        self.sidebar.selected_class.connect(self.select_class)
        self.stats = StatisticsPanel()
        side.addWidget(self.sidebar.widget, 1)
        side.addWidget(self.stats.widget)
        self.body.addWidget(self.left)
        right = QVBoxLayout()
        right.setSpacing(9)
        self.notice = label("", "notice")
        self.notice.setWordWrap(True)
        self.notice.setTextInteractionFlags(Qt.TextInteractionFlag.TextSelectableByMouse)
        self.notice.hide()
        right.addWidget(self.notice)

        display = card("workspace")
        layout = QVBoxLayout(display)
        layout.setSpacing(0)
        layout.setContentsMargins(1, 1, 1, 1)
        self.viewer_toolbar = QWidget()
        toolbar = QHBoxLayout(self.viewer_toolbar)
        toolbar.setContentsMargins(12, 8, 12, 8)
        toolbar.setSpacing(8)
        toolbar.addWidget(label("Review", "section"))
        toolbar.addSpacing(6)
        self.filter = QComboBox()
        self.filter.addItems(("All", *STATUSES))
        self.filter.setCurrentText("Pending")
        self.filter.setAccessibleName("Review status filter")
        self.filter.currentTextChanged.connect(self.select_filter)
        toolbar.addWidget(self.filter)
        toolbar.addStretch()
        self.previous = button("‹", "tool", "Previous image")
        self.previous.setAccessibleName("Previous image")
        self.next = button("›", "tool", "Next image")
        self.next.setAccessibleName("Next image")
        self.previous.clicked.connect(lambda: self.navigate(-1))
        self.next.clicked.connect(lambda: self.navigate(1))
        toolbar.addWidget(self.previous)
        toolbar.addWidget(self.next)
        toolbar.addSpacing(4)
        self.history_button = button("History", "tool")
        self.history_button.clicked.connect(self.show_history)
        toolbar.addWidget(self.history_button)
        self.export_button = button("Export CSV", "tool")
        self.export_button.clicked.connect(self.export)
        toolbar.addWidget(self.export_button)
        layout.addWidget(self.viewer_toolbar)

        self.views = QStackedWidget()
        self.viewer = ImageViewer()
        self.viewer.zoom_changed.connect(self.zoom_label)
        self.viewer.full_requested.connect(self.request_full)
        self.views.addWidget(self.viewer)
        self.completion = self.build_completion()
        self.views.addWidget(self.completion)
        layout.addWidget(self.views, 1)

        meta = card("metaBar")
        metadata = QHBoxLayout(meta)
        metadata.setContentsMargins(12, 7, 12, 7)
        metadata.setSpacing(6)
        self.filename = label("No image selected", "section")
        self.filename.setMinimumWidth(0)
        self.filename.setSizePolicy(self.filename.sizePolicy().Policy.Ignored, self.filename.sizePolicy().Policy.Preferred)
        metadata.addWidget(self.filename, 3)
        self.class_name = label("", "subtle")
        self.class_name.setMinimumWidth(0)
        self.class_name.setSizePolicy(self.class_name.sizePolicy().Policy.Ignored, self.class_name.sizePolicy().Policy.Preferred)
        metadata.addWidget(self.class_name, 2)
        self.dimensions = label("—", "micro")
        metadata.addWidget(self.dimensions)
        metadata.addSpacing(6)
        self.zoom_out = button("−", "tool", "Zoom out (−)")
        self.zoom_out.setAccessibleName("Zoom out")
        self.zoom_out.clicked.connect(lambda: self.viewer.zoom(1 / 1.25))
        metadata.addWidget(self.zoom_out)
        self.zoom_level = button("Fit", "tool", "Toggle 100% / Fit (Space)")
        self.zoom_level.setMinimumWidth(54)
        self.zoom_level.clicked.connect(self.viewer.toggle_actual)
        metadata.addWidget(self.zoom_level)
        self.zoom_in = button("+", "tool", "Zoom in (+)")
        self.zoom_in.setAccessibleName("Zoom in")
        self.zoom_in.clicked.connect(lambda: self.viewer.zoom(1.25))
        metadata.addWidget(self.zoom_in)
        self.full_button = button("Fullscreen", "tool", "Toggle fullscreen viewer (F)")
        self.full_button.clicked.connect(self.toggle_fullscreen)
        metadata.addWidget(self.full_button)
        layout.addWidget(meta)
        right.addWidget(display, 1)
        self.actions = ActionBar()
        self.actions.reject.clicked.connect(lambda: self.decide("Rejected"))
        self.actions.accept.clicked.connect(lambda: self.decide("Accepted"))
        self.actions.skip.clicked.connect(lambda: self.decide("Skipped"))
        self.actions.undo.clicked.connect(lambda: self.replay("undo"))
        self.actions.redo.clicked.connect(lambda: self.replay("redo"))
        right.addWidget(self.actions.widget)
        self.body.addLayout(right, 1)
        root.addWidget(work_area, 1)
        self.sidebar.update_classes({}, None)

    def build_completion(self):
        widget = QWidget()
        widget.setObjectName("completion")
        layout = QVBoxLayout(widget)
        layout.setAlignment(Qt.AlignmentFlag.AlignCenter)
        layout.setSpacing(14)
        heading = label("Review complete", "finishTitle")
        heading.setAlignment(Qt.AlignmentFlag.AlignCenter)
        layout.addWidget(heading)
        self.completion_summary = label("", "subtle")
        self.completion_summary.setAlignment(Qt.AlignmentFlag.AlignCenter)
        layout.addWidget(self.completion_summary)
        buttons = QHBoxLayout()
        self.review_skipped = button("Review skipped", "primary")
        self.review_skipped.clicked.connect(lambda: self.change_view(None, "Skipped"))
        buttons.addWidget(self.review_skipped)
        self.open_accepted = button("Open Accepted folder")
        self.open_accepted.clicked.connect(self.show_accepted_folder)
        buttons.addWidget(self.open_accepted)
        layout.addLayout(buttons)
        return widget

    def bind_shortcuts(self):
        handlers = (
            lambda: self.decide("Accepted"), lambda: self.decide("Rejected"),
            lambda: self.decide("Skipped"), lambda: self.replay("undo"), lambda: self.replay("redo"),
            self.viewer.toggle_actual, lambda: self.viewer.zoom(1.25), lambda: self.viewer.zoom(1 / 1.25),
            self.toggle_fullscreen, self.open_folder, self.save, self.exit_fullscreen,
        )
        self.shortcuts = []
        for (key, _, _), callback in zip(SHORTCUTS, handlers):
            self.add_shortcut(key, callback)
        self.add_shortcut("=", lambda: self.viewer.zoom(1.25))

    def add_shortcut(self, key, callback):
        shortcut = QShortcut(QKeySequence(key), self)
        shortcut.setAutoRepeat(False)
        shortcut.activated.connect(callback)
        self.shortcuts.append(shortcut)

    def task(self, method, *args, callback=None, failure=None, status="Working…"):
        if self.busy:
            return False
        self.busy = True
        self.status.setText(status)
        self.controls()
        self.store.submit(method, args, callback or self.render, failure)
        return True

    def finish_task(self, callback, failure, value, error):
        self.busy = False
        if error is None:
            callback(value)
        elif failure:
            failure(str(error))
        else:
            self.message(str(error))
            if self.snapshot:
                self.task("snapshot", self.session_id, callback=self.refresh_after_error)
        if not self.busy:
            self.set_idle_status()
        self.controls()

    def refresh_after_error(self, snapshot):
        text = self.notice.text() if self.notice.isVisible() else ""
        self.render(snapshot)
        self.message(snapshot["warning"] or text)

    @property
    def session_id(self):
        return self.snapshot["session"]["id"]

    def controls(self):
        available = self.snapshot is not None
        ready = available and not self.busy
        recovery = available and self.snapshot["needs_recovery"]
        image_ready = ready and not recovery and self.preview_ready and self.snapshot["image"] is not None
        for control in (self.actions.accept, self.actions.reject, self.actions.skip):
            control.setEnabled(image_ready)
        self.actions.undo.setEnabled(bool(ready and not recovery and self.snapshot["undo"]))
        self.actions.redo.setEnabled(bool(ready and not recovery and self.snapshot["redo"]))
        for control in (self.sidebar, self.filter, self.history_button, self.export_button):
            control.setEnabled(ready)
        self.settings_button.setEnabled(ready and not recovery)
        self.previous.setEnabled(bool(ready and self.snapshot["prev"]))
        self.next.setEnabled(bool(ready and self.snapshot["next"]))
        self.rescan_action.setEnabled(ready)
        self.open_button.setEnabled(not self.busy)
        self.resume_button.setEnabled(not self.busy and bool(self.saved_sessions))
        for control in (self.zoom_in, self.zoom_out, self.zoom_level):
            control.setEnabled(self.viewer.preview is not None)

    def set_idle_status(self):
        if not self.snapshot:
            self.status.setText("Ready")
        elif self.snapshot["needs_recovery"]:
            self.status.setText("Recovery needed")
        else:
            mode = self.snapshot["session"]["mode"].title()
            self.status.setText(f"●  Saved  ·  {mode} mode")

    def show_sessions(self, sessions, initial_dataset):
        self.saved_sessions = sessions
        if initial_dataset:
            self.start_dataset(initial_dataset)
        elif sessions:
            self.viewer.empty("Resume your review", Path(sessions[0]["root"]).name)
        else:
            self.viewer.empty("Open a dataset to start reviewing", "Choose a folder containing images or class folders.")

    def pick_session(self):
        if self.busy or not self.saved_sessions:
            return
        recent = [entry["root"] for entry in self.saved_sessions]
        path, ok = QInputDialog.getItem(self, "Resume session", "Saved dataset folders", recent, 0, False)
        if ok:
            session = self.saved_sessions[recent.index(path)]
            self.begin_scan("resume", session["id"])

    def open_folder(self):
        if self.busy:
            return
        path = QFileDialog.getExistingDirectory(self, "Open dataset", str(Path.home()))
        if path:
            self.start_dataset(Path(path))

    def start_dataset(self, root):
        root = root.expanduser().resolve()
        saved = next((entry for entry in self.saved_sessions if Path(entry["root"]) == root), None)
        if saved:
            self.begin_scan("resume", saved["id"])
            return
        output = root.with_name(root.name + "_Reviewed") if root.name else None
        if output is None:
            self.message("Choose a dataset folder below the root of the drive.")
            return
        self.begin_scan("open", root, output)

    def begin_scan(self, method, *args):
        self.message("")
        def failed(message):
            if not self.snapshot:
                self.viewer.empty("Open a dataset to start reviewing", "Choose a folder containing images or class folders.")
            self.message(message)

        self.task(method, *args, self.scan_progress.emit, status="Scanning…", failure=failed)

    def on_scan_progress(self, message):
        if self.busy:
            self.status.setText(message)
            if not self.snapshot:
                self.viewer.empty("Scanning dataset", message)

    def rescan(self):
        if self.snapshot and not self.busy:
            self.begin_scan("resume", self.session_id)

    def render(self, snapshot, new_decision=False):
        previous_id = self.session_id if self.snapshot else None
        session = snapshot["session"]
        changed = previous_id != session["id"]
        self.snapshot = snapshot
        self.saved_sessions = [session, *(entry for entry in self.saved_sessions if entry["id"] != session["id"])]
        folder = Path(session["root"])
        display_name = folder.name or str(folder)
        self.dataset_name.setText(self.dataset_name.fontMetrics().elidedText(display_name, Qt.TextElideMode.ElideMiddle, 205))
        self.dataset_name.setToolTip(str(folder))
        was_blocked = self.filter.blockSignals(True)
        self.filter.setCurrentText(session["filter"])
        self.filter.blockSignals(was_blocked)
        self.sidebar.update_classes(snapshot["classes"], session["class_name"], changed)
        self.stats.update(snapshot["classes"], new_decision, changed)
        self.message(snapshot["warning"])
        self.show_image(snapshot, changed)
        self.controls()

    def show_image(self, snapshot, force):
        session, image = snapshot["session"], snapshot["image"]
        counts = self.stats.counts
        no_pending = sum(counts.values()) and not counts["Pending"]
        complete = no_pending and session["class_name"] is None and session["filter"] == "Pending" and not image
        self.views.setCurrentWidget(self.completion if complete else self.viewer)
        if complete:
            detail = "   ·   ".join(f"{counts[name]:,} {name.lower()}" for name in STATUSES[1:])
            self.completion_summary.setText(detail)
            self.review_skipped.setEnabled(bool(counts["Skipped"]))
            self.open_accepted.setEnabled(bool(counts["Accepted"]))
        next_keys = []
        for neighbor in (snapshot["next"], snapshot["prev"]):
            if neighbor:
                try:
                    next_keys.append(image_key(media_path(session, neighbor), 2400))
                except OSError:
                    continue
        previous_key = self.preview_key
        self.preview_key = None
        self.prefetch = next_keys
        if image is None:
            self.full_key = None
            self.displayed_id = None
            self.preview_ready = False
            self.loader.set_requests(())
            self.filename.setText("No image selected")
            self.filename.setToolTip("")
            self.class_name.clear()
            self.dimensions.setText("—")
            message = "No images match this view" if snapshot["classes"] else "No supported images found"
            detail = "Choose another class or status filter." if snapshot["classes"] else "Supported formats include JPEG, PNG, WebP, BMP and TIFF."
            self.viewer.empty(message, detail)
            return

        name = Path(image["path"]).name
        class_name = image["class_name"] or "Root folder"
        self.filename.setText(name)
        self.filename.setToolTip(image["path"])
        self.class_name.setText(f"{class_name}  ·  {image['status']}")
        self.class_name.setToolTip(f"{class_name}  ·  {image['status']}")
        if image["width"]:
            self.dimensions.setText(f"{image['width']:,} × {image['height']:,} px")
        else:
            self.dimensions.setText("—")
        try:
            self.preview_key = image_key(media_path(session, image), 2400)
        except OSError as error:
            self.full_key = None
            self.displayed_id = image["id"]
            self.preview_ready = True
            self.viewer.empty("Preview unavailable", str(error), "error")
            self.loader.set_requests(next_keys)
            return
        if force or image["id"] != self.displayed_id or self.preview_key != previous_key:
            self.full_key = None
            self.displayed_id = image["id"]
            self.preview_ready = False
            self.viewer.empty("Loading image…")
            cached = self.loader.cached(self.preview_key)
            if cached:
                self.loaded(self.preview_key, cached)
        self.load_requests()

    def load_requests(self):
        keys = [key for key in (self.preview_key, self.full_key, *self.prefetch) if key is not None]
        self.loader.set_requests(dict.fromkeys(keys))

    def request_full(self):
        if self.preview_key:
            self.full_key = (*self.preview_key[:-1], 0)
            self.load_requests()

    def loaded(self, key, result):
        if key == self.full_key:
            self.viewer.show_full(result)
            if result.error:
                self.message(f"Full resolution could not be loaded. {result.error}")
            self.full_key = None
            return
        if key != self.preview_key or not self.snapshot["image"]:
            return
        self.preview_ready = True
        self.viewer.show_preview(result)
        if result.image:
            self.dimensions.setText(f"{result.width:,} × {result.height:,} px")
            image = self.snapshot["image"]
            if image["width"] is None:
                self.store.submit("metadata", (self.session_id, image["id"], result.width, result.height,
                                              image["size"], image["mtime_ns"]))
                image["width"], image["height"] = result.width, result.height
        self.controls()

    def zoom_label(self, scale):
        text = f"{round(scale * 100)}%" if scale else "Fit"
        self.zoom_level.setText(text)

    def message(self, message):
        self.notice.setText(message)
        self.notice.setVisible(bool(message))

    def decide(self, status):
        control = {"Accepted": self.actions.accept, "Rejected": self.actions.reject, "Skipped": self.actions.skip}[status]
        if control.isEnabled():
            image = self.snapshot["image"]
            fresh = image["status"] == "Pending"
            self.task("decide", self.session_id, image["id"], status,
                      callback=lambda value: self.render(value, fresh), status="Saving decision…")

    def replay(self, kind):
        control = self.actions.undo if kind == "undo" else self.actions.redo
        if control.isEnabled():
            self.task("replay", self.session_id, kind, status="Updating decision…")

    def change_view(self, class_name, status, image_id=None):
        if self.snapshot and not self.busy:
            self.task("set_view", self.session_id, class_name, status, image_id)

    def select_class(self, name):
        self.change_view(name, self.filter.currentText())

    def select_filter(self, status):
        if self.snapshot:
            self.change_view(self.snapshot["session"]["class_name"], status)

    def navigate(self, direction):
        if self.snapshot and not self.busy:
            self.task("navigate", self.session_id, direction)

    def show_settings(self):
        if not self.settings_button.isEnabled():
            return
        dialog = SettingsDialog(self.snapshot["session"], self)

        def save():
            try:
                values = dialog.values()
            except ValueError as error:
                failure(str(error))
                return
            dialog.controls.setEnabled(False)
            self.task("configure", self.session_id, *values, callback=success, failure=failure)

        def failure(error):
            dialog.error.setText(error)
            dialog.error.show()
            dialog.controls.setEnabled(True)

        def success(snapshot):
            dialog.accept()
            self.render(snapshot)

        dialog.controls.accepted.connect(save)
        dialog.exec()
        dialog.deleteLater()

    def show_history(self):
        if not self.history_button.isEnabled():
            return
        dialog = HistoryDialog(self.snapshot["session"], self)
        def page(cursor):
            self.task("history_page", self.session_id, cursor, callback=dialog.show_page, failure=dialog.failed)

        def revisit(image_id):
            self.activateWindow()
            self.change_view(None, "All", image_id)

        dialog.page_requested.connect(page)
        dialog.image_selected.connect(revisit)
        dialog.open()
        dialog.ask_page()

    def export(self):
        if not self.export_button.isEnabled():
            return
        location = Path(self.snapshot["session"]["root"]).parent / "review-report.csv"
        selected, _ = QFileDialog.getSaveFileName(self, "Export review report", str(location), "CSV files (*.csv)")
        if selected:
            path = Path(selected)
            if path.suffix.lower() != ".csv":
                self.message("Use a .csv filename for the review report.")
                return
            self.task("export", self.session_id, path, callback=lambda _: self.message(f"Report exported to {path}"),
                      status="Exporting…")

    def show_accepted_folder(self):
        folder = Path(self.snapshot["session"]["output"]) / "Accepted"
        if not folder.is_dir() or not QDesktopServices.openUrl(QUrl.fromLocalFile(str(folder))):
            self.message(f"Accepted folder is unavailable. {folder}")

    def show_help(self):
        dialog = QDialog(self)
        dialog.setWindowTitle("Keyboard shortcuts")
        dialog.setMinimumWidth(395)
        layout = QVBoxLayout(dialog)
        layout.setContentsMargins(20, 17, 20, 17)
        layout.setSpacing(13)
        layout.addWidget(label("Keyboard shortcuts", "dialogTitle"))
        form = QFormLayout()
        form.setSpacing(8)
        for _, description, key in SHORTCUTS:
            form.addRow(label(description), label(key, "accent"))
        layout.addLayout(form)
        close = button("Close", "primary")
        close.clicked.connect(dialog.accept)
        layout.addWidget(close, alignment=Qt.AlignmentFlag.AlignRight)
        dialog.exec()
        dialog.deleteLater()

    def save(self):
        if self.snapshot and not self.busy:
            # Positions and decisions are already committed by the worker.
            self.message("Session saved.")

    def toggle_fullscreen(self):
        if self.fullscreen:
            self.exit_fullscreen()
        else:
            self.fullscreen = True
            self.was_maximized = self.isMaximized()
            for widget in (self.top, self.left, self.viewer_toolbar, self.actions.widget):
                widget.hide()
            self.body.setContentsMargins(0, 0, 0, 0)
            self.full_button.setText("Exit fullscreen")
            self.showFullScreen()

    def exit_fullscreen(self):
        if self.fullscreen:
            self.fullscreen = False
            for widget in (self.top, self.left, self.viewer_toolbar, self.actions.widget):
                widget.show()
            self.body.setContentsMargins(13, 12, 13, 12)
            self.full_button.setText("Fullscreen")
            if self.was_maximized:
                self.showMaximized()
            else:
                self.showNormal()

    def closeEvent(self, event):
        self.loader.close()
        self.store.close()
        super().closeEvent(event)
