-- migrations/0001_init.sql
PRAGMA foreign_keys = ON;

-- Users (admin/reviewer)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, -- uuid
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email_normalized TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'reviewer')),
  password_hash TEXT NOT NULL,          -- base64
  password_salt TEXT NOT NULL,          -- base64
  password_iterations INTEGER NOT NULL CHECK (password_iterations >= 100000),
  password_alg TEXT NOT NULL DEFAULT 'pbkdf2_sha256',
  is_disabled INTEGER NOT NULL DEFAULT 0 CHECK (is_disabled IN (0,1)),
  created_at TEXT NOT NULL,             -- ISO8601 UTC
  updated_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_disabled ON users(is_disabled);

-- Sessions (opaque token hashed)
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,                  -- uuid
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,      -- sha256 hex/base64
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT,
  ip_hash TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_sessions_revoked_at ON sessions(revoked_at);

-- Login throttling (simple DB-backed counters)
CREATE TABLE IF NOT EXISTS login_throttle (
  key TEXT PRIMARY KEY,                 -- e.g. ip:<hash> or email:<norm>
  window_start TEXT NOT NULL,
  failure_count INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT
);

-- App metadata (setup flag / singleton settings)
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Datasets
CREATE TABLE IF NOT EXISTS datasets (
  id TEXT PRIMARY KEY,                  -- uuid
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT,
  categories_json TEXT NOT NULL DEFAULT '[]', -- JSON array of {id,name,color}
  default_portion_size INTEGER NOT NULL DEFAULT 1000 CHECK (default_portion_size > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Portions (fixed-size deterministic batches)
CREATE TABLE IF NOT EXISTS portions (
  id TEXT PRIMARY KEY,                  -- uuid
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  start_index INTEGER NOT NULL CHECK (start_index >= 0), -- 0-based in global sorted list
  end_index INTEGER NOT NULL CHECK (end_index >= start_index), -- inclusive
  image_count INTEGER NOT NULL DEFAULT 0 CHECK (image_count >= 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(dataset_id, ordinal),
  UNIQUE(dataset_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_portions_dataset_ordinal ON portions(dataset_id, ordinal);

-- Portion members (reviewer assignments; admin can edit all regardless)
CREATE TABLE IF NOT EXISTS portion_members (
  portion_id TEXT NOT NULL REFERENCES portions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (portion_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_portion_members_user_id ON portion_members(user_id);

-- Images
CREATE TABLE IF NOT EXISTS images (
  id TEXT PRIMARY KEY,                  -- uuid
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  portion_id TEXT REFERENCES portions(id) ON DELETE SET NULL,
  image_key TEXT NOT NULL,              -- stable logical key, e.g. relative path
  image_url TEXT NOT NULL,              -- direct public R2 URL (globally unique; status-update key)
  thumb_url TEXT,
  r2_original_key TEXT NOT NULL,
  r2_thumb_key TEXT,
  r2_label_key TEXT,                    -- optional raw label provenance
  source_relative_path TEXT NOT NULL,   -- original relative path from import source
  filename TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  bytes INTEGER,
  mime_type TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','skipped')),
  labels_json TEXT NOT NULL DEFAULT '{"format":"normalized_v1","boxes":[]}',
  imported_labels_json TEXT NOT NULL DEFAULT '{"format":"normalized_v1","boxes":[]}',
  labels_version INTEGER NOT NULL DEFAULT 1 CHECK (labels_version >= 1),
  labels_source TEXT NOT NULL DEFAULT 'unknown' CHECK (labels_source IN ('yolo','coco','unknown')),
  labels_edited_at TEXT,
  labels_edited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1), -- optimistic concurrency for image row
  last_reviewed_at TEXT,
  last_reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(dataset_id, image_key),
  UNIQUE(image_url)
);
CREATE INDEX IF NOT EXISTS idx_images_dataset_portion ON images(dataset_id, portion_id);
CREATE INDEX IF NOT EXISTS idx_images_dataset_status ON images(dataset_id, status);
CREATE INDEX IF NOT EXISTS idx_images_dataset_portion_status ON images(dataset_id, portion_id, status);
CREATE INDEX IF NOT EXISTS idx_images_dataset_status_updated ON images(dataset_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_images_dataset_portion_status_updated ON images(dataset_id, portion_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_images_last_reviewed_at ON images(dataset_id, last_reviewed_at DESC);
CREATE INDEX IF NOT EXISTS idx_images_updated_at ON images(dataset_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_images_filename ON images(dataset_id, filename);
-- image_url is globally unique above; its UNIQUE constraint already provides the lookup index.

-- Review events (append-only audit)
CREATE TABLE IF NOT EXISTS review_events (
  id TEXT PRIMARY KEY,                  -- uuid
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  image_id TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  from_status TEXT NOT NULL CHECK (from_status IN ('pending','accepted','rejected','skipped')),
  to_status TEXT NOT NULL CHECK (to_status IN ('pending','accepted','rejected','skipped')),
  created_at TEXT NOT NULL,
  note TEXT,
  CHECK (from_status <> to_status)
);
CREATE INDEX IF NOT EXISTS idx_review_events_image_created ON review_events(image_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_review_events_dataset_created ON review_events(dataset_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_review_events_user_created ON review_events(user_id, created_at DESC);

-- Label events (append-only audit)
CREATE TABLE IF NOT EXISTS label_events (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  image_id TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (action IN ('save','reset','import')),
  from_labels_version INTEGER NOT NULL,
  to_labels_version INTEGER NOT NULL,
  box_count_before INTEGER NOT NULL,
  box_count_after INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  summary_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_label_events_image_created ON label_events(image_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_label_events_dataset_created ON label_events(dataset_id, created_at DESC);

-- Trigger: forbid accepted/rejected -> pending at DB level
CREATE TRIGGER IF NOT EXISTS trg_images_no_reset_to_pending
BEFORE UPDATE OF status ON images
FOR EACH ROW
WHEN OLD.status IN ('accepted','rejected') AND NEW.status = 'pending'
BEGIN
  SELECT RAISE(ABORT, 'STATUS_RESET_FORBIDDEN');
END;

-- Trigger: skipped images may only return to pending at DB level
CREATE TRIGGER IF NOT EXISTS trg_images_skipped_exit_requires_pending
BEFORE UPDATE OF status ON images
FOR EACH ROW
WHEN OLD.status = 'skipped' AND NEW.status IN ('accepted','rejected')
BEGIN
  SELECT RAISE(ABORT, 'SKIPPED_TRANSITION_FORBIDDEN');
END;

-- Trigger: keep updated_at/version discipline (optional safety; app still sets explicitly)
CREATE TRIGGER IF NOT EXISTS trg_images_status_change_requires_version_bump
BEFORE UPDATE OF status ON images
FOR EACH ROW
WHEN OLD.status <> NEW.status AND NEW.version <= OLD.version
BEGIN
  SELECT RAISE(ABORT, 'VERSION_BUMP_REQUIRED');
END;

-- Trigger: forbid review_events that attempt reset-to-pending (defense in depth)
CREATE TRIGGER IF NOT EXISTS trg_review_events_no_reset_to_pending
BEFORE INSERT ON review_events
FOR EACH ROW
WHEN NEW.from_status IN ('accepted','rejected') AND NEW.to_status = 'pending'
BEGIN
  SELECT RAISE(ABORT, 'STATUS_RESET_FORBIDDEN');
END;

-- Trigger: forbid review_events that skip directly to accepted/rejected (defense in depth)
CREATE TRIGGER IF NOT EXISTS trg_review_events_skipped_exit_requires_pending
BEFORE INSERT ON review_events
FOR EACH ROW
WHEN NEW.from_status = 'skipped' AND NEW.to_status IN ('accepted','rejected')
BEGIN
  SELECT RAISE(ABORT, 'SKIPPED_TRANSITION_FORBIDDEN');
END;
