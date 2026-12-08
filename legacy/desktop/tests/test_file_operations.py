import os
from pathlib import Path
import tempfile
from unittest.mock import patch

from app import file_manager
from tests.support import DatasetTest


class FileOperations(DatasetTest):
    def test_copy_accept_reject_and_preserve_nested_classes(self):
        accepted = self.add_image("Insects/Beetles/photo.png")
        rejected = self.add_image("Insects/Moths/photo.png", "orange")
        self.open()
        self.decide("Accepted")
        result = self.decide("Rejected")
        self.assertEqual((self.output / "Accepted/Insects/Beetles/photo.png").read_bytes(),
                         accepted.read_bytes())
        self.assertEqual((self.output / "Rejected/Insects/Moths/photo.png").read_bytes(),
                         rejected.read_bytes())
        self.assertEqual(result["classes"]["Insects/Beetles"]["Accepted"], 1)
        self.assertEqual(result["classes"]["Insects/Moths"]["Rejected"], 1)
        self.assertIsNone(result["image"])

    def test_collision_does_not_replace_existing_output(self):
        source = self.add_image("Group/photo.png")
        existing = self.output / "Accepted/Group/photo.png"
        existing.parent.mkdir(parents=True)
        existing.write_bytes(b"external file")
        self.open()
        self.decide("Accepted")
        self.assertEqual(existing.read_bytes(), b"external file")
        self.assertEqual(existing.with_name("photo (2).png").read_bytes(), source.read_bytes())
        self.manager.replay(self.sid, "undo")
        self.assertEqual(existing.read_bytes(), b"external file")
        self.assertFalse(existing.with_name("photo (2).png").exists())

    def test_move_and_undo_across_filesystems_when_available(self):
        source = self.add_image("Class/sub/photo.png")
        content = source.read_bytes()
        mount = Path("/dev/shm")
        if not mount.is_dir() or not os.access(mount, os.W_OK) or mount.stat().st_dev == self.root.stat().st_dev:
            self.skipTest("A second writable filesystem is unavailable.")
        with tempfile.TemporaryDirectory(dir=mount) as second:
            self.output = Path(second) / "Reviewed"
            self.open()
            self.manager.configure(self.sid, self.output, "move", False)
            self.decide("Accepted")
            self.assertFalse(source.exists())
            self.assertEqual((self.output / "Accepted/Class/sub/photo.png").read_bytes(), content)
            self.manager.replay(self.sid, "undo")
            self.assertEqual(source.read_bytes(), content)

    def test_refuse_unverified_output_and_preserve_source(self):
        source = self.add_image("a.png")
        self.open()
        self.decide("Accepted")
        output = self.output / "Accepted/a.png"
        output.write_bytes(b"modified externally")
        with self.assertRaises(file_manager.FileSafetyError):
            self.manager.replay(self.sid, "undo")
        self.assertTrue(source.exists())
        self.assertEqual(output.read_bytes(), b"modified externally")
        self.assertTrue(self.manager.snapshot(self.sid)["undo"])

    def test_move_restore_conflict_preserves_both_files(self):
        source = self.add_image("a.png")
        original = source.read_bytes()
        self.open()
        self.manager.configure(self.sid, self.output, "move", False)
        self.decide("Rejected")
        destination = self.output / "Rejected/a.png"
        source.write_bytes(b"unrelated file")
        with self.assertRaises(file_manager.FileSafetyError):
            self.manager.replay(self.sid, "undo")
        self.assertEqual(source.read_bytes(), b"unrelated file")
        self.assertEqual(destination.read_bytes(), original)

    def test_staging_failure_leaves_review_available(self):
        source = self.add_image("a.png")
        self.open()
        self.manager.configure(self.sid, self.output, "move", False)
        with patch.object(file_manager.shutil, "copyfileobj", side_effect=OSError("Disk full")):
            with self.assertRaisesRegex(OSError, "Disk full"):
                self.decide("Accepted")
        self.assertTrue(source.exists())
        self.assertFalse((self.output / "Accepted/a.png").exists())
        self.assertEqual(self.manager.snapshot(self.sid)["image"]["status"], "Pending")
        self.assertFalse(self.manager.snapshot(self.sid)["needs_recovery"])
        self.decide("Rejected")

    def test_missing_output_location_stops_new_move(self):
        first = self.add_image("a.png")
        second = self.add_image("b.png")
        self.open()
        self.manager.configure(self.sid, self.output, "move", False)
        self.decide("Accepted")
        disconnected = self.base / "Disconnected"
        self.output.rename(disconnected)
        with self.assertRaisesRegex(file_manager.FileSafetyError, "unavailable"):
            self.decide("Rejected")
        self.assertTrue(second.exists())
        self.assertFalse(first.exists())
        self.assertTrue((disconnected / "Accepted/a.png").exists())
        self.assertFalse(self.output.exists())
