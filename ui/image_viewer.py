from PySide6.QtCore import QPointF, QRectF, Qt, Signal
from PySide6.QtGui import QColor, QPainter, QPen
from PySide6.QtWidgets import QWidget


class ImageViewer(QWidget):
    zoom_changed = Signal(float)
    full_requested = Signal()

    def __init__(self):
        super().__init__()
        self.setObjectName("viewport")
        self.setMinimumSize(200, 160)
        self.setSizePolicy(self.sizePolicy().Policy.Expanding, self.sizePolicy().Policy.Expanding)
        self.preview = None
        self.full = None
        self.width_px = self.height_px = 0
        self.fit_mode = True
        self.scale = 1.0
        self.pan = QPointF()
        self.drag = None
        self.full_pending = False
        self.message = "Open a dataset to start reviewing"
        self.detail = "Choose a folder containing images or class folders."
        self.kind = "empty"

    def empty(self, title, detail="", kind="empty"):
        self.preview = self.full = None
        self.fit_mode = True
        self.full_pending = False
        self.setCursor(Qt.CursorShape.ArrowCursor)
        self.message, self.detail, self.kind = title, detail, kind
        self.zoom_changed.emit(0.0)
        self.update()

    def show_preview(self, decoded):
        if decoded.image is None:
            self.empty("Preview unavailable", decoded.error, "error")
            return
        self.preview = decoded.image
        self.width_px, self.height_px = decoded.width, decoded.height
        self.apply_fit()

    def show_full(self, decoded):
        if decoded.image is not None:
            self.full = decoded.image
            self.update()

    def fit_scale(self):
        return min((self.width() - 32) / self.width_px, (self.height() - 32) / self.height_px)

    def apply_fit(self):
        if self.preview:
            self.fit_mode = True
            self.pan = QPointF()
            self.change_scale(self.fit_scale())

    def toggle_actual(self):
        if not self.preview:
            return
        if self.fit_mode:
            self.fit_mode = False
            self.change_scale(1.0)
        else:
            self.apply_fit()

    def change_scale(self, scale, anchor=None):
        old = self.scale
        lower = min(0.05, self.fit_scale())
        self.scale = max(lower, min(8.0, scale))
        if anchor is not None:
            origin = QPointF(self.width() / 2, self.height() / 2)
            relative = anchor - origin - self.pan
            self.pan += relative * (1 - self.scale / old)
        self.clamp_pan()
        self.zoom_changed.emit(self.scale)
        self.update()
        if not self.full_pending and self.preview and not self.full:
            available = min(self.preview.width() / self.width_px, self.preview.height() / self.height_px)
            if self.scale > available * 1.06 and available < 0.99:
                self.full_pending = True
                self.full_requested.emit()

    def zoom(self, factor, anchor=None):
        if self.preview:
            self.fit_mode = False
            self.change_scale(self.scale * factor, anchor)

    def clamp_pan(self):
        bound_x = max(0.0, (self.width_px * self.scale - self.width()) / 2)
        bound_y = max(0.0, (self.height_px * self.scale - self.height()) / 2)
        self.pan.setX(max(-bound_x, min(bound_x, self.pan.x())))
        self.pan.setY(max(-bound_y, min(bound_y, self.pan.y())))
        draggable = bound_x > 0 or bound_y > 0
        self.setCursor(Qt.CursorShape.OpenHandCursor if draggable else Qt.CursorShape.ArrowCursor)

    def resizeEvent(self, event):
        super().resizeEvent(event)
        if self.preview:
            if self.fit_mode:
                self.apply_fit()
            else:
                self.clamp_pan()

    def wheelEvent(self, event):
        if not self.preview:
            event.ignore()
            return
        self.zoom(1.2 ** (event.angleDelta().y() / 120), event.position())
        event.accept()

    def mousePressEvent(self, event):
        if self.preview and event.button() == Qt.MouseButton.LeftButton:
            self.drag = event.position()
            self.setCursor(Qt.CursorShape.ClosedHandCursor)

    def mouseMoveEvent(self, event):
        if self.drag is not None:
            self.pan += event.position() - self.drag
            self.drag = event.position()
            self.clamp_pan()
            self.setCursor(Qt.CursorShape.ClosedHandCursor)
            self.update()

    def mouseReleaseEvent(self, event):
        if self.drag is not None:
            self.drag = None
            self.clamp_pan()

    def mouseDoubleClickEvent(self, event):
        self.toggle_actual()

    def paintEvent(self, event):
        painter = QPainter(self)
        painter.fillRect(self.rect(), QColor("#0b0e14"))
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        if self.preview:
            painter.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform)
            image = self.full if self.full else self.preview
            width, height = self.width_px * self.scale, self.height_px * self.scale
            target = QRectF((self.width() - width) / 2 + self.pan.x(),
                            (self.height() - height) / 2 + self.pan.y(), width, height)
            painter.drawImage(target, image)
            return
        cx, cy = self.width() / 2, self.height() / 2 - 42
        box = QRectF(cx - 28, cy - 28, 56, 56)
        painter.setBrush(QColor("#151e32" if self.kind != "error" else "#2d1a20"))
        painter.setPen(QColor("#263654" if self.kind != "error" else "#4f2831"))
        painter.drawRoundedRect(box, 14, 14)
        painter.setBrush(Qt.BrushStyle.NoBrush)
        painter.setPen(QPen(QColor("#84aaff" if self.kind != "error" else "#ff9292"), 1.7))
        painter.drawRoundedRect(QRectF(cx - 13, cy - 10, 26, 20), 3, 3)
        painter.drawEllipse(QPointF(cx + 5, cy - 4), 2, 2)
        painter.drawLine(QPointF(cx - 12, cy + 7), QPointF(cx - 3, cy - 1))
        painter.drawLine(QPointF(cx - 3, cy - 1), QPointF(cx + 6, cy + 8))
        title = self.font()
        title.setPointSize(15)
        title.setBold(True)
        painter.setFont(title)
        painter.setPen(QColor("#f8fafc"))
        flags = Qt.AlignmentFlag.AlignCenter | Qt.TextFlag.TextWordWrap
        painter.drawText(QRectF(16, cy + 36, self.width() - 32, 40), flags, self.message)
        painter.setFont(self.font())
        painter.setPen(QColor("#94a3b8"))
        painter.drawText(QRectF(24, cy + 74, self.width() - 48, 58),
                         Qt.AlignmentFlag.AlignHCenter | Qt.TextFlag.TextWordWrap, self.detail)
