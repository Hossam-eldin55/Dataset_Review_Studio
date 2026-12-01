import hashlib
import json
import os
import shutil
import stat
from pathlib import Path
from uuid import uuid4

from .config import MARKER, MARKER_TEXT, OUTPUT_STATUSES


class FileSafetyError(OSError):
    """A potentially unsafe operation was stopped."""


def safe_path(root: Path, relative: str) -> Path:
    child = Path(relative)
    if not child.parts or child.anchor or ".." in child.parts:
        raise FileSafetyError(f"Invalid relative path: {relative}")
    path = root / child
    check_path(path)
    return path


def check_path(path: Path):
    if path.resolve() != path or path.is_symlink():
        raise FileSafetyError(f"Symbolic or redirected path: {path}")


def exists(path: Path) -> bool:
    return os.path.lexists(path)


def media_path(session, image) -> Path:
    if image["op_mode"] == "move" and image["destination"]:
        return safe_path(Path(session["output"]), image["destination"])
    original = safe_path(Path(session["root"]), image["path"])
    if not exists(original) and image["destination"]:
        return safe_path(Path(session["output"]), image["destination"])
    return original


def sync_dir(path: Path):
    if os.name != "nt":
        fd = os.open(path, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def ensure_dir(path: Path):
    check_path(path)
    if not path.is_dir():
        ensure_dir(path.parent)
        path.mkdir(exist_ok=True)
        sync_dir(path.parent)
    check_path(path)


def prepare_output(root: Path):
    ensure_dir(root)
    path = safe_path(root, MARKER)
    try:
        with path.open("x", encoding="utf-8", newline="\n") as handle:
            handle.write(MARKER_TEXT)
            handle.flush()
            os.fsync(handle.fileno())
        sync_dir(root)
    except FileExistsError:
        if not path.is_file() or path.read_text(encoding="utf-8") != MARKER_TEXT:
            raise FileSafetyError(f"The output marker is occupied: {path}")


def file_id(info):
    return [info.st_dev, info.st_ino]


def file_version(info):
    return [*file_id(info), info.st_size, info.st_mtime_ns]


def fingerprint(path: Path):
    check_path(path)
    if not stat.S_ISREG(path.stat().st_mode):
        raise FileSafetyError(f"Expected a regular file: {path}")
    with path.open("rb") as handle:
        before = file_version(os.fstat(handle.fileno()))
        digest = hashlib.file_digest(handle, "sha256").hexdigest()
        if before != file_version(os.fstat(handle.fileno())) or before != file_version(path.stat()):
            raise FileSafetyError(f"File changed while it was being read: {path}")
    return [*before, digest]


def verified(path, identity):
    if not identity or fingerprint(path) != identity:
        raise FileSafetyError(f"File changed outside the studio: {path}")


def free_destination(output: Path, status: str, relative: str, preferred: str | None) -> Path:
    base = safe_path(output, str(Path(status) / relative))
    if preferred:
        previous = safe_path(output, preferred)
        if previous.parent == base.parent and not exists(previous):
            return previous
    candidate = base
    number = 2
    while exists(candidate):
        candidate = base.with_name(f"{base.stem} ({number}){base.suffix}")
        number += 1
    return candidate


def build_plan(session, image, target):
    root = Path(session["root"])
    output = Path(session["output"])
    original = safe_path(root, image["path"])
    before_dest = image["destination"]
    previous = safe_path(output, before_dest) if before_dest else None
    old_move = image["op_mode"] == "move"
    new_move = target["op_mode"] == "move"
    store = target["status"] in OUTPUT_STATUSES
    source = previous if old_move else original
    copies = []
    retire = []

    if previous is not None:
        identity = json.loads(image["identity"])
        verified(previous, identity)
        retire.append({"path": str(previous), "identity": identity})

    source_identity = None
    if store or old_move or previous:
        source_identity = retire[0]["identity"] if old_move else fingerprint(source)
        if not old_move and source_identity[2:4] != [image["size"], image["mtime_ns"]]:
            raise FileSafetyError(f"The source changed since the last scan. Rescan before reviewing: {source}")
        if previous and not old_move and source_identity[-1] != retire[0]["identity"][-1]:
            raise FileSafetyError(f"The source no longer matches the reviewed copy: {source}")

    def add_copy(path):
        if exists(path):
            raise FileSafetyError(f"Restore location is occupied: {path}")
        stage = path.parent / f".drs-stage-{uuid4().hex}"
        copies.append({"path": str(path), "stage": str(stage), "stage_id": None, "identity": None})

    if old_move and not new_move:
        add_copy(original)
    if store:
        prepare_output(output)
        destination = free_destination(output, target["status"], image["path"], target["destination"])
        add_copy(destination)
        target["destination"] = destination.relative_to(output).as_posix()
    if new_move and not old_move:
        retire.append({"path": str(original), "identity": source_identity})

    return {
        "target": target, "copies": copies, "retire": retire, "source": str(source),
        "source_identity": source_identity, "phase": "staging",
        "original": str(original), "output": str(output),
    }


def save_plan(db, session_id, plan):
    with db:
        db.execute(
            """INSERT INTO journal VALUES (?, ?)
               ON CONFLICT(session_id) DO UPDATE SET plan=excluded.plan""",
            (session_id, json.dumps(plan)),
        )


def stage_files(db, session_id, plan):
    if not plan["copies"]:
        return
    source = Path(plan["source"])
    check_path(source)
    expected = plan["source_identity"]
    for item in plan["copies"]:
        stage = Path(item["stage"])
        ensure_dir(stage.parent)
        with stage.open("xb") as writer:
            item["stage_id"] = file_id(os.fstat(writer.fileno()))
            save_plan(db, session_id, plan)
            with source.open("rb") as reader:
                if file_version(os.fstat(reader.fileno())) != expected[:-1]:
                    raise FileSafetyError(f"Source changed during the transfer: {source}")
                shutil.copyfileobj(reader, writer, length=1024 * 1024)
            writer.flush()
            os.fsync(writer.fileno())
        os.utime(stage, ns=(source.stat().st_atime_ns, expected[3]))
        identity = fingerprint(stage)
        if identity[-1] != expected[-1]:
            raise FileSafetyError(f"The staged copy failed verification: {stage}")
        with stage.open("r+b") as handle:
            os.fsync(handle.fileno())
        sync_dir(stage.parent)
        item["identity"] = identity
        save_plan(db, session_id, plan)


def publish_files(plan):
    for item in plan["copies"]:
        path, stage = Path(item["path"]), Path(item["stage"])
        check_path(path)
        if exists(path):
            verified(path, item["identity"])
        else:
            verified(stage, item["identity"])
            if os.name == "nt":
                # Windows rename fails when the destination already exists, including on exFAT.
                os.rename(stage, path)
            else:
                # The stage is on the destination volume. link publishes without replacing.
                os.link(stage, path)
            sync_dir(path.parent)
        verified(path, item["identity"])


def finish_files(db, session_id, plan):
    if plan["phase"] == "prepared":
        for item in plan["retire"]:
            verified(Path(item["path"]), item["identity"])
        publish_files(plan)
        plan["phase"] = "retiring"
        save_plan(db, session_id, plan)

    for item in plan["copies"]:
        verified(Path(item["path"]), item["identity"])
    if plan["retire"] and not plan["copies"]:
        verified(Path(plan["source"]), plan["source_identity"])
    for item in plan["retire"]:
        path = Path(item["path"])
        check_path(path)
        if exists(path):
            verified(path, item["identity"])
            path.unlink()
        sync_dir(path.parent)


def clean_stages(plan):
    for item in plan["copies"]:
        stage = Path(item["stage"])
        check_path(stage)
        if item["stage_id"] and exists(stage):
            if file_id(stage.stat()) != item["stage_id"]:
                raise FileSafetyError(f"Staging file was replaced: {stage}")
            stage.unlink()
            sync_dir(stage.parent)


def rollback(db, session_id, plan):
    # Rollback is only valid before there has been any attempt to retire a source.
    if plan["phase"] == "prepared":
        for item in plan["copies"]:
            path = Path(item["path"])
            check_path(path)
            if exists(path) and file_id(path.stat()) == item["identity"][:2]:
                verified(path, item["identity"])
                path.unlink()
                sync_dir(path.parent)
    clean_stages(plan)
    with db:
        db.execute("DELETE FROM journal WHERE session_id=?", (session_id,))


def save_and_stage(db, session_id, plan):
    save_plan(db, session_id, plan)
    try:
        stage_files(db, session_id, plan)
    except OSError:
        rollback(db, session_id, plan)
        raise
    plan["phase"] = "prepared"
    save_plan(db, session_id, plan)
