from PySide6.QtCore import QSignalBlocker, Qt, Signal
from PySide6.QtWidgets import QHeaderView, QTreeWidget, QTreeWidgetItem, QVBoxLayout

from app.config import STATUSES
from .widgets import card, label

ROLE = Qt.ItemDataRole.UserRole


class Sidebar(QTreeWidget):
    selected_class = Signal(object)

    def __init__(self):
        super().__init__()
        self.setHeaderLabels(("Class", "Images", "Done"))
        self.setColumnCount(3)
        self.setIndentation(13)
        self.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.header().setMinimumSectionSize(42)
        self.header().setStretchLastSection(False)
        self.setUniformRowHeights(True)
        self.header().setSectionResizeMode(0, QHeaderView.ResizeMode.Stretch)
        self.header().setSectionResizeMode(1, QHeaderView.ResizeMode.ResizeToContents)
        self.header().setSectionResizeMode(2, QHeaderView.ResizeMode.ResizeToContents)
        self.currentItemChanged.connect(self.on_selected)
        self.items = {}
        self.groups = {}
        self.widget = card("sidebar")
        layout = QVBoxLayout(self.widget)
        layout.setContentsMargins(10, 12, 10, 9)
        layout.setSpacing(7)
        title = label("Classes", "section")
        title.setContentsMargins(4, 0, 0, 0)
        layout.addWidget(title)
        layout.addWidget(self)
        self.summary = label("", "micro")
        self.summary.setWordWrap(True)
        self.summary.setContentsMargins(4, 0, 4, 2)
        layout.addWidget(self.summary)

    def on_selected(self, item, previous):
        if item:
            self.selected_class.emit(item.data(0, ROLE))

    def update_classes(self, classes, selected, reset=False):
        with QSignalBlocker(self):
            if reset or None not in self.items or set(classes) != set(self.items) - {None}:
                self.rebuild(classes)
            totals = {status: sum(bucket[status] for bucket in classes.values()) for status in STATUSES}
            for name, counts in [(None, totals), *classes.items()]:
                total = sum(counts.values())
                done = (total - counts["Pending"]) / total if total else 0
                item = self.items[name]
                item.setText(1, f"{total:,}")
                item.setText(2, f"{done:.0%}")
                detail = ("All Classes" if name is None else name or "Root folder") + "\n" + "\n".join(
                    f"{status} {counts[status]:,}" for status in STATUSES)
                for index in range(3):
                    item.setToolTip(index, detail)
            self.setCurrentItem(self.items.get(selected, self.items[None]))
            active = totals if selected is None else classes.get(selected, totals)
            self.summary.setText("   ·   ".join(f"{status} {active[status]:,}" for status in
                                             ("Accepted", "Rejected", "Pending", "Skipped")))

    def rebuild(self, classes):
        self.clear()
        self.items = {}
        self.groups = {}
        overall = QTreeWidgetItem(self, ["All Classes"])
        overall.setData(0, ROLE, None)
        self.items[None] = overall
        for name in sorted(classes, key=lambda path: (path.casefold(), path)):
            parent = self
            prefix = ""
            for part in name.split("/") if name else [""]:
                prefix = f"{prefix}/{part}" if prefix else part
                if prefix not in self.groups:
                    node = QTreeWidgetItem(parent, [part or "Root folder"])
                    node.setFlags(node.flags() & ~Qt.ItemFlag.ItemIsSelectable)
                    self.groups[prefix] = node
                parent = self.groups[prefix]
            parent.setData(0, ROLE, name)
            parent.setFlags(parent.flags() | Qt.ItemFlag.ItemIsSelectable)
            self.items[name] = parent
        self.expandToDepth(0)
