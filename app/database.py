import sqlite3
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY,
    root TEXT NOT NULL UNIQUE,
    output TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'copy' CHECK(mode IN ('copy', 'move')),
    random INTEGER NOT NULL DEFAULT 0,
    class_name TEXT,
    filter TEXT NOT NULL DEFAULT 'Pending',
    current INTEGER,
    history_cursor INTEGER NOT NULL DEFAULT 0,
    opened_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS images (
    id INTEGER PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES sessions(id),
    path TEXT NOT NULL,
    sort_path TEXT NOT NULL,
    class_name TEXT NOT NULL,
    random_key INTEGER NOT NULL,
    size INTEGER NOT NULL,
    mtime_ns INTEGER NOT NULL,
    width INTEGER,
    height INTEGER,
    source_present INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'Pending',
    destination TEXT,
    identity TEXT,
    op_mode TEXT,
    decided_at TEXT,
    UNIQUE(session_id, path)
);
CREATE INDEX IF NOT EXISTS image_sort ON images(session_id, sort_path, id);
CREATE INDEX IF NOT EXISTS image_random ON images(session_id, random_key, id);
CREATE INDEX IF NOT EXISTS image_status_sort ON images(session_id, status, sort_path, id);
CREATE INDEX IF NOT EXISTS image_status_random ON images(session_id, status, random_key, id);
CREATE INDEX IF NOT EXISTS image_class_sort ON images(session_id, class_name, sort_path, id);
CREATE INDEX IF NOT EXISTS image_class_random ON images(session_id, class_name, random_key, id);
CREATE INDEX IF NOT EXISTS image_class_status_sort
    ON images(session_id, class_name, status, sort_path, id);
CREATE INDEX IF NOT EXISTS image_class_status_random
    ON images(session_id, class_name, status, random_key, id);
CREATE INDEX IF NOT EXISTS active_outputs ON images(session_id) WHERE destination IS NOT NULL;
CREATE TABLE IF NOT EXISTS counts (
    session_id INTEGER NOT NULL,
    class_name TEXT NOT NULL,
    status TEXT NOT NULL,
    amount INTEGER NOT NULL,
    PRIMARY KEY(session_id, class_name, status)
) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS count_insert AFTER INSERT ON images BEGIN
    INSERT INTO counts VALUES (NEW.session_id, NEW.class_name, NEW.status, 1)
    ON CONFLICT DO UPDATE SET amount = amount + 1;
END;
CREATE TRIGGER IF NOT EXISTS count_update AFTER UPDATE OF status ON images
WHEN OLD.status <> NEW.status BEGIN
    UPDATE counts SET amount = amount - 1
    WHERE session_id = OLD.session_id AND class_name = OLD.class_name AND status = OLD.status;
    INSERT INTO counts VALUES (NEW.session_id, NEW.class_name, NEW.status, 1)
    ON CONFLICT DO UPDATE SET amount = amount + 1;
END;
CREATE TABLE IF NOT EXISTS history (
    session_id INTEGER NOT NULL REFERENCES sessions(id),
    seq INTEGER NOT NULL,
    image_id INTEGER NOT NULL REFERENCES images(id),
    before_state TEXT NOT NULL,
    after_state TEXT NOT NULL,
    PRIMARY KEY(session_id, seq)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES sessions(id),
    image_id INTEGER NOT NULL REFERENCES images(id),
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    recorded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_session ON audit(session_id, id DESC);
CREATE TABLE IF NOT EXISTS journal (
    session_id INTEGER PRIMARY KEY REFERENCES sessions(id),
    plan TEXT NOT NULL
);
"""


def connect(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA synchronous=FULL")
    db.executescript(SCHEMA)
    return db
