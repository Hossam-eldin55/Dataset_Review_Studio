from collections import deque
from time import monotonic

from PySide6.QtCore import QTimer
from PySide6.QtWidgets import QGridLayout, QHBoxLayout, QProgressBar, QVBoxLayout

from app.config import STATUSES
from .widgets import card, label


class StatisticsPanel:
    def __init__(self):
        self.widget = card("stats")
        self.counts = dict.fromkeys(STATUSES, 0)
        self.recent = deque()
        self.cells = {}
        layout = QVBoxLayout(self.widget)
        layout.setContentsMargins(13, 13, 13, 13)
        layout.setSpacing(11)
        header = QHBoxLayout()
        header.addWidget(label("Overall progress", "section"))
        header.addStretch()
        self.percent = label("0%", "accent")
        header.addWidget(self.percent)
        layout.addLayout(header)
        self.bar = QProgressBar()
        self.bar.setRange(0, 10000)
        self.bar.setTextVisible(False)
        self.bar.setFixedHeight(6)
        layout.addWidget(self.bar)
        grid = QGridLayout()
        grid.setSpacing(5)
        for i, name in enumerate(("Total", "Reviewed", "Accepted", "Rejected", "Skipped", "Remaining")):
            slot = card("metric")
            inside = QVBoxLayout(slot)
            inside.setContentsMargins(7, 5, 7, 5)
            inside.setSpacing(1)
            value = label("0", {"Accepted": "good", "Rejected": "bad"}.get(name, "metricValue"))
            self.cells[name] = value
            inside.addWidget(value)
            inside.addWidget(label(name, "micro"))
            grid.addWidget(slot, i // 2, i % 2)
        layout.addLayout(grid)
        self.speed = label("— images/min", "subtle")
        self.eta = label("ETA —", "subtle")
        flow = QHBoxLayout()
        flow.addWidget(self.speed)
        flow.addStretch()
        flow.addWidget(self.eta)
        layout.addLayout(flow)
        self.timer = QTimer(self.widget, interval=1000)
        self.timer.timeout.connect(self.update_speed)
        self.timer.start()

    def update(self, classes, new_decision=False, reset=False):
        if reset:
            self.recent.clear()
        if new_decision:
            self.recent.append(monotonic())
        self.counts = {status: sum(bucket[status] for bucket in classes.values()) for status in STATUSES}
        total = sum(self.counts.values())
        pending = self.counts["Pending"]
        reviewed = total - pending
        values = dict(self.counts, Total=total, Reviewed=reviewed, Remaining=pending)
        for name, cell in self.cells.items():
            cell.setText(f"{values[name]:,}")
        pct = reviewed / total * 100 if total else 0
        self.percent.setText(f"{pct:.1f}%")
        self.bar.setValue(round(pct * 100))
        self.update_speed()

    def update_speed(self):
        current = monotonic()
        while self.recent and current - self.recent[0] > 120:
            self.recent.popleft()
        if len(self.recent) < 2:
            self.speed.setText("— images/min")
            self.eta.setText("ETA —")
            return
        elapsed = max(1.0, current - self.recent[0])
        rate = (len(self.recent) - 1) * 60 / elapsed
        minutes = round(self.counts["Pending"] / rate)
        hours, rest = divmod(minutes, 60)
        eta = f"{hours}h {rest}m" if hours else f"{rest}m"
        self.speed.setText(f"{rate:.1f} images/min")
        self.eta.setText(f"ETA {eta}")
