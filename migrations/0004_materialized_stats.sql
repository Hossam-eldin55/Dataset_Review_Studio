-- Materialized status counters.
--
-- The list/stats endpoints used to run COUNT(*) over every image in the
-- dataset on each request. These rows keep the four status totals per dataset
-- and per portion, updated by triggers so every write path stays correct.
--
-- The triggers are deliberately narrow: inserts/deletes change one counter row
-- (dataset) plus one (portion); a status change touches one dataset row and one
-- portion row. That is 2 counter-row writes per review action instead of
-- re-scanning the whole dataset on every read.

CREATE TABLE IF NOT EXISTS dataset_stats (
  dataset_id TEXT PRIMARY KEY REFERENCES datasets(id) ON DELETE CASCADE,
  pending INTEGER NOT NULL DEFAULT 0 CHECK (pending >= 0),
  accepted INTEGER NOT NULL DEFAULT 0 CHECK (accepted >= 0),
  rejected INTEGER NOT NULL DEFAULT 0 CHECK (rejected >= 0),
  skipped INTEGER NOT NULL DEFAULT 0 CHECK (skipped >= 0)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS portion_stats (
  portion_id TEXT PRIMARY KEY REFERENCES portions(id) ON DELETE CASCADE,
  pending INTEGER NOT NULL DEFAULT 0 CHECK (pending >= 0),
  accepted INTEGER NOT NULL DEFAULT 0 CHECK (accepted >= 0),
  rejected INTEGER NOT NULL DEFAULT 0 CHECK (rejected >= 0),
  skipped INTEGER NOT NULL DEFAULT 0 CHECK (skipped >= 0)
) WITHOUT ROWID;

-- Backfill existing rows once. Idempotent if the migration is retried.
INSERT INTO dataset_stats (dataset_id, pending, accepted, rejected, skipped)
SELECT dataset_id,
  SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END),
  SUM(CASE WHEN status = 'accepted' THEN 1 ELSE 0 END),
  SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END),
  SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END)
FROM images
GROUP BY dataset_id
ON CONFLICT(dataset_id) DO UPDATE SET
  pending = excluded.pending,
  accepted = excluded.accepted,
  rejected = excluded.rejected,
  skipped = excluded.skipped;

INSERT INTO portion_stats (portion_id, pending, accepted, rejected, skipped)
SELECT portion_id,
  SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END),
  SUM(CASE WHEN status = 'accepted' THEN 1 ELSE 0 END),
  SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END),
  SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END)
FROM images
WHERE portion_id IS NOT NULL
GROUP BY portion_id
ON CONFLICT(portion_id) DO UPDATE SET
  pending = excluded.pending,
  accepted = excluded.accepted,
  rejected = excluded.rejected,
  skipped = excluded.skipped;

-- Dataset counters ---------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_stats_dataset_insert
AFTER INSERT ON images
BEGIN
  INSERT INTO dataset_stats (dataset_id, pending, accepted, rejected, skipped)
  VALUES (
    NEW.dataset_id,
    CASE WHEN NEW.status = 'pending' THEN 1 ELSE 0 END,
    CASE WHEN NEW.status = 'accepted' THEN 1 ELSE 0 END,
    CASE WHEN NEW.status = 'rejected' THEN 1 ELSE 0 END,
    CASE WHEN NEW.status = 'skipped' THEN 1 ELSE 0 END
  )
  ON CONFLICT(dataset_id) DO UPDATE SET
    pending = pending + CASE WHEN NEW.status = 'pending' THEN 1 ELSE 0 END,
    accepted = accepted + CASE WHEN NEW.status = 'accepted' THEN 1 ELSE 0 END,
    rejected = rejected + CASE WHEN NEW.status = 'rejected' THEN 1 ELSE 0 END,
    skipped = skipped + CASE WHEN NEW.status = 'skipped' THEN 1 ELSE 0 END;
END;

CREATE TRIGGER IF NOT EXISTS trg_stats_dataset_delete
AFTER DELETE ON images
BEGIN
  INSERT INTO dataset_stats (dataset_id, pending, accepted, rejected, skipped)
  VALUES (OLD.dataset_id, 0, 0, 0, 0)
  ON CONFLICT(dataset_id) DO UPDATE SET
    pending = MAX(pending - CASE WHEN OLD.status = 'pending' THEN 1 ELSE 0 END, 0),
    accepted = MAX(accepted - CASE WHEN OLD.status = 'accepted' THEN 1 ELSE 0 END, 0),
    rejected = MAX(rejected - CASE WHEN OLD.status = 'rejected' THEN 1 ELSE 0 END, 0),
    skipped = MAX(skipped - CASE WHEN OLD.status = 'skipped' THEN 1 ELSE 0 END, 0);
END;

CREATE TRIGGER IF NOT EXISTS trg_stats_dataset_status_update
AFTER UPDATE OF status ON images
WHEN OLD.status <> NEW.status
BEGIN
  INSERT INTO dataset_stats (dataset_id, pending, accepted, rejected, skipped)
  VALUES (OLD.dataset_id, 0, 0, 0, 0)
  ON CONFLICT(dataset_id) DO UPDATE SET
    pending = MAX(pending
      - CASE WHEN OLD.status = 'pending' THEN 1 ELSE 0 END
      + CASE WHEN NEW.status = 'pending' THEN 1 ELSE 0 END, 0),
    accepted = MAX(accepted
      - CASE WHEN OLD.status = 'accepted' THEN 1 ELSE 0 END
      + CASE WHEN NEW.status = 'accepted' THEN 1 ELSE 0 END, 0),
    rejected = MAX(rejected
      - CASE WHEN OLD.status = 'rejected' THEN 1 ELSE 0 END
      + CASE WHEN NEW.status = 'rejected' THEN 1 ELSE 0 END, 0),
    skipped = MAX(skipped
      - CASE WHEN OLD.status = 'skipped' THEN 1 ELSE 0 END
      + CASE WHEN NEW.status = 'skipped' THEN 1 ELSE 0 END, 0);
END;

-- Portion counters ---------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_stats_portion_insert
AFTER INSERT ON images
WHEN NEW.portion_id IS NOT NULL
BEGIN
  INSERT INTO portion_stats (portion_id, pending, accepted, rejected, skipped)
  VALUES (
    NEW.portion_id,
    CASE WHEN NEW.status = 'pending' THEN 1 ELSE 0 END,
    CASE WHEN NEW.status = 'accepted' THEN 1 ELSE 0 END,
    CASE WHEN NEW.status = 'rejected' THEN 1 ELSE 0 END,
    CASE WHEN NEW.status = 'skipped' THEN 1 ELSE 0 END
  )
  ON CONFLICT(portion_id) DO UPDATE SET
    pending = pending + CASE WHEN NEW.status = 'pending' THEN 1 ELSE 0 END,
    accepted = accepted + CASE WHEN NEW.status = 'accepted' THEN 1 ELSE 0 END,
    rejected = rejected + CASE WHEN NEW.status = 'rejected' THEN 1 ELSE 0 END,
    skipped = skipped + CASE WHEN NEW.status = 'skipped' THEN 1 ELSE 0 END;
END;

CREATE TRIGGER IF NOT EXISTS trg_stats_portion_delete
AFTER DELETE ON images
WHEN OLD.portion_id IS NOT NULL
BEGIN
  INSERT INTO portion_stats (portion_id, pending, accepted, rejected, skipped)
  VALUES (OLD.portion_id, 0, 0, 0, 0)
  ON CONFLICT(portion_id) DO UPDATE SET
    pending = MAX(pending - CASE WHEN OLD.status = 'pending' THEN 1 ELSE 0 END, 0),
    accepted = MAX(accepted - CASE WHEN OLD.status = 'accepted' THEN 1 ELSE 0 END, 0),
    rejected = MAX(rejected - CASE WHEN OLD.status = 'rejected' THEN 1 ELSE 0 END, 0),
    skipped = MAX(skipped - CASE WHEN OLD.status = 'skipped' THEN 1 ELSE 0 END, 0);
END;

-- Status change on the same portion: one row update.
CREATE TRIGGER IF NOT EXISTS trg_stats_portion_status_update
AFTER UPDATE OF status ON images
WHEN OLD.status <> NEW.status
  AND OLD.portion_id IS NOT NULL
  AND OLD.portion_id IS NEW.portion_id
BEGIN
  INSERT INTO portion_stats (portion_id, pending, accepted, rejected, skipped)
  VALUES (OLD.portion_id, 0, 0, 0, 0)
  ON CONFLICT(portion_id) DO UPDATE SET
    pending = MAX(pending
      - CASE WHEN OLD.status = 'pending' THEN 1 ELSE 0 END
      + CASE WHEN NEW.status = 'pending' THEN 1 ELSE 0 END, 0),
    accepted = MAX(accepted
      - CASE WHEN OLD.status = 'accepted' THEN 1 ELSE 0 END
      + CASE WHEN NEW.status = 'accepted' THEN 1 ELSE 0 END, 0),
    rejected = MAX(rejected
      - CASE WHEN OLD.status = 'rejected' THEN 1 ELSE 0 END
      + CASE WHEN NEW.status = 'rejected' THEN 1 ELSE 0 END, 0),
    skipped = MAX(skipped
      - CASE WHEN OLD.status = 'skipped' THEN 1 ELSE 0 END
      + CASE WHEN NEW.status = 'skipped' THEN 1 ELSE 0 END, 0);
END;

-- Portion move: remove from the old portion...
CREATE TRIGGER IF NOT EXISTS trg_stats_portion_old_update
AFTER UPDATE OF portion_id ON images
WHEN OLD.portion_id IS NOT NEW.portion_id
  AND OLD.portion_id IS NOT NULL
BEGIN
  INSERT INTO portion_stats (portion_id, pending, accepted, rejected, skipped)
  VALUES (OLD.portion_id, 0, 0, 0, 0)
  ON CONFLICT(portion_id) DO UPDATE SET
    pending = MAX(pending - CASE WHEN OLD.status = 'pending' THEN 1 ELSE 0 END, 0),
    accepted = MAX(accepted - CASE WHEN OLD.status = 'accepted' THEN 1 ELSE 0 END, 0),
    rejected = MAX(rejected - CASE WHEN OLD.status = 'rejected' THEN 1 ELSE 0 END, 0),
    skipped = MAX(skipped - CASE WHEN OLD.status = 'skipped' THEN 1 ELSE 0 END, 0);
END;

-- ...and add it to the new portion.
CREATE TRIGGER IF NOT EXISTS trg_stats_portion_new_update
AFTER UPDATE OF portion_id ON images
WHEN OLD.portion_id IS NOT NEW.portion_id
  AND NEW.portion_id IS NOT NULL
BEGIN
  INSERT INTO portion_stats (portion_id, pending, accepted, rejected, skipped)
  VALUES (
    NEW.portion_id,
    CASE WHEN NEW.status = 'pending' THEN 1 ELSE 0 END,
    CASE WHEN NEW.status = 'accepted' THEN 1 ELSE 0 END,
    CASE WHEN NEW.status = 'rejected' THEN 1 ELSE 0 END,
    CASE WHEN NEW.status = 'skipped' THEN 1 ELSE 0 END
  )
  ON CONFLICT(portion_id) DO UPDATE SET
    pending = pending + CASE WHEN NEW.status = 'pending' THEN 1 ELSE 0 END,
    accepted = accepted + CASE WHEN NEW.status = 'accepted' THEN 1 ELSE 0 END,
    rejected = rejected + CASE WHEN NEW.status = 'rejected' THEN 1 ELSE 0 END,
    skipped = skipped + CASE WHEN NEW.status = 'skipped' THEN 1 ELSE 0 END;
END;

-- Make the keyset order fully index-ordered so SQLite can stop at LIMIT
-- instead of building a temp B-tree for the `id` tiebreaker.
DROP INDEX IF EXISTS idx_images_dataset_status_updated;
CREATE INDEX idx_images_dataset_status_updated
  ON images(dataset_id, status, updated_at DESC, id DESC);

DROP INDEX IF EXISTS idx_images_dataset_portion_status_updated;
CREATE INDEX idx_images_dataset_portion_status_updated
  ON images(dataset_id, portion_id, status, updated_at DESC, id DESC);

DROP INDEX IF EXISTS idx_images_updated_at;
CREATE INDEX idx_images_updated_at
  ON images(dataset_id, updated_at DESC, id DESC);
