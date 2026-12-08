-- Drop indexes that are redundant or never used by a query.
--
-- Each extra index on `images` costs one additional row written per INSERT
-- (D1 bills per index entry). These five add no query benefit:
--
--   idx_images_dataset_portion
--     Prefix (dataset_id, portion_id) is covered by
--     idx_images_dataset_portion_status_updated. Portion-only lookups use
--     idx_images_portion_status.
--
--   idx_images_dataset_portion_status
--     Prefix of idx_images_dataset_portion_status_updated.
--
--   idx_images_dataset_status
--     Prefix of idx_images_dataset_status_updated.
--
--   idx_images_filename
--     Search uses `filename LIKE '%term%'` / `image_key LIKE '%term%'`; a
--     leading wildcard cannot use a B-tree index, so this index is only a
--     write cost.
--
--   idx_images_last_reviewed_at
--     No query filters or orders by last_reviewed_at.
--
-- Kept: UNIQUE(dataset_id, image_key), UNIQUE(image_url),
-- idx_images_dataset_status_updated, idx_images_dataset_portion_status_updated,
-- idx_images_updated_at, idx_images_portion_status.

DROP INDEX IF EXISTS idx_images_dataset_portion;
DROP INDEX IF EXISTS idx_images_dataset_portion_status;
DROP INDEX IF EXISTS idx_images_dataset_status;
DROP INDEX IF EXISTS idx_images_filename;
DROP INDEX IF EXISTS idx_images_last_reviewed_at;
