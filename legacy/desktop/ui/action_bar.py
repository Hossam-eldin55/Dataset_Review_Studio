from PySide6.QtWidgets import QHBoxLayout, QSizePolicy

from .widgets import button, card


class ActionBar:
    def __init__(self):
        self.widget = card("actionBar")
        layout = QHBoxLayout(self.widget)
        layout.setContentsMargins(13, 10, 13, 10)
        layout.setSpacing(8)
        self.reject = button("←   Reject", "reject", "Reject (Left Arrow)")
        self.undo = button("↶  Undo", "quiet", "Undo (Ctrl+Z)")
        self.redo = button("↷  Redo", "quiet", "Redo (Ctrl+Y)")
        self.skip = button("↑  Skip", "quiet", "Skip (Up Arrow)")
        self.accept = button("Accept   →", "accept", "Accept (Right Arrow)")
        for edge in (self.reject, self.accept):
            edge.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Fixed)
            edge.setMinimumWidth(110)
            edge.setMinimumHeight(46)
        layout.addWidget(self.reject, 1)
        layout.addStretch(1)
        for control in (self.undo, self.redo, self.skip):
            layout.addWidget(control)
        layout.addStretch(1)
        layout.addWidget(self.accept, 1)
