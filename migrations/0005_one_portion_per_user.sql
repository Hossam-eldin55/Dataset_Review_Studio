-- One portion per user (global assignment).
--
-- The tool assigns exactly one portion to each reviewer. Keeping the
-- many-to-many portion_members table forced every scope=mine query through a
-- correlated EXISTS that could not use an index ordered by image_key, so a
-- 50-row page scanned thousands of images.
--
-- With the assignment on users, scope=mine becomes `images.portion_id = ?`
-- and the new index below serves both the filter and the ORDER BY, letting
-- LIMIT stop after ~51 rows.
--
-- portion_members is left in place as read-only legacy data for one release
-- (the backfill below copies the most recent assignment). A later migration
-- can drop it once the new path is confirmed.

ALTER TABLE users ADD COLUMN portion_id TEXT REFERENCES portions(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN portion_assigned_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN portion_assigned_at TEXT;

-- Keep the most recent assignment if a user somehow had several.
UPDATE users
SET portion_id = (
      SELECT pm.portion_id FROM portion_members pm
      WHERE pm.user_id = users.id
      ORDER BY pm.created_at DESC, pm.portion_id DESC
      LIMIT 1
    ),
    portion_assigned_by = (
      SELECT pm.assigned_by FROM portion_members pm
      WHERE pm.user_id = users.id
      ORDER BY pm.created_at DESC, pm.portion_id DESC
      LIMIT 1
    ),
    portion_assigned_at = (
      SELECT pm.created_at FROM portion_members pm
      WHERE pm.user_id = users.id
      ORDER BY pm.created_at DESC, pm.portion_id DESC
      LIMIT 1
    )
WHERE EXISTS (SELECT 1 FROM portion_members pm WHERE pm.user_id = users.id);

CREATE INDEX IF NOT EXISTS idx_users_portion_id ON users(portion_id);

-- Path-sorted, portion-scoped list: the equality filter and the ORDER BY both
-- come from one index, so LIMIT can early-exit instead of scanning the dataset.
CREATE INDEX IF NOT EXISTS idx_images_dataset_portion_status_key
  ON images(dataset_id, portion_id, status, image_key, id);
