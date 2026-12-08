import os
import secrets
import stat
import time
from pathlib import Path

from .config import EXTENSIONS, MARKER, MARKER_TEXT


def marked_output(path: Path) -> bool:
    try:
        marker = path / MARKER
        if marker.is_symlink() or not marker.is_file():
            return False
        with marker.open(encoding="utf-8") as handle:
            return handle.read(len(MARKER_TEXT) + 1) == MARKER_TEXT
    except (OSError, UnicodeError):
        return False


def images_in(root: Path, excluded: set[Path], warning):
    def on_error(error):
        warning(str(error))

    for folder, dirs, files in os.walk(root, followlinks=False, onerror=on_error):
        current = Path(folder)
        if current in excluded or marked_output(current):
            dirs.clear()
            continue
        safe_dirs = []
        for name in dirs:
            path = current / name
            try:
                info = path.lstat()
            except OSError as error:
                warning(str(error))
                continue
            if stat.S_ISLNK(info.st_mode):
                continue
            if getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                continue
            safe_dirs.append(name)
        dirs[:] = safe_dirs
        for name in files:
            path = current / name
            if path.suffix.lower() not in EXTENSIONS:
                continue
            try:
                if path.is_symlink() or not path.is_file():
                    continue
                info = path.stat()
            except OSError as error:
                warning(str(error))
                continue
            relative = path.relative_to(root)
            class_name = "" if relative.parent == Path(".") else relative.parent.as_posix()
            yield (relative.as_posix(), relative.as_posix().casefold(), class_name,
                   secrets.randbits(63), info.st_size, info.st_mtime_ns)


def scan(db, session, progress):
    root = Path(session["root"])
    excluded = {Path(row[0]) for row in db.execute("SELECT output FROM sessions")}
    if root in excluded or marked_output(root):
        raise ValueError("This folder is marked as review output. Choose the original dataset.")
    if not root.is_dir():
        raise FileNotFoundError(f"The dataset folder is unavailable: {root}")

    warnings = []
    warning_count = 0

    def warn(message):
        nonlocal warning_count
        warning_count += 1
        if len(warnings) < 4:
            warnings.append(message)

    progress("Scanning dataset folders…")
    start = time.monotonic()
    count = 0
    with db:
        db.execute("DROP TABLE IF EXISTS temp.scan_paths")
        db.execute("CREATE TEMP TABLE scan_paths(path TEXT PRIMARY KEY) WITHOUT ROWID")
        batch = []

        def flush():
            db.executemany("INSERT INTO scan_paths VALUES (?)", ((row[0],) for row in batch))
            db.executemany(
                """INSERT INTO images(session_id, path, sort_path, class_name, random_key, size, mtime_ns)
                   VALUES (?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(session_id, path) DO UPDATE SET
                     source_present=1,
                     width=CASE WHEN images.size=excluded.size AND images.mtime_ns=excluded.mtime_ns
                                THEN images.width END,
                     height=CASE WHEN images.size=excluded.size AND images.mtime_ns=excluded.mtime_ns
                                 THEN images.height END,
                     size=excluded.size, mtime_ns=excluded.mtime_ns
                   WHERE images.source_present=0 OR images.size<>excluded.size
                         OR images.mtime_ns<>excluded.mtime_ns""",
                ((session["id"], *row) for row in batch),
            )
            batch.clear()

        for item in images_in(root, excluded, warn):
            batch.append(item)
            count += 1
            if len(batch) == 1024:
                flush()
                if time.monotonic() - start > 0.25:
                    progress(f"Scanning • {count:,} images found")
                    start = time.monotonic()
        flush()
        db.execute(
            """UPDATE images SET source_present=0 WHERE session_id=? AND source_present=1
               AND NOT EXISTS (SELECT 1 FROM scan_paths WHERE path=images.path)""",
            (session["id"],),
        )
        db.execute("DROP TABLE scan_paths")
    return warning_count, warnings
