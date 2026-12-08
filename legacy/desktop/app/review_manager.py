import csv
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile

from . import dataset_manager, file_manager, history_manager
from .config import OUTPUT_STATUSES, STATUSES, is_within, validated_paths
from .database import connect

STATE_FIELDS = ("status", "destination", "op_mode", "decided_at")


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


class ReviewManager:
    def __init__(self, db_path: Path):
        self.db = connect(db_path)

    def close(self):
        self.db.close()

    def sessions(self):
        return [dict(row) for row in self.db.execute(
            "SELECT id, root, output, opened_at FROM sessions ORDER BY opened_at DESC, id DESC")]

    def session(self, session_id):
        row = self.db.execute("SELECT * FROM sessions WHERE id=?", (session_id,)).fetchone()
        if row is None:
            raise ValueError("That session does not exist.")
        return dict(row)

    def image(self, session_id, image_id):
        row = self.db.execute("SELECT * FROM images WHERE session_id=? AND id=?",
                              (session_id, image_id)).fetchone()
        return dict(row) if row else None

    def open(self, root: Path, output: Path, progress=lambda _: None):
        root, output = validated_paths(root, output)
        if any(dataset_manager.marked_output(path) for path in (root, *root.parents)):
            raise ValueError("Choose the original dataset, outside the review output folders.")
        for saved in self.sessions():
            if is_within(root, Path(saved["output"])):
                raise ValueError("Choose the original dataset, outside the review output folders.")
        row = self.db.execute("SELECT id FROM sessions WHERE root=?", (str(root),)).fetchone()
        if row:
            return self.resume(row["id"], progress)
        with self.db:
            session_id = self.db.execute(
                "INSERT INTO sessions(root, output, opened_at) VALUES (?, ?, ?)",
                (str(root), str(output), now()),
            ).lastrowid
        return self.resume(session_id, progress)

    def resume(self, session_id, progress=lambda _: None):
        warning = ""
        try:
            self.recover(session_id)
        except (OSError, ValueError) as error:
            warning = f"Recovery needs attention. {error} Resolve the file conflict, then rescan."
        session = self.session(session_id)
        if not warning:
            try:
                count, messages = dataset_manager.scan(self.db, session, progress)
                if count:
                    warning = f"{count:,} paths could not be read. " + " · ".join(messages)
            except (OSError, ValueError) as error:
                warning = str(error)
        with self.db:
            current = self.image(session_id, session["current"])
            if current is None:
                current = self.neighbor(session)
            self.db.execute("UPDATE sessions SET opened_at=?, current=? WHERE id=?",
                            (now(), current["id"] if current else None, session_id))
        return self.snapshot(session_id, warning)

    def neighbor(self, session, pivot=None, direction=1):
        conditions = ["session_id=?"]
        values = [session["id"]]
        if session["class_name"] is not None:
            conditions.append("class_name=?")
            values.append(session["class_name"])
        if session["filter"] != "All":
            conditions.append("status=?")
            values.append(session["filter"])
        field = "random_key" if session["random"] else "sort_path"
        if pivot is not None:
            operator = ">" if direction == 1 else "<"
            conditions.append(f"({field}, id) {operator} (?, ?)")
            values.extend((pivot[field], pivot["id"]))
        order = "ASC" if direction == 1 else "DESC"
        row = self.db.execute(
            f"""SELECT * FROM images WHERE {' AND '.join(conditions)}
                ORDER BY {field} {order}, id {order} LIMIT 1""", values).fetchone()
        return dict(row) if row else None

    def set_view(self, session_id, class_name, status, image_id=None):
        if status not in (*STATUSES, "All"):
            raise ValueError("Unknown review filter.")
        session = self.session(session_id)
        session.update(class_name=class_name, filter=status)
        current = self.image(session_id, image_id) if image_id is not None else self.neighbor(session)
        with self.db:
            self.db.execute("UPDATE sessions SET class_name=?, filter=?, current=? WHERE id=?",
                            (class_name, status, current["id"] if current else None, session_id))
        return self.snapshot(session_id)

    def navigate(self, session_id, direction):
        session = self.session(session_id)
        current = self.image(session_id, session["current"])
        target = self.neighbor(session, current, direction) if current else self.neighbor(session, direction=direction)
        if direction == 1 and current and not target:
            first = self.neighbor(session)
            if first and first["id"] != current["id"]:
                target = first
        if target:
            with self.db:
                self.db.execute("UPDATE sessions SET current=? WHERE id=?", (target["id"], session_id))
        return self.snapshot(session_id)

    def snapshot(self, session_id, warning=""):
        session = self.session(session_id)
        current = self.image(session_id, session["current"])
        next_image = self.neighbor(session, current)
        if current and next_image is None:
            first = self.neighbor(session)
            if first and first["id"] != current["id"]:
                next_image = first
        prev_image = self.neighbor(session, current, -1) if current else None
        classes = {}
        for row in self.db.execute("SELECT * FROM counts WHERE session_id=?", (session_id,)):
            classes.setdefault(row["class_name"], dict.fromkeys(STATUSES, 0))[row["status"]] = row["amount"]
        pending_op = self.db.execute("SELECT 1 FROM journal WHERE session_id=?", (session_id,)).fetchone()
        return {
            "session": session, "image": current, "next": next_image, "prev": prev_image,
            "classes": classes, "warning": warning, "needs_recovery": pending_op is not None,
            "undo": session["history_cursor"] > 0,
            "redo": history_manager.entry(self.db, session_id, session["history_cursor"] + 1) is not None,
        }

    def configure(self, session_id, output: Path, mode, randomized):
        session = self.session(session_id)
        _, output = validated_paths(Path(session["root"]), output)
        if mode not in ("copy", "move"):
            raise ValueError("Choose Copy or Move.")
        if str(output) != session["output"]:
            has_outputs = self.db.execute("SELECT 1 FROM images WHERE session_id=? AND destination IS NOT NULL LIMIT 1",
                                          (session_id,)).fetchone()
            if has_outputs or self.snapshot(session_id)["needs_recovery"]:
                raise ValueError("The output folder is fixed while this session has active output files.")
        with self.db:
            self.db.execute("UPDATE sessions SET output=?, mode=?, random=? WHERE id=?",
                            (str(output), mode, int(randomized), session_id))
        return self.snapshot(session_id)

    def decide(self, session_id, image_id, status):
        if status not in STATUSES[1:]:
            raise ValueError("Choose Accept, Reject, or Skip.")
        session = self.session(session_id)
        image = self.image(session_id, image_id)
        if not image or session["current"] != image_id:
            raise ValueError("The displayed image changed. Try the decision again.")
        if image["status"] == status:
            next_image = self.neighbor(session, image)
            if not next_image:
                first = self.neighbor(session)
                if first and first["id"] != image_id:
                    next_image = first
            if next_image:
                with self.db:
                    self.db.execute("UPDATE sessions SET current=? WHERE id=?", (next_image["id"], session_id))
            return self.snapshot(session_id)
        mode = session["mode"] if status in OUTPUT_STATUSES else None
        target = dict(status=status, destination=None, op_mode=mode, decided_at=now())
        return self.apply(session, image, target, "new", session["history_cursor"] + 1)

    def replay(self, session_id, kind):
        if kind not in ("undo", "redo"):
            raise ValueError("Unknown history action.")
        session = self.session(session_id)
        seq = session["history_cursor"] + (kind == "redo")
        entry = history_manager.entry(self.db, session_id, seq)
        if entry is None:
            return self.snapshot(session_id)
        image = self.image(session_id, entry["image_id"])
        target = json.loads(entry["before_state" if kind == "undo" else "after_state"])
        return self.apply(session, image, target, kind, seq)

    def apply(self, session, image, target, kind, seq):
        session_id = session["id"]
        if self.db.execute("SELECT 1 FROM journal WHERE session_id=?", (session_id,)).fetchone():
            raise file_manager.FileSafetyError("Rescan to finish recovery before making another decision.")
        if target["status"] in OUTPUT_STATUSES:
            existing = self.db.execute(
                "SELECT 1 FROM images WHERE session_id=? AND destination IS NOT NULL LIMIT 1", (session_id,),
            ).fetchone()
            if existing and not dataset_manager.marked_output(Path(session["output"])):
                raise file_manager.FileSafetyError(
                    f"The session's output folder is unavailable or has lost its marker: {session['output']}"
                )
        plan = file_manager.build_plan(session, image, target)
        plan.update(image_id=image["id"], before={key: image[key] for key in STATE_FIELDS}, kind=kind, seq=seq)
        if plan["copies"] or plan["retire"]:
            file_manager.save_and_stage(self.db, session_id, plan)
            try:
                file_manager.finish_files(self.db, session_id, plan)
            except OSError:
                if plan["phase"] == "prepared":
                    file_manager.rollback(self.db, session_id, plan)
                raise
        self.finish_decision(session_id, plan)
        return self.snapshot(session_id)

    def finish_decision(self, session_id, plan):
        target = plan["target"]
        identity = None
        if target["destination"]:
            output_path = file_manager.safe_path(Path(plan["output"]), target["destination"])
            identity = next(item["identity"] for item in plan["copies"] if item["path"] == str(output_path))
        image = self.image(session_id, plan["image_id"])
        original = Path(plan["original"])
        present = original.is_file()
        restored = any(item["path"] == str(original) for item in plan["copies"])
        session = self.session(session_id)
        with self.db:
            self.db.execute(
                """UPDATE images SET status=?, destination=?, op_mode=?, decided_at=?, identity=?,
                   source_present=? WHERE id=?""",
                (*(target[field] for field in STATE_FIELDS), json.dumps(identity) if identity else None,
                 int(present), image["id"]),
            )
            if restored and present:
                original_stat = original.stat()
                self.db.execute("UPDATE images SET size=?, mtime_ns=? WHERE id=?",
                                (original_stat.st_size, original_stat.st_mtime_ns, image["id"]))
            history_manager.commit(self.db, session_id, plan, target)
            self.db.execute("INSERT INTO audit(session_id, image_id, kind, status, recorded_at) VALUES (?, ?, ?, ?, ?)",
                            (session_id, image["id"], plan["kind"], target["status"], now()))
            if plan["kind"] in ("undo", "redo"):
                # Keep the affected image visible even if the prior filter excludes it.
                cls = session["class_name"]
                scope = cls if cls in (None, image["class_name"]) else image["class_name"]
                status = session["filter"]
                if status not in ("All", target["status"]):
                    status = "All"
                self.db.execute("UPDATE sessions SET class_name=?, filter=?, current=? WHERE id=?",
                                (scope, status, image["id"], session_id))
            elif image["status"] == "Pending" and not self.db.execute(
                "SELECT 1 FROM counts WHERE session_id=? AND status='Pending' AND amount>0 LIMIT 1",
                (session_id,),
            ).fetchone():
                self.db.execute(
                    "UPDATE sessions SET class_name=NULL, filter='Pending', current=NULL WHERE id=?",
                    (session_id,),
                )
            else:
                following = self.neighbor(session, image)
                if following is None:
                    fallback = self.neighbor(session)
                    if fallback and fallback["id"] != image["id"]:
                        following = fallback
                self.db.execute("UPDATE sessions SET current=? WHERE id=?",
                                (following["id"] if following else None, session_id))
            if plan["copies"] or plan["retire"]:
                plan["phase"] = "cleanup"
                self.db.execute("UPDATE journal SET plan=? WHERE session_id=?", (json.dumps(plan), session_id))
        if plan["phase"] == "cleanup":
            self.recover(session_id)

    def recover(self, session_id):
        row = self.db.execute("SELECT plan FROM journal WHERE session_id=?", (session_id,)).fetchone()
        if not row:
            return
        plan = json.loads(row["plan"])
        if plan["phase"] == "staging":
            file_manager.rollback(self.db, session_id, plan)
        elif plan["phase"] == "cleanup":
            file_manager.clean_stages(plan)
            with self.db:
                self.db.execute("DELETE FROM journal WHERE session_id=?", (session_id,))
        else:
            try:
                file_manager.finish_files(self.db, session_id, plan)
            except OSError:
                if plan["phase"] == "prepared":
                    file_manager.rollback(self.db, session_id, plan)
                    return
                raise
            self.finish_decision(session_id, plan)

    def metadata(self, session_id, image_id, width, height, size, mtime_ns):
        with self.db:
            self.db.execute(
                """UPDATE images SET width=?, height=? WHERE id=? AND session_id=?
                   AND width IS NULL AND size=? AND mtime_ns=?""",
                (width, height, image_id, session_id, size, mtime_ns),
            )

    def history_page(self, session_id, cursor=None, limit=40):
        params = [session_id]
        clause = ""
        if cursor is not None:
            clause = "AND audit.id < ?"
            params.append(cursor)
        rows = self.db.execute(
            f"""SELECT images.*, audit.id AS event_id, audit.kind AS event_kind,
                       audit.status AS event_status, audit.recorded_at AS event_time
                FROM audit JOIN images ON images.id=audit.image_id
                WHERE audit.session_id=? {clause}
                ORDER BY audit.id DESC LIMIT ?""", (*params, limit + 1),
        )
        page = [dict(row) for row in rows]
        return page[:limit], len(page) > limit

    def export(self, session_id, path: Path):
        session = self.session(session_id)
        temporary = None
        try:
            with NamedTemporaryFile("w", encoding="utf-8-sig", newline="", dir=path.parent,
                                    prefix=".drs-report-", delete=False) as handle:
                temporary = Path(handle.name)
                writer = csv.writer(handle)
                writer.writerow(("Filename", "Relative path", "Class", "Review status", "Decision time",
                                 "Final destination"))
                rows = self.db.execute(
                    "SELECT * FROM images WHERE session_id=? ORDER BY sort_path, id", (session_id,))
                for row in rows:
                    destination = str(Path(session["output"]) / row["destination"]) if row["destination"] else ""
                    writer.writerow(csv_cell(value) for value in
                                    (Path(row["path"]).name, row["path"], row["class_name"], row["status"],
                                     row["decided_at"] or "", destination))
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temporary, path)
        finally:
            if temporary and temporary.exists():
                temporary.unlink()


def csv_cell(value):
    # Prevent a spreadsheet from interpreting user-controlled paths as formulas.
    if value.lstrip().startswith(("=", "+", "-", "@")) or value.startswith(("\t", "\r", "\n")):
        return "'" + value
    return value
