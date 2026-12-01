from tests.support import DatasetTest


class UndoRedo(DatasetTest):
    def test_repeated_undo_redo_of_accept_and_reject_in_both_modes(self):
        for mode in ("copy", "move"):
            with self.subTest(mode=mode):
                self.root /= mode
                self.root.mkdir()
                first = self.add_image("A/a.png")
                second = self.add_image("B/b.png")
                self.output = self.base / f"Reviewed-{mode}"
                initial = self.open()
                first_id = initial["image"]["id"]
                self.manager.configure(self.sid, self.output, mode, False)
                self.decide("Accepted")
                self.decide("Rejected")
                result = self.manager.replay(self.sid, "undo")
                self.assertEqual(result["image"]["path"], "B/b.png")
                self.assertEqual(result["image"]["status"], "Pending")
                self.assertFalse((self.output / "Rejected/B/b.png").exists())
                result = self.manager.replay(self.sid, "undo")
                self.assertEqual(result["image"]["id"], first_id)
                self.assertEqual(result["image"]["status"], "Pending")
                self.assertFalse((self.output / "Accepted/A/a.png").exists())
                self.assertTrue(first.exists() and second.exists())
                result = self.manager.replay(self.sid, "redo")
                self.assertEqual(result["image"]["status"], "Accepted")
                result = self.manager.replay(self.sid, "redo")
                self.assertEqual(result["image"]["status"], "Rejected")
                self.assertTrue((self.output / "Accepted/A/a.png").exists())
                self.assertTrue((self.output / "Rejected/B/b.png").exists())
                self.assertEqual(first.exists(), mode == "copy")
                self.assertEqual(second.exists(), mode == "copy")

    def test_change_decision_and_skip_a_moved_image(self):
        source = self.add_image("class/a.png")
        initial = self.open()
        image_id = initial["image"]["id"]
        self.manager.configure(self.sid, self.output, "move", False)
        self.decide("Accepted")
        self.view("Accepted", image_id)
        self.decide("Rejected")
        self.assertFalse((self.output / "Accepted/class/a.png").exists())
        self.assertTrue((self.output / "Rejected/class/a.png").exists())
        self.view("Rejected")
        self.decide("Skipped")
        self.assertTrue(source.exists())
        self.assertFalse((self.output / "Rejected/class/a.png").exists())
        self.assertEqual(self.view("Skipped")["image"]["id"], image_id)
        self.assertEqual(self.manager.replay(self.sid, "undo")["image"]["status"], "Rejected")
        self.assertFalse(source.exists())
        self.assertEqual(self.manager.replay(self.sid, "undo")["image"]["status"], "Accepted")
        self.assertFalse((self.output / "Rejected/class/a.png").exists())

    def test_change_copy_decision_after_switching_to_move(self):
        source = self.add_image("a.png")
        self.open()
        self.decide("Accepted")
        self.manager.configure(self.sid, self.output, "move", False)
        self.view("Accepted")
        self.decide("Rejected")
        self.assertFalse(source.exists())
        self.manager.replay(self.sid, "undo")
        self.assertTrue(source.exists())
        self.assertTrue((self.output / "Accepted/a.png").exists())
        self.manager.replay(self.sid, "redo")
        self.assertFalse(source.exists())
        self.assertTrue((self.output / "Rejected/a.png").exists())

    def test_new_decision_discards_redo(self):
        self.add_image("a.png")
        self.open()
        self.decide("Accepted")
        self.manager.replay(self.sid, "undo")
        result = self.decide("Skipped")
        self.assertFalse(result["redo"])
        self.assertEqual(self.view("Skipped")["image"]["status"], "Skipped")
