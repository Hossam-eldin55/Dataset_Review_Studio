-- Supports portion progress tracking: COUNT(*) by portion_id + status
-- without scanning all images in a portion.
CREATE INDEX IF NOT EXISTS idx_images_portion_status ON images(portion_id, status);
