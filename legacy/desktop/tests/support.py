import tempfile
import unittest
from pathlib import Path

from PIL import Image

from app.review_manager import ReviewManager


class DatasetTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name).resolve()
        self.root = self.base / "Input"
        self.root.mkdir()
        self.output = self.base / "Output"
        self.db = self.base / "state" / "sessions.sqlite3"
        self.manager = ReviewManager(self.db)
        self.addCleanup(lambda: self.manager.close() if self.manager else None)

    def add_image(self, relative, color="darkgreen"):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (24, 16), color).save(path)
        return path

    def open(self):
        snapshot = self.manager.open(self.root, self.output)
        self.sid = snapshot["session"]["id"]
        return snapshot

    def view(self, status="All", image_id=None):
        return self.manager.set_view(self.sid, None, status, image_id)

    def decide(self, status):
        image = self.manager.snapshot(self.sid)["image"]
        return self.manager.decide(self.sid, image["id"], status)

    def restart(self):
        self.manager.close()
        self.manager = ReviewManager(self.db)
        return self.manager.resume(self.sid)
