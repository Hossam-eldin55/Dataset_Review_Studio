from pathlib import Path

from PySide6.QtWidgets import (QCheckBox, QComboBox, QDialog, QDialogButtonBox, QFileDialog,
                               QFormLayout, QHBoxLayout, QLineEdit, QVBoxLayout)

from .widgets import button, label


class SettingsDialog(QDialog):
    def __init__(self, session, parent):
        super().__init__(parent)
        self.setWindowTitle("Review settings")
        self.setMinimumWidth(520)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(20, 20, 20, 18)
        layout.setSpacing(14)
        layout.addWidget(label("Review settings", "dialogTitle"))
        form = QFormLayout()
        form.setSpacing(10)
        output_row = QHBoxLayout()
        self.output = QLineEdit(session["output"])
        browse = button("Browse…")
        browse.clicked.connect(self.choose_output)
        output_row.addWidget(self.output, 1)
        output_row.addWidget(browse)
        form.addRow("Output folder", output_row)
        self.mode = QComboBox()
        self.mode.addItem("Copy images", "copy")
        self.mode.addItem("Move images", "move")
        self.mode.setCurrentIndex(self.mode.findData(session["mode"]))
        form.addRow("File operation", self.mode)
        self.explanation = label("", "subtle")
        self.explanation.setWordWrap(True)
        form.addRow("", self.explanation)
        self.mode.currentIndexChanged.connect(self.mode_hint)
        self.mode_hint()
        self.random = QCheckBox("Use a consistent shuffled order")
        self.random.setChecked(bool(session["random"]))
        form.addRow("Review order", self.random)
        layout.addLayout(form)
        self.error = label("", "bad")
        self.error.setWordWrap(True)
        self.error.hide()
        layout.addWidget(self.error)
        self.controls = QDialogButtonBox(QDialogButtonBox.StandardButton.Save |
                                         QDialogButtonBox.StandardButton.Cancel)
        self.controls.rejected.connect(self.reject)
        layout.addWidget(self.controls)

    def mode_hint(self):
        text = ("The original stays in the dataset."
                if self.mode.currentData() == "copy"
                else "Accepted and rejected images are removed from the source after the transfer is verified.")
        self.explanation.setText(text + " Applies to new decisions.")

    def choose_output(self):
        path = QFileDialog.getExistingDirectory(self, "Choose an output folder", self.output.text())
        if path:
            self.output.setText(path)

    def values(self):
        output = self.output.text().strip()
        if not output:
            raise ValueError("Enter an output folder.")
        return Path(output), self.mode.currentData(), self.random.isChecked()
