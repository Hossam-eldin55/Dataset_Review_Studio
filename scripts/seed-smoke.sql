-- scripts/seed-smoke.sql
-- Deterministic sample data for the local smoke test.
-- Used by scripts/smoke-local.mjs against an isolated local D1 database.

INSERT INTO datasets
  (id, name, slug, description, categories_json, default_portion_size, created_at, updated_at)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'Smoke Dataset', 'smoke-dataset',
   'Sample data for local smoke tests',
   '[{"id":0,"name":"beetle","color":"#4CAF50"},{"id":1,"name":"moth","color":"#2196F3"}]',
   3, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');

INSERT INTO portions
  (id, dataset_id, name, slug, ordinal, start_index, end_index, image_count, is_active, created_at, updated_at)
VALUES
  ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111',
   'portion-0001', 'portion-0001', 0, 0, 2, 3, 1,
   '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111',
   'portion-0002', 'portion-0002', 1, 3, 5, 3, 1,
   '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');

INSERT INTO images
  (id, dataset_id, portion_id, image_key, image_url, thumb_url, r2_original_key, r2_thumb_key,
   r2_label_key, source_relative_path, filename, width, height, bytes, mime_type, status,
   labels_json, imported_labels_json, labels_version, labels_source, labels_edited_at,
   labels_edited_by, version, last_reviewed_at, last_reviewed_by, created_at, updated_at)
VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111',
   '22222222-2222-4222-8222-222222222222', 'smoke/p1-01.jpg',
   'https://images.example.com/smoke/p1-01.jpg', NULL,
   'datasets/smoke-dataset/originals/smoke/p1-01.jpg', NULL, NULL, 'smoke/p1-01.jpg', 'p1-01.jpg',
   640, 480, 12345, 'image/jpeg', 'pending',
   '{"format":"normalized_v1","boxes":[]}', '{"format":"normalized_v1","boxes":[]}',
   1, 'yolo', NULL, NULL, 1, NULL, NULL,
   '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('aaaaaaaa-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111',
   '22222222-2222-4222-8222-222222222222', 'smoke/p1-02.jpg',
   'https://images.example.com/smoke/p1-02.jpg', NULL,
   'datasets/smoke-dataset/originals/smoke/p1-02.jpg', NULL, NULL, 'smoke/p1-02.jpg', 'p1-02.jpg',
   640, 480, 12345, 'image/jpeg', 'pending',
   '{"format":"normalized_v1","boxes":[]}', '{"format":"normalized_v1","boxes":[]}',
   1, 'yolo', NULL, NULL, 1, NULL, NULL,
   '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z'),
  ('aaaaaaaa-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111',
   '22222222-2222-4222-8222-222222222222', 'smoke/p1-03.jpg',
   'https://images.example.com/smoke/p1-03.jpg', NULL,
   'datasets/smoke-dataset/originals/smoke/p1-03.jpg', NULL, NULL, 'smoke/p1-03.jpg', 'p1-03.jpg',
   640, 480, 12345, 'image/jpeg', 'accepted',
   '{"format":"normalized_v1","boxes":[]}', '{"format":"normalized_v1","boxes":[]}',
   1, 'yolo', NULL, NULL, 1, NULL, NULL,
   '2026-01-03T00:00:00.000Z', '2026-01-03T00:00:00.000Z'),
  ('aaaaaaaa-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111',
   '33333333-3333-4333-8333-333333333333', 'smoke/p2-01.jpg',
   'https://images.example.com/smoke/p2-01.jpg', NULL,
   'datasets/smoke-dataset/originals/smoke/p2-01.jpg', NULL, NULL, 'smoke/p2-01.jpg', 'p2-01.jpg',
   640, 480, 12345, 'image/jpeg', 'rejected',
   '{"format":"normalized_v1","boxes":[]}', '{"format":"normalized_v1","boxes":[]}',
   1, 'yolo', NULL, NULL, 1, NULL, NULL,
   '2026-01-04T00:00:00.000Z', '2026-01-04T00:00:00.000Z'),
  ('aaaaaaaa-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111',
   '33333333-3333-4333-8333-333333333333', 'smoke/p2-02.jpg',
   'https://images.example.com/smoke/p2-02.jpg', NULL,
   'datasets/smoke-dataset/originals/smoke/p2-02.jpg', NULL, NULL, 'smoke/p2-02.jpg', 'p2-02.jpg',
   640, 480, 12345, 'image/jpeg', 'skipped',
   '{"format":"normalized_v1","boxes":[]}', '{"format":"normalized_v1","boxes":[]}',
   1, 'yolo', NULL, NULL, 1, NULL, NULL,
   '2026-01-05T00:00:00.000Z', '2026-01-05T00:00:00.000Z'),
  ('aaaaaaaa-0000-4000-8000-000000000006', '11111111-1111-4111-8111-111111111111',
   '33333333-3333-4333-8333-333333333333', 'smoke/p2-03.jpg',
   'https://images.example.com/smoke/p2-03.jpg', NULL,
   'datasets/smoke-dataset/originals/smoke/p2-03.jpg', NULL, NULL, 'smoke/p2-03.jpg', 'p2-03.jpg',
   640, 480, 12345, 'image/jpeg', 'pending',
   '{"format":"normalized_v1","boxes":[]}', '{"format":"normalized_v1","boxes":[]}',
   1, 'yolo', NULL, NULL, 1, NULL, NULL,
   '2026-01-06T00:00:00.000Z', '2026-01-06T00:00:00.000Z');
