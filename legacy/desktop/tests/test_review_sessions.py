import csv
from unittest.mock import patch

from app import file_manager
from app.image_loader import decode
from tests.support import DatasetTest


class Sessions(DatasetTest):
    def test_resume_preserves_random_order_position_and_counts(self):
        for name in ("a.png", "b.png", "c.png", "d.png"):
            self.add_image("Nested/Sub/" + name)
        self.open()
        self.manager.configure(self.sid, self.output, "copy", True)
        self.manager.set_view(self.sid, "Nested/Sub", "Pending")
        position = self.decide("Accepted")
        reopened = self.restart()
        for field in ("image", "next", "classes", "undo"):
            self.assertEqual(reopened[field], position[field])
        self.assertTrue(reopened["session"]["random"])
        self.assertEqual(reopened["session"]["class_name"], "Nested/Sub")

    def test_interruption_after_source_retirement_rolls_forward(self):
        source = self.add_image("a.png")
        self.add_image("b.png")
        self.open()
        self.manager.configure(self.sid, self.output, "move", False)
        with patch.object(self.manager, "finish_decision", side_effect=SystemExit("Interruption")):
            with self.assertRaises(SystemExit):
                self.decide("Accepted")
        self.assertFalse(source.exists())
        recovered = self.restart()
        self.assertEqual(recovered["image"]["path"], "b.png")
        self.assertEqual(recovered["classes"][""]["Accepted"], 1)
        self.assertFalse(recovered["needs_recovery"])
        self.manager.replay(self.sid, "undo")
        self.assertTrue(source.exists())

    def test_interruption_during_staging_rolls_back(self):
        source = self.add_image("a.png")
        self.open()
        self.manager.configure(self.sid, self.output, "move", False)
        with patch.object(file_manager.shutil, "copyfileobj", side_effect=SystemExit("Interruption")):
            with self.assertRaises(SystemExit):
                self.decide("Rejected")
        self.assertTrue(source.exists())
        resumed = self.restart()
        self.assertEqual(resumed["image"]["status"], "Pending")
        self.assertFalse(resumed["needs_recovery"])
        self.assertFalse(list(self.output.rglob(".drs-stage-*")))

    def test_recovery_after_publication_handles_an_existing_verified_copy(self):
        source = self.add_image("a.png")
        self.open()
        self.manager.configure(self.sid, self.output, "move", False)
        publish = file_manager.publish_files

        def interrupt(plan):
            publish(plan)
            raise SystemExit("Interrupted after publication")

        with patch.object(file_manager, "publish_files", side_effect=interrupt):
            with self.assertRaises(SystemExit):
                self.decide("Rejected")
        self.assertTrue(source.exists())
        result = self.restart()
        self.assertEqual(result["classes"][""]["Rejected"], 1)
        self.assertFalse(source.exists())

    def test_skip_missing_image_and_handle_corrupt_preview(self):
        missing = self.add_image("a.png")
        broken = self.root / "b.jpg"
        broken.write_bytes(b"invalid image")
        self.open()
        missing.unlink()
        result = self.restart()
        self.assertEqual(result["image"]["source_present"], 0)
        self.assertIn("missing", decode(missing, 2400).error)
        self.assertIsNone(decode(broken, 2400).image)
        self.decide("Skipped")
        self.decide("Rejected")
        self.assertEqual((self.output / "Rejected/b.jpg").read_bytes(), b"invalid image")

    def test_output_cannot_be_reopened_or_scanned_recursively(self):
        self.add_image("a.png")
        with self.assertRaisesRegex(ValueError, "outside"):
            self.manager.open(self.root, self.root / "Output")
        self.open()
        self.decide("Accepted")
        with self.assertRaisesRegex(ValueError, "original"):
            self.manager.open(self.output / "Accepted", self.base / "Another")
        outer = self.manager.open(self.base, self.base.with_name(self.base.name + "-outer"))
        self.assertEqual(sum(sum(bucket.values()) for bucket in outer["classes"].values()), 1)

    def test_csv_contains_status_paths_and_timestamps(self):
        self.add_image("A/a.png")
        self.add_image("B/b.png")
        self.open()
        self.decide("Accepted")
        report = self.base / "report.csv"
        self.manager.export(self.sid, report)
        with report.open(encoding="utf-8-sig", newline="") as handle:
            accepted, pending = list(csv.DictReader(handle))
        self.assertEqual(accepted["Relative path"], "A/a.png")
        self.assertEqual(accepted["Review status"], "Accepted")
        self.assertEqual(accepted["Final destination"], str(self.output / "Accepted/A/a.png"))
        self.assertTrue(accepted["Decision time"])
        self.assertEqual(pending["Review status"], "Pending")
        self.assertFalse(pending["Final destination"])
