from PySide6.QtCore import Qt
from PySide6.QtWidgets import QLabel, QPushButton, QFrame


def label(text="", role=None):
    widget = QLabel(text)
    widget.setTextFormat(Qt.TextFormat.PlainText)
    if role:
        widget.setObjectName(role)
    return widget


def button(text, role=None, hint=None):
    widget = QPushButton(text)
    widget.setCursor(Qt.CursorShape.PointingHandCursor)
    widget.setFocusPolicy(Qt.FocusPolicy.NoFocus)
    if role:
        widget.setObjectName(role)
    if hint:
        widget.setToolTip(hint)
    return widget


def card(role):
    widget = QFrame()
    widget.setObjectName(role)
    return widget
