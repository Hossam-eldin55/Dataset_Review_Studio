# Dataset Review Studio — Cloudflare Web App Implementation Plan

> **Status:** Final implementation spec (self-contained).  
> **Target repo:** `/home/mido/Desktop/Dataset_Review_Studio` (clone of `https://github.com/Hossam-eldin55/Dataset_Review_Studio.git`).  
> **This document is the only required deliverable for the planning phase.** The implementing agent receives only this document and the repo; do not assume access to the planning conversation.

---

## 1. How to use this plan

### 1.1 Ordered implementation milestones (strict)
Build in this order. Do not skip ahead except for read-only scaffolding that a milestone explicitly needs.

1. **M0 — Repo reshape & scaffolding:** archive the old desktop app under `legacy/desktop/`, create the new web/worker/importer layout, add wrangler config, package scripts, env templates, and CI/test harness skeletons. No product behavior yet beyond "builds/lints/tests run".
2. **M1 — Data model & Worker API core:** D1 migrations, auth (setup/login/logout/session), RBAC/CSRF, dataset/portion/image read APIs, state update endpoint with optimistic concurrency and audit, pagination. Integration tests for auth + state machine + permissions.
3. **M2 — Label model & editor APIs:** label parsing/normalization/storage, versioned label save/reset endpoints, label events, conflict handling, import-protection invariants. Integration tests.
4. **M3 — Frontend SPA:** login/setup, dataset browser, image viewer, canvas label editor, filters/stats/history/admin pages, conflict/error UX. Frontend tests + optional Playwright smoke.
5. **M4 — Importer & export:** Python importer (local + Colab), R2 upload, D1 ingest endpoint, resumable state, sharding, YOLO/COCO parse, thumbnail generation, accepted-only YOLO/COCO export script and optional admin export pagination. Python tests.
6. **M5 — Hardening & deployment:** security headers, rate-limit tuning, deployment runbook verification, docs/README, performance checks, final acceptance pass.

### 1.2 Strict invariants (never violate)
- **State machine is exact (four states):** `pending -> accepted | rejected | skipped`; `accepted <-> rejected`; `accepted | rejected -> skipped`; `skipped -> pending`; `accepted | rejected -> pending` is forbidden (409 + DB trigger); `skipped -> accepted | rejected` is forbidden (409 + DB trigger). A skipped image must return to `pending` before it can receive a final decision. Same-state is an idempotent no-op.
- **No file copy/move for review decisions.** Decisions are D1 state + audit events only. R2 objects are immutable image/label assets; review never moves them.
- **Permission model is exact:** reviewer can SEE all images read-only; reviewer can EDIT (status + labels) only images in portions assigned to them; admin can edit all; unassigned images actionable only by admins.
- **D1 `images.labels_json` is the source of truth.** Raw label files in R2 are optional provenance only.
- **Re-import must NEVER overwrite human-edited labels.** If `labels_edited_at` is set, importer/upsert preserves `labels_json`, `labels_version`, `labels_edited_at`, `labels_edited_by`.
- **No undo-to-pending for accepted/rejected images.** History is append-only (`review_events`, `label_events`).
- **Same-state update is an idempotent no-op** (200, no new event, no version bump).
- **Optimistic concurrency:** status/label writes carry a guard (`from_status` / `expected_version`); conflicts return 409.
- **List filters are exact:** `GET /api/images` supports `status` (`pending|accepted|rejected|skipped|all`) and a last-modified range `updated_from` (inclusive) / `updated_to` (exclusive) applied to `images.updated_at`. These combine with scope, portion, and search. `items` honors `status`; `stats` uses the same base filters but ignores the `status` tab, so per-status counts stay meaningful.
- **`skipped` counts as reviewed** for progress (`reviewed = accepted + rejected + skipped`); only `pending` remains in the review queue.
- **Public R2 URLs are acceptable in v1** (direct `r2.dev`/custom-domain URL). No authenticated image proxy in v1. Keep code path open for future proxy/signed URLs.
- **Old desktop app is not part of the new build.** Keep it only under `legacy/desktop/` (or leave untouched but excluded) and ensure no build/test/deploy path depends on it.
- **Auth/security defaults:** PBKDF2-SHA256 per-user salt + stored iteration count, constant-time compare, opaque session token hashed in D1, HttpOnly+Secure+SameSite=Lax cookie, expiration, logout, disabled users, password reset invalidates sessions, Origin check on state-changing requests, basic login throttling, security headers.
- **Importer credentials are bucket-scoped and never committed.** Use Colab Secrets / env vars.

### 1.3 How the implementing agent should work
- Read this whole plan first. Then inspect the repo. Then execute milestones in order.
- After each milestone: run that milestone's tests, fix regressions, and update README/docs for any user-visible setup change.
- Prefer small, verifiable commits/steps (even if not committing). Do not mix milestone concerns.
- When a Cloudflare limit/behavior is uncertain, use the conservative value stated here and add a `TODO(verify)` comment + README note; do not guess.

---

## 2. Decision log

| # | Decision | Final value | Notes |
|---|---|---|---|
| D1 | App form | Cloudflare web app: React+Vite+TypeScript SPA served as static assets by same Cloudflare Worker as JSON API. Same origin. | No separate frontend origin in v1. |
| D2 | State DB | Cloudflare D1 (SQLite). | Source of truth for users, sessions, portions, images, labels, audit. |
| D3 | Image storage | Cloudflare R2. Public bucket acceptable for now. | Store/return direct public R2 URLs (`r2.dev` now, custom domain later). No authenticated proxy in v1. |
| D4 | Old desktop app | Removed from build; archive under `legacy/desktop/` or leave for later removal; clearly not part of new app. | Current files: `main.py`, `app/*`, `ui/*`, `tests/*`, `requirements.txt`, `assets/*`, `README.md`. |
| D5 | Auth | Email+password; roles `admin`/`reviewer`; PBKDF2-SHA256 per-user salt + stored iteration count; constant-time compare. | Opaque session token hashed in D1. |
| D6 | Sessions | HttpOnly Secure SameSite=Lax cookie; expiration; logout; disabled users; password reset invalidates sessions. | Cookie name: `drs_session`. |
| D7 | First-run setup | One-time `SETUP_TOKEN` creates first admin; setup closed after. | No public self-signup. |
| D8 | CSRF/throttling/headers | Origin check on state-changing requests; basic login throttling; security headers. | Same-origin SPA makes Origin check effective. |
| D9 | Portions | Fixed-size batches (default 1000, configurable). Deterministic assignment from globally sorted image list. | Admin can rename and assign/unassign reviewers. |
| D10 | Permissions | Reviewers SEE all images read-only; EDIT only images in portions assigned to them. Admin can edit all. Unassigned actionable only by admins. | Default filter "My portions"; can switch to "All dataset" read-only. |
| D11 | Concurrency | Multiple reviewers may be assigned to one portion (default one). Optimistic concurrency (`version` / `from_status`). No server-side image/portion lock. | 409 on conflict. |
| D12 | Image states | `pending`, `accepted`, `rejected`, `skipped`. | `pending->accepted/rejected/skipped`; `accepted<->rejected`; `accepted/rejected->skipped`; `skipped->pending` only; `accepted/rejected->pending` forbidden (409 + DB trigger); `skipped->accepted/rejected` forbidden (409 + DB trigger). Same-state = idempotent no-op. `skipped` counts as reviewed. |
| D13 | Audit | Append-only `review_events` with user/timestamp. No undo from accepted/rejected to pending; skip/re-queue is explicit. No file copy/move. | Status endpoint keyed by `image_url`, carries status, no file move. |
| D14 | Labels | Every image has YOLO or COCO labels. Import parses into normalized per-image JSON in D1. | D1 `labels_json` is source of truth; raw label files may optionally be uploaded to R2 for provenance. |
| D15 | Label format | Normalized box: `category_id`, `cx`, `cy`, `w`, `h`, `confidence?` (optional). All coords normalized 0..1. | Categories stored per dataset as JSON (`id,name,color`). |
| D16 | Label editing | Browser editor: select/move/resize handles, draw/add, delete, change category, save, reset-to-imported. Show confidence read-only. | Save versioned; 409 on conflict. Only assigned reviewers/admins can save. Log `label_events`. |
| D17 | Label protection | Keep `imported_labels_json`; reviewers can reset. Re-import NEVER overwrites `labels_json` when `labels_edited_at` is set. | Do not auto-change status when labels edited. |
| D18 | Import | Shared Python importer runs in Google Colab and locally + thin Colab notebook. | Scans Drive, skips symlinks, parses YOLO/COCO, generates WebP thumbnails, uploads originals+thumbs to R2 via boto3/S3 API, seeds D1 via protected Worker admin ingest endpoint. |
| D19 | Import ops | `R2_PUBLIC_BASE_URL` config. Resumable state file, deterministic sharding (`--shard-index/--shard-count` by portion), `--dry-run`, `--limit`, retries, HEAD checks, idempotent upserts. | Preserves status and human-edited labels on re-import. Dataset/categories/portions auto-created if missing. |
| D20 | Export | CSV audit export. Accepted-only YOLO/COCO export script (because D1 labels may be edited) + optional Worker admin export pagination. | Export reads D1 labels_json. |
| D21 | Testing | Worker integration tests with D1; Python importer tests; frontend tests; optional Playwright smoke. | Must cover full state matrix, all permission cases, label conflicts, import idempotency/edited-label protection, auth, pagination. |
| D22 | Deployment | `wrangler.jsonc` with D1 + R2 binding + static assets, secrets, local dev, migrations, deploy, custom domain path. Recommend Workers Paid (password hashing CPU). | Flag CPU limit as verification point. |
| D23 | Filters | `GET /api/images` filters by `status` (including `skipped`) and by last-modified range (`updated_from` / `updated_to` on `images.updated_at`). | ISO8601 UTC; lower bound inclusive, upper bound exclusive. Combine with scope/portion/search. `items` honors status; `stats` ignores the status tab but honors the other filters. |

---

## 3. Scope and explicit non-goals

### 3.1 In scope (v1)
- Multi-user web review app (admin/reviewer) with session auth.
- D1-backed dataset/image/portion/label/audit state.
- R2-backed image + thumbnail storage; direct public URLs.
- Deterministic portion batching and reviewer assignment.
- Read-only dataset browsing for all authenticated users; permission-gated editing.
- Four-state review workflow (`pending`, `accepted`, `rejected`, `skipped`) with optimistic concurrency and append-only audit.
- Status filtering plus last-modified date-range filtering, with aggregate stats.
- Browser YOLO/COCO-normalized label viewing/editing with versioning/reset.
- Python importer (Colab/local), idempotent/resumable/sharded, Drive -> R2 + Worker ingest.
- CSV audit export and accepted-only YOLO/COCO export from D1 labels.
- Automated tests and deployment/runbook docs.

### 3.2 Explicit non-goals (v1)
- No authenticated image proxy / signed R2 URLs (future path only).
- No server-side image/portion locks; no real-time collaborative cursors.
- No automatic unskip/expiry, no undo-to-pending, no file copy/move. A `skipped` image must be returned to `pending` explicitly before it can be accepted/rejected.
- No import UI (import is CLI/notebook driven).
- No dataset creation UI beyond what admin needs for metadata visibility; importer auto-creates dataset/categories/portions.
- No ML auto-labeling, no active-learning loop.
- No multi-dataset switching UI required (schema supports it; v1 can assume one active dataset but must not hard-code schema to one).
- No billing/user self-signup/email verification/SSO.
- No image upload from browser.
- No binary diff/merge for conflicting label edits (last-write-wins only via explicit conflict retry).
- No deletion of R2 objects by review actions.

---

## 4. Architecture

### 4.1 Component diagram (text)

```text
+---------------------------+         HTTPS (same origin)         +--------------------------------------+
|  Browser (React SPA)      | <---------------------------------> | Cloudflare Worker (API + static SPA) |
|  - Login/Setup            |  JSON /api/* + cookie               |  - Auth/RBAC/CSRF                    |
|  - Dataset browser        |  static assets /index.html/*        |  - Portions/images/review/labels     |
|  - Viewer + canvas editor |                                     |  - Admin ingest/export endpoints     |
|  - Admin pages            |                                     |  - Serves SPA assets                 |
+---------------------------+                                     +-------------------+------------------+
                                                                            |          |
                                                                            | D1       | R2 (S3 API binding optional)
                                                                            v          v
                                                                  +----------------+  +-------------------------+
                                                                  | Cloudflare D1  |  | Cloudflare R2 (public)  |
                                                                  | users/sessions |  | originals/ + thumbs/    |
                                                                  | datasets       |  | optional labels_raw/    |
                                                                  | portions/images|  | public URL (r2.dev/CDN) |
                                                                  | events         |  +------------+------------+
                                                                  +----------------+               |
                                                                                                   | public HTTPS GET
                                                                                                   v
                                                                                          +------------------+
                                                                                          | Browser <img> /  |
                                                                                          | canvas image load|
                                                                                          +------------------+

+---------------------------+    R2 S3 API (boto3, bucket-scoped creds)    +------------------+
| Python Importer           | -------------------------------------------> | R2               |
| (local CLI / Colab)       |    HTTPS POST /api/admin/ingest (Bearer)     +------------------+
| - scan Drive              | -------------------------------------------> | Worker -> D1     |
| - parse YOLO/COCO         |                                               +------------------+
| - thumbnails (WebP)       |
| - resumable state file    |
+---------------------------+
```

### 4.2 Request flows

#### A. Login
1. Browser `POST /api/auth/login` with `{email,password}`.
2. Worker validates Origin, rate-limit bucket, loads user by email.
3. Verify PBKDF2-SHA256(password, salt, iterations) using constant-time compare; reject if disabled/invalid.
4. Create opaque random session token (>= 32 bytes), store `sha256(token)` in D1 `sessions` with expiry/user-agent/ip-hash (optional).
5. Set `Set-Cookie: drs_session=<token>; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=...`.
6. Return user profile. SPA loads `/api/me`.

#### B. Browse images (default "My portions")
1. SPA calls `GET /api/images?dataset_id=...&scope=mine&status=pending&updated_from=...&updated_to=...&limit=50&cursor=...` (date params optional).
2. Worker resolves session user. For `scope=mine`, join `portion_members` to restrict to assigned portions (admin sees all but scope still respected as filter).
3. Return paged image rows + `next_cursor` + aggregate stats (pending/accepted/rejected/skipped/total) for the current scope/date/portion/search (independent of the status tab).
4. `status=skipped` lists deferred images; the UI offers "Return to pending" for each.
5. Browser renders list/grid; image `<img src>` uses direct public R2 URL from response.

#### C. Review decision (status update)
1. User presses Accept/Reject/Skip (or "Return to pending" for a skipped image). SPA sends `PATCH /api/images/status` (or `POST`) keyed by `image_url` with `{image_url, status, from_status, dataset_id?}`.
2. Worker checks Origin, session, CSRF, RBAC (admin or assigned portion member). Loads image by `image_url`.
3. Worker runs state transition validation + optimistic guard (`from_status` if provided, and checks current status).
4. In a D1 transaction/batch: `UPDATE images SET status=?, version=version+1, updated_at=?, last_reviewed_at=?, last_reviewed_by=? WHERE id=? AND status=? AND version=?`; insert `review_events`.
5. DB triggers reject `accepted/rejected -> pending` and `skipped -> accepted/rejected`. Same-state -> no-op response.
6. Return updated image row (new version/status). On conflict return 409 with current row.

#### D. Edit labels
1. SPA loads image + `labels_json` + categories.
2. User edits boxes; SPA tracks dirty state.
3. Save: `PUT /api/images/labels` with `{image_url, expected_version, labels_json, base_labels_source:"current"}`.
4. Worker checks Origin/auth/RBAC/edit permission. Validates schema (coords 0..1, category ids exist).
5. Transaction: re-read image, compare `version==expected_version`; update `labels_json`, `labels_version=labels_version+1`, `version=version+1`, `labels_edited_at`, `labels_edited_by`, keep `imported_labels_json` unchanged; insert `label_events` (summary diff counts).
6. Return updated image. 409 on version conflict with latest image payload.

#### E. Import (Colab/local)
1. Operator mounts Drive / provides local path. Sets env/Colab secrets: `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_BASE_URL`, `INGEST_URL`, `INGEST_TOKEN`.
2. Importer scans dataset deterministically, builds manifest entries (image + label + category + portion index).
3. For each image: parse labels (YOLO/COCO) -> normalized `labels_json`; generate WebP thumbnail; upload original+thumb to R2 (HEAD/etag check for idempotency); optionally upload raw label.
4. Batch POST to Worker `/api/admin/ingest/images` with idempotent upsert payloads.
5. Worker upserts dataset/categories/portions/images. Preserves existing `status` and preserves `labels_json` when `labels_edited_at` is set.
6. Importer writes resumable state file after each successful batch.

#### F. Export
- CSV audit: admin calls `GET /api/admin/export/audit.csv?...` (streamed/paged CSV) or CLI pulls paginated JSON then writes CSV.
- Accepted-only YOLO/COCO: local Python script calls admin export API (`GET /api/admin/export/images?status=accepted...`) and writes YOLO `.txt` or COCO JSON from D1 `labels_json` (not raw files).

### 4.3 Old desktop app (context only; to be archived)
Current files to move under `legacy/desktop/` in M0:
- `main.py` (PySide6 entrypoint)
- `app/config.py`, `app/database.py`, `app/dataset_manager.py`, `app/file_manager.py`, `app/history_manager.py`, `app/image_loader.py`, `app/review_manager.py`, `app/__init__.py`
- `ui/main_window.py`, `ui/*` dialogs/widgets/styles
- `tests/*` (desktop tests)
- `requirements.txt`, `assets/`, existing desktop `README.md` content preserved as `legacy/desktop/README.md` (or referenced)

These implement local SQLite sessions, file copy/move staging, local undo/redo-to-prior-state, and a local skip flag with different semantics — all obsolete in the new design. Do not port this behavior; the new workflow uses the four-state model in §7.

---

## 5. D1 SQL migration (exact)

Use D1 migrations (Wrangler). File: `migrations/0001_init.sql`.

```sql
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
```

### 5.1 Migration notes
- D1/SQLite has limited `ALTER TABLE`; keep schema forward-compatible (additive columns/tables in later migrations).
- `images.image_url` is globally unique because the status endpoint is keyed by `image_url` (R2 keys include the dataset slug). `dataset_id` is accepted by the API only as an optional consistency check.
- `version` is the row-level optimistic concurrency token for both status and label writes (single integer, increment on any successful mutation). `labels_version` increments only on label changes.
- `skipped` is a first-class status: any state may transition to it, and it may only transition back to `pending`. Both rules are enforced by the API and the DB triggers above.
- `images.updated_at` is the last-modification timestamp used by the list date filter. Every status change, label save, label reset, and metadata-changing ingest must set it explicitly.

---

## 6. Exact API spec

### 6.1 Conventions
- Base: same origin. All API routes under `/api/*`.
- JSON requests/responses unless noted (`text/csv` for audit export).
- Auth: session cookie `drs_session`.
- CSRF: for `POST`, `PUT`, `PATCH`, `DELETE`, Worker requires `Origin` header to match allowed app origin (same origin). Missing/invalid Origin on state-changing request => `403`.
- Content-Type for JSON mutations: `application/json`; else `415`.
- Time: ISO8601 UTC strings (`2026-05-12T10:00:00.000Z`).
- IDs: UUID strings.
- Pagination: cursor-based. Request `?limit=50&cursor=<opaque>`. Response `{ items, next_cursor }`. Default limit 50, max 200. Cursor is opaque base64url of `{sort_key, id}`; never trust client cursor structure without signature/validation (HMAC with `CURSOR_SECRET` or server-side decode+validate). 
- Error shape (all errors):

```json
{
  "error": {
    "code": "STATUS_RESET_FORBIDDEN",
    "message": "Accepted/rejected images cannot be reset to pending.",
    "details": {"image_id": "..."}
  }
}
```

- Common status codes: `200` ok, `201` created, `204` no content, `400` bad request, `401` unauthenticated, `403` forbidden/CSRF, `404` not found, `409` conflict, `415` unsupported media type, `429` throttled, `500` internal.

### 6.2 Auth & setup endpoints

| Method | Path | Auth/Role | Request | Response | Notes / Errors |
|---|---|---|---|---|---|
| GET | `/api/health` | public | - | `200 {"ok":true,"version":"<git-sha>"}` | No secrets. |
| GET | `/api/setup/status` | public | - | `200 {"setup_required":true|false}` | `setup_required=true` only when no admin user exists. |
| POST | `/api/setup/bootstrap` | public + one-time setup token | `{ "setup_token":"...", "email":"...", "name":"...", "password":"..." }` | `201 {"user":UserPublic, "setup_required":false}` + session cookie | Allowed only if no admin exists. Validates `SETUP_TOKEN` constant-time compare. Password policy: min 12 chars. Creates admin, marks setup closed (app_meta). 403 if setup closed/invalid token. 429 throttled. |
| POST | `/api/auth/login` | public | `{ "email":"...", "password":"..." }` | `200 {"user":UserPublic}` + session cookie | 401 invalid creds; 403 disabled; 429 throttled. Generic error message to avoid account enumeration. |
| POST | `/api/auth/logout` | authenticated | empty | `204` + clears cookie | Revokes current session row (`revoked_at`). Idempotent. |
| GET | `/api/me` | authenticated | - | `200 {"user":UserPublic, "permissions":{"role":"..."}}` | 401 if no/expired session. |

`UserPublic`:
```json
{"id":"uuid","email":"a@b.com","name":"Alice","role":"admin","is_disabled":false}
```

### 6.3 Admin endpoints

| Method | Path | Auth/Role | Request | Response | Notes |
|---|---|---|---|---|---|
| GET | `/api/admin/users` | admin | `?limit&cursor&q` | `200 {items:UserPublic[], next_cursor}` | Search by email/name. |
| POST | `/api/admin/users` | admin | `{email,name,password,role}` | `201 {user:UserPublic}` | Role `admin`/`reviewer`. 409 on duplicate email. |
| PATCH | `/api/admin/users/:id` | admin | `{name?,role?,is_disabled?}` | `200 {user:UserPublic}` | Disabling user revokes all sessions. Cannot disable own admin if last active admin (400). |
| POST | `/api/admin/users/:id/reset-password` | admin | `{password:"..."}` | `200 {ok:true}` | Updates hash/salt/iterations; revokes all user sessions. |
| GET | `/api/admin/portions` | admin | `?dataset_id=&limit&cursor` | `200 {items:PortionWithMembers[], next_cursor}` | Includes assignees and counts. |
| PATCH | `/api/admin/portions/:id` | admin | `{name?}` | `200 {portion:Portion}` | Rename only in v1. |
| PUT | `/api/admin/portions/:id/members` | admin | `{user_ids:["uuid",...]}` | `200 {portion_id, user_ids}` | Replaces assignments atomically. Validates users exist and are reviewers/admins (allow admin assignment harmlessly, but UI targets reviewers). |
| GET | `/api/admin/datasets` | admin | - | `200 {items:Dataset[]}` | Minimal. |
| POST | `/api/admin/ingest/images` | admin ingest token (Bearer) | see §6.6 | `200 {upserted, created, updated, skipped, errors:[]}` | Protected by `INGEST_TOKEN` (constant-time). Also allow admin session for local dev. |
| GET | `/api/admin/export/audit.csv` | admin session or automation token | `?dataset_id=&from=&to=` | `200 text/csv` | CSV columns: `event_id,created_at,image_url,image_key,from_status,to_status,user_email,user_name,portion_name`. |
| GET | `/api/admin/export/images` | admin session or automation token | `?dataset_id=&status=accepted\|rejected\|skipped\|pending&cursor&limit` | `200 {items:[{...image+labels+categories...}], next_cursor}` | For accepted-only YOLO/COCO export script (defaults to `status=accepted`; other statuses available for audit/QA). |

**Automation token:** `INGEST_TOKEN` is the single admin automation secret used by `/api/admin/ingest/images` and `/api/admin/export/*`. It is validated with a constant-time compare, must never be shipped to the SPA, and is separate from browser sessions.

### 6.4 Dataset/image read endpoints

| Method | Path | Auth/Role | Request | Response | Notes |
|---|---|---|---|---|---|
| GET | `/api/datasets` | authenticated | - | `200 {items:Dataset[]}` | Usually one. |
| GET | `/api/datasets/:id` | authenticated | - | `200 {dataset:Dataset, categories:[Category...]}` | Categories parsed from `categories_json`. |
| GET | `/api/portions` | authenticated | `?dataset_id=&scope=mine\|all&limit&cursor` | `200 {items:PortionSummary[], next_cursor}` | `scope=mine`: portions assigned to the current user; for admins it returns all portions (admins can edit all). `scope=all`: all portions with `is_assigned` per item. |
| GET | `/api/images` | authenticated | `?dataset_id=&scope=mine\|all&status=pending\|accepted\|rejected\|skipped\|all&portion_id=&q=&updated_from=&updated_to=&cursor&limit&sort=path\|updated` | `200 {items:ImageRow[], next_cursor, stats:Stats}` | Default `scope=mine` (reviewers: assigned portions; admins: all), `status=pending`. `updated_from` (inclusive) / `updated_to` (exclusive) are ISO8601 UTC and filter `images.updated_at`. `q` matches filename/image_key (LIKE, escaped). Read access is allowed for all dataset images; response includes `can_edit` per image. |
| GET | `/api/images/by-url` | authenticated | `?image_url=<urlencoded>` | `200 {image:ImageDetail}` | Convenience for deep links; key lookup. |
| GET | `/api/images/:id` | authenticated | - | `200 {image:ImageDetail}` | Includes labels_json, imported_labels_json metadata, categories, portion, can_edit. |
| GET | `/api/images/:id/events` | authenticated | `?limit&cursor` | `200 {items:ReviewEvent[], next_cursor}` | Review history. |
| GET | `/api/images/:id/label-events` | authenticated | `?limit&cursor` | `200 {items:LabelEvent[], next_cursor}` | Label history. |

`ImageRow` (list):
```json
{
  "id":"uuid","dataset_id":"uuid","portion_id":"uuid","portion_name":"portion-0001",
  "image_key":"classA/img001.jpg","image_url":"https://pub.../originals/...",
  "thumb_url":"https://pub.../thumbs/...webp","filename":"img001.jpg",
  "status":"pending","version":3,"labels_version":2,"labels_edited_at":null,
  "updated_at":"...","last_reviewed_at":null,"can_edit":true
}
```

`Stats` (computed over the base filters — dataset, scope, portion, search, and date range — but NOT the `status` tab; `reviewed = accepted + rejected + skipped`):
```json
{"total":1000,"pending":700,"accepted":200,"rejected":50,"skipped":50,"reviewed":300,"scope":"mine","portion_id":null,"updated_from":null,"updated_to":null}
```

Date filter rules for `GET /api/images`:
- `updated_from` / `updated_to` are ISO8601 UTC strings (same format as API timestamps). Timestamps are stored canonically as `YYYY-MM-DDTHH:MM:SS.sssZ`, so lexicographic comparison is chronological.
- `updated_from` is inclusive: `images.updated_at >= updated_from`.
- `updated_to` is exclusive: `images.updated_at < updated_to`.
- Either bound may be omitted (open-ended range). If both are present and `updated_from >= updated_to`, return `400 INVALID_DATE_RANGE`.
- The range always filters `images.updated_at` (last modification, including status and label edits). It combines with `status`, `scope`, `portion_id`, and `q` using AND.
- UI date-only inputs are mapped to UTC day boundaries: `updated_from = YYYY-MM-DDT00:00:00.000Z` and `updated_to = next day T00:00:00.000Z` (exclusive). Selecting the same day for both bounds returns that entire UTC day.
- `items` applies `status` on top of the base filters; `stats` intentionally ignores `status` so the counts for every tab remain visible while a specific status is selected.
- `stats.total = pending + accepted + rejected + skipped` for the base filters.

Illustrative SQL (scope=`all`; `scope=mine` adds `JOIN portion_members pm ON pm.portion_id = i.portion_id AND pm.user_id = :user_id`):
```sql
-- items: base filters + status tab
SELECT i.*
FROM images i
WHERE i.dataset_id = :dataset_id
  AND (:status IS NULL OR i.status = :status)                 -- NULL = all
  AND (:updated_from IS NULL OR i.updated_at >= :updated_from)
  AND (:updated_to   IS NULL OR i.updated_at <  :updated_to)
  AND (:portion_id   IS NULL OR i.portion_id = :portion_id)
  AND (:q IS NULL OR i.filename LIKE :q ESCAPE '\')
ORDER BY i.image_key ASC, i.id ASC
LIMIT :limit;

-- stats: identical base filters, deliberately omitting :status
SELECT i.status, COUNT(*) AS n
FROM images i
WHERE i.dataset_id = :dataset_id
  AND (:updated_from IS NULL OR i.updated_at >= :updated_from)
  AND (:updated_to   IS NULL OR i.updated_at <  :updated_to)
  AND (:portion_id   IS NULL OR i.portion_id = :portion_id)
  AND (:q IS NULL OR i.filename LIKE :q ESCAPE '\')
GROUP BY i.status;
```
(`sort=updated` replaces the `ORDER BY` with `i.updated_at DESC, i.id DESC`.)

### 6.5 Mutation endpoints (status + labels)

#### A. Update image status (URL-keyed, exact)
| Field | Value |
|---|---|
| Method | `PATCH` (also accept `POST` for clients that prefer POST; same behavior) |
| Path | `/api/images/status` |
| Auth | authenticated; role admin or reviewer. Must have edit permission for image's portion. |
| Request JSON | `{ "image_url": "https://...", "status": "accepted\|rejected\|pending\|skipped", "from_status": "pending\|accepted\|rejected\|skipped", "dataset_id": "uuid (optional)", "note": "optional short string" }` |
| Response 200 | `{ "image": ImageRow, "changed": true, "event": ReviewEvent|null }` |
| Response 200 no-op | `{ "image": ImageRow, "changed": false, "event": null }` when current status == requested status |
| 400 | invalid status, missing image_url, malformed URL. |
| 401 | no session. |
| 403 | CSRF/origin fail, or user lacks edit permission (not admin and not assigned to portion / unassigned image). |
| 404 | image not found. |
| 409 | `from_status` mismatch, version conflict pattern if added, or illegal transition (including `accepted/rejected -> pending` and `skipped -> accepted/rejected`). |

Rules:
- `from_status` is optional optimistic guard. If provided and different from current DB status, return 409 `STATUS_CONFLICT` with current image.
- If `from_status` omitted, server still enforces legal transition based on current DB status.
- Same-state update: return 200 no-op, no event, no version bump.
- Any state may transition to `skipped` (defer). A skipped image may only transition to `pending` (re-queue).
- `accepted/rejected -> pending`: 409 `STATUS_RESET_FORBIDDEN`.
- `skipped -> accepted/rejected`: 409 `SKIPPED_TRANSITION_FORBIDDEN`; the client must first return the image to `pending`.
- `pending -> accepted/rejected`, `accepted -> rejected`, and `rejected -> accepted` remain allowed.
- A skip is a review decision: it sets `last_reviewed_at`/`last_reviewed_by` and creates a `review_events` row like any other change.
- No file move/copy. No R2 mutation.

SQL behavior (transaction):
```sql
-- read
SELECT i.*, p.id as portion_id FROM images i LEFT JOIN portions p ON p.id=i.portion_id
WHERE i.image_url = ?1 AND (?2 IS NULL OR i.dataset_id = ?2);

-- permission check in app code (admin or portion member)
-- no-op check in app code

-- optimistic update
UPDATE images
SET status = ?new,
    version = version + 1,
    updated_at = ?now,
    last_reviewed_at = ?now,
    last_reviewed_by = ?user_id
WHERE id = ?id AND status = ?current_status AND version = ?current_version;
-- check rows_written == 1

INSERT INTO review_events (id,dataset_id,image_id,user_id,from_status,to_status,created_at,note)
VALUES (?event_id, ?dataset_id, ?image_id, ?user_id, ?from, ?to, ?now, ?note);
```
If `rows_written != 1`, re-read and return 409 `CONFLICT`.

#### B. Save labels (versioned)
| Field | Value |
|---|---|
| Method | `PUT` |
| Path | `/api/images/labels` |
| Auth | authenticated; admin or assigned reviewer for image's portion. |
| Request JSON | `{ "image_url":"https://...", "expected_version": 3, "labels_json": { "format":"normalized_v1","boxes":[...] } }` |
| Response 200 | `{ "image": ImageDetail, "changed": true, "label_event": LabelEvent }` |
| 400 | schema invalid, unknown category id, coords out of range. |
| 403 | no edit permission / CSRF. |
| 404 | image not found. |
| 409 | `expected_version` mismatch (`LABEL_VERSION_CONFLICT`) with latest image payload. |

Rules:
- `expected_version` is required (integer >= 1). This is the image row `version` (not only labels_version) to serialize with status changes safely.
- Validate labels_json against §10.1 schema.
- Save updates: `labels_json`, `labels_version+1`, `version+1`, `labels_edited_at=now`, `labels_edited_by=user`, `updated_at=now`. Does NOT change `status`. Does NOT change `imported_labels_json`.
- Insert `label_events` action `save` with before/after counts and small summary.
- If payload is semantically identical to current labels_json, return 200 `{changed:false}` (no new version/event) to reduce accidental churn.

#### C. Reset labels to imported
| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| POST | `/api/images/labels/reset` | admin or assigned reviewer | `{ "image_url":"https://...", "expected_version": 3 }` | `200 {image:ImageDetail, changed:true|false, label_event}` |

Rules:
- Copies `imported_labels_json` -> `labels_json`.
- If already equal to imported, no-op.
- On actual reset: bump `labels_version` and `version`, set `updated_at=now`, set `labels_edited_at=null`, `labels_edited_by=null` (or keep editor? prefer null to indicate back to imported baseline), insert `label_events` action `reset`.
- 409 on version conflict.

#### D. Admin ingest (protected)
See §6.6 for full payload; endpoint summary:

| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| POST | `/api/admin/ingest/images` | `Authorization: Bearer <INGEST_TOKEN>` (constant-time) OR admin session | `{dataset, categories, portion_size, images:[...]}` (batch) | `200 {dataset_id, upserted, created, updated, skipped, portions_created, warnings:[]}` |

### 6.6 Ingest payload (exact)

```json
{
  "dataset": {"slug":"pest-survey","name":"Pest Survey"},
  "portion_size": 1000,
  "categories": [{"id":0,"name":"beetle","color":"#4CAF50"}],
  "images": [
    {
      "image_key": "Insects/Beetles/img001.jpg",
      "source_relative_path": "Insects/Beetles/img001.jpg",
      "filename": "img001.jpg",
      "image_url": "https://pub-xxx.r2.dev/datasets/pest-survey/originals/Insects/Beetles/img001.jpg",
      "thumb_url": "https://pub-xxx.r2.dev/datasets/pest-survey/thumbs/Insects/Beetles/img001.jpg.webp",
      "r2_original_key": "datasets/pest-survey/originals/Insects/Beetles/img001.jpg",
      "r2_thumb_key": "datasets/pest-survey/thumbs/Insects/Beetles/img001.jpg.webp",
      "r2_label_key": "datasets/pest-survey/labels_raw/Insects/Beetles/img001.jpg.txt",
      "width": 1920,
      "height": 1080,
      "bytes": 234567,
      "mime_type": "image/jpeg",
      "labels_source": "yolo",
      "labels_json": {"format":"normalized_v1","boxes":[{"category_id":0,"cx":0.5,"cy":0.5,"w":0.2,"h":0.3,"confidence":0.98}]},
      "imported_labels_json": {"format":"normalized_v1","boxes":[{"category_id":0,"cx":0.5,"cy":0.5,"w":0.2,"h":0.3,"confidence":0.98}]}
    }
  ]
}
```

Ingest SQL behavior (per image, idempotent upsert):
- `INSERT ... ON CONFLICT(dataset_id, image_key) DO UPDATE SET ...`
- **Always update** (safe metadata): `image_url`, `thumb_url`, `r2_*_key`, `source_relative_path`, `filename`, `width`, `height`, `bytes`, `mime_type`, `portion_id` (if deterministic assignment changed only when admin explicitly allows; default keep existing portion_id if set), `updated_at`.
- **Conditionally update labels on re-import:** only when existing `labels_edited_at IS NULL`. If edited, preserve `labels_json`, `labels_version`, `labels_edited_at`, `labels_edited_by`; but MAY update `imported_labels_json` only if product chooses to track latest imported baseline. *Decision:* update `imported_labels_json` on re-import always (it represents source import), but NEVER overwrite `labels_json` when edited. This allows admin to see source changed and user can reset to latest imported baseline.
- **Never update:** `status`, `last_reviewed_at`, `last_reviewed_by`, `version` (except not touched), review/label event history.
- **URL uniqueness:** reject a batch if any `image_url` collides with a different `(dataset_id, image_key)`; URLs are globally unique because the status endpoint is keyed by `image_url`.
- Create dataset/categories/portions if missing.

### 6.7 Pagination/cursor semantics
- Query: `limit` (default 50, max 200), `cursor` (opaque).
- Sorts:
  - images default: `image_key ASC, id ASC` (deterministic).
  - images `sort=updated`: `updated_at DESC, id DESC`.
  - events: `created_at DESC, id DESC`.
- Cursor encodes last row sort keys + HMAC signature using `CURSOR_SECRET`. Invalid cursor => 400 `INVALID_CURSOR`.
- Date/status filters are applied to the keyset query, not after pagination; changing filters invalidates the client cursor (SPA resets `cursor` when any filter changes).
- Response: `{"items":[...], "next_cursor":"..." | null}`.
- Implementation note: use keyset pagination (`WHERE (image_key, id) > (?, ?)`), not OFFSET, for large datasets.

### 6.8 CORS/CSRF
- Same-origin SPA: CORS not required. Do not set `Access-Control-Allow-Origin: *`.
- State-changing requests (`POST/PUT/PATCH/DELETE`): require `Origin` to equal configured `APP_ORIGIN` (or request URL origin in same-origin deployment). Also accept `Sec-Fetch-Site: same-origin` as defense-in-depth when present. Reject missing/mismatched Origin with 403.
- `GET/HEAD/OPTIONS` exempt from Origin check.

---
## 7. State machine

### 7.1 Status values
`pending` | `accepted` | `rejected` | `skipped`

Semantics:
- `pending`: awaiting a final decision (the review queue).
- `accepted` / `rejected`: final decisions; can still be corrected into each other or deferred to `skipped`.
- `skipped`: deferred. Counts as reviewed for progress, but must be returned to `pending` before it can be accepted/rejected.

### 7.2 Transition matrix (exact)

| From \ To | pending | accepted | rejected | skipped |
|---|---:|---:|---:|---:|
| pending | no-op (200) | **ALLOW** (200, event) | **ALLOW** (200, event) | **ALLOW** (200, event) |
| accepted | **FORBIDDEN** (409 + DB trigger) | no-op (200) | **ALLOW** (200, event) | **ALLOW** (200, event) |
| rejected | **FORBIDDEN** (409 + DB trigger) | **ALLOW** (200, event) | no-op (200) | **ALLOW** (200, event) |
| skipped | **ALLOW** (200, event) | **FORBIDDEN** (409 + DB trigger) | **FORBIDDEN** (409 + DB trigger) | no-op (200) |

`(200)` = `{changed:false,event:null}`; `(200, event)` = `{changed:true,event:<ReviewEvent>}`.

### 7.3 Transition algorithm

```ts
type Status = 'pending'|'accepted'|'rejected'|'skipped';

function applyStatusTransition(input: {
  current: Status;
  requested: Status;
  fromStatus?: Status;
}): { kind: 'noop'|'update'|'forbidden_reset'|'forbidden_skip_exit'|'conflict' } {
  if (input.fromStatus && input.fromStatus !== input.current) return { kind: 'conflict' };
  if (input.requested === input.current) return { kind: 'noop' };
  // Any state may be deferred.
  if (input.requested === 'skipped') return { kind: 'update' };
  // Only pending may be re-queued; accepted/rejected cannot go back.
  if (input.requested === 'pending') {
    if (input.current === 'skipped') return { kind: 'update' };
    return { kind: 'forbidden_reset' }; // accepted/rejected
  }
  // requested is accepted|rejected here.
  if (input.current === 'skipped') return { kind: 'forbidden_skip_exit' };
  // remaining legal: pending->accepted/rejected, accepted->rejected, rejected->accepted
  return { kind: 'update' };
}
```

Server behavior by kind:
- `noop`: return 200 `{changed:false, event:null}`. No DB write, no version bump.
- `conflict`: 409 `STATUS_CONFLICT` with current image row. Client should refresh and retry user action.
- `forbidden_reset`: 409 `STATUS_RESET_FORBIDDEN` (`accepted/rejected -> pending`). DB trigger also enforces this if bypassed.
- `forbidden_skip_exit`: 409 `SKIPPED_TRANSITION_FORBIDDEN` (`skipped -> accepted/rejected`). DB trigger also enforces this if bypassed.
- `update`: transaction with conditional `WHERE status=current AND version=current_version`; insert `review_events`; return 200 with updated row.

### 7.4 Conflict/retry semantics
- Client sends `from_status` (recommended) and may display `version`.
- Server uses DB current status as source of truth; `from_status` is a guard.
- If two reviewers race (same portion assigned to multiple): first write wins; second gets 409 with latest state. UI shows "Updated by someone else" and refreshes row.
- Retries: safe to retry same request. Same-state after first success becomes no-op.
- No undo endpoint. To reverse a decision, use the opposite legal transition (`accepted <-> rejected`). To defer, use `-> skipped`; to re-queue a skipped image, use `skipped -> pending`.
- `accepted/rejected -> pending` is never allowed; `skipped -> accepted/rejected` is never allowed.

### 7.5 Reviewed/progress definition
- `reviewed = accepted + rejected + skipped`.
- `pending` (from `stats`) is the remaining queue; completion means `pending == 0` for the chosen scope/date/portion/search.
- When the queue is empty, the UI offers "Review skipped" (switch the status filter to `skipped`) so deferred images are not lost.

### 7.6 Error codes
- `STATUS_RESET_FORBIDDEN` (409) — `accepted/rejected -> pending`
- `SKIPPED_TRANSITION_FORBIDDEN` (409) — `skipped -> accepted/rejected`
- `STATUS_CONFLICT` (409) — `from_status` mismatch or concurrent update
- `INVALID_STATUS` (400)
- `INVALID_DATE_RANGE` (400) — list filter `updated_from >= updated_to`
- `FORBIDDEN_EDIT` (403)

---

## 8. Auth/session/CSRF/setup

### 8.1 Password hashing (exact)
- Algorithm: PBKDF2-HMAC-SHA256.
- Per-user random salt: 16 bytes from CSPRNG (`crypto.getRandomValues`).
- Iteration count: stored per user (`password_iterations`). Default for new passwords: **210,000** (conservative baseline; verify against Workers CPU limits). Minimum accepted: 100,000.
- Derived key length: 32 bytes.
- Storage: `password_hash` = base64(derived key), `password_salt` = base64(salt), `password_iterations` integer, `password_alg='pbkdf2_sha256'`.
- Verification: derive with stored salt+iterations and constant-time compare against stored hash. Use `crypto.subtle.timingSafeEqual` equivalent (or constant-time byte compare) on equal-length buffers.
- Dummy-verify on unknown email: run a PBKDF2 derivation against a fixed dummy salt/hash to reduce timing oracle (conservative; still return generic 401).

### 8.2 Session tokens/cookies
- Token: 32 random bytes, base64url encoded; shown to browser only once.
- DB stores only `token_hash = SHA-256(token)` (hex). Never store raw token.
- Cookie:
  - Name: `drs_session`
  - Value: raw token
  - `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=259200` (3 days) and `Expires` matching
  - `Domain` omitted (host-only)
- Session row: `expires_at = created_at + 3 days`. Sliding refresh optional; v1 can refresh `last_seen_at` only (no token rotation) to keep simple.
- Logout: set `revoked_at=now` for session row and clear cookie (`Max-Age=0`).
- Password reset / disable user: revoke all sessions for that user (`UPDATE sessions SET revoked_at=now WHERE user_id=? AND revoked_at IS NULL`).

### 8.3 First-run setup flow
1. Deploy with secret `SETUP_TOKEN` (random, high entropy). No admin exists.
2. `GET /api/setup/status` returns `{setup_required:true}`.
3. SPA shows setup form (only when setup_required).
4. `POST /api/setup/bootstrap` with setup_token + email/name/password.
5. Worker checks: no admin exists; setup_token matches secret (constant-time); validates fields; creates admin user; writes `app_meta.setup_completed_at`; creates session cookie.
6. After any admin exists, `/api/setup/status` returns false and bootstrap endpoint returns 403.

### 8.4 CSRF protection
- Same-origin SPA uses cookie auth; CSRF risk mitigated by:
  - `SameSite=Lax` cookie.
  - **Origin check on all state-changing requests** (`POST/PUT/PATCH/DELETE`): `Origin` must exactly match `APP_ORIGIN` (env). If Origin missing, allow only when `Sec-Fetch-Site` is `same-origin`; otherwise reject 403. (This supports non-browser server clients that use Bearer ingest token; ingest endpoint uses Bearer auth and should not rely on cookie.)
  - JSON `Content-Type` required for JSON mutations.
- No CSRF token required in v1 (same-origin + Origin check). Keep interface open to add token later.

### 8.5 Login throttling strategy
- DB-backed (`login_throttle` table) for simplicity in v1; acceptable for small team. (Durable Objects would be stronger; not required.)
- Key by `ip_hash` (SHA-256 of IP + server salt) and also by normalized email.
- Rule (conservative): max 10 failed attempts per 15 minutes per IP key; max 10 per 15 minutes per email key. On exceed: 429 with `Retry-After`.
- Successful login clears failure counter for that key pair.
- Apply throttling before expensive hash verification when already locked; still run dummy verify when appropriate to normalize timing.

### 8.6 Security headers (Worker middleware)
Set on all responses (HTML/JSON/assets as appropriate):
- `Content-Security-Policy: default-src 'self'; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` (tighten/remove `unsafe-inline` if possible; allow `https:` for public R2 image URLs/custom domain).
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`
- `X-Frame-Options: DENY`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `Cross-Origin-Resource-Policy: same-origin` for API responses (not for public R2 assets).
- HSTS is handled by Cloudflare/custom domain in production; do not hardcode preload unless verified.

### 8.7 Disabled users
- Login denied (403/401 generic). Existing sessions revoked on disable and on password reset.

---

## 9. Portion batching & permission predicate

### 9.1 Deterministic batching algorithm
- Input: all image logical keys for a dataset (`image_key`, canonicalized relative path).
- Global sort order: Unicode codepoint sort of `image_key` ascending (case-sensitive), tiebreaker `image_key` itself (unique). Use same normalization in importer and Worker (`normalizePath`: trim, convert `\` to `/`, collapse duplicate slashes, reject `..`).
- Portion size: `dataset.default_portion_size` (default 1000, configurable at import time / dataset setting). Must be > 0.
- Partition:
  - `portion_ordinal = floor(global_index / portion_size)` (0-based).
  - `start_index = ordinal * portion_size`
  - `end_index = min(start_index + portion_size - 1, total - 1)`
- Stable naming: `portion-0001`, `portion-0002`, ... (`ordinal+1` zero-padded to 4+ digits).
- Portion id: deterministic UUIDv5 from `dataset_id + ':' + ordinal` (recommended) OR random UUID stored once; deterministic ID makes re-import idempotent. **Use deterministic UUIDv5**.

Pseudo-code:
```python
def assign_portion(global_sorted_index: int, portion_size: int) -> tuple[int,int,int,str]:
    ordinal = global_sorted_index // portion_size
    start = ordinal * portion_size
    end = start + portion_size - 1
    name = f"portion-{ordinal+1:04d}"
    return ordinal, start, end, name
```

- **Stability assumption:** portion ordinals are stable only while the globally sorted image list is unchanged. v1 assumes the dataset is frozen after the initial import. If images are added/removed later, existing images keep their `portion_id` on re-ingest; new images are assigned by the new global index and may overlap existing portions. Re-partition and reassign explicitly for a changed dataset.

### 9.2 Deterministic sharding
- Sharding is by portion, not by individual image, to keep portion assignment stable.
- `--shard-count=N --shard-index=K` (0-based K < N): importer processes only portions where `portion_ordinal % N == K`.
- Importer still computes global manifest order first (from source scan metadata) to know portion ordinals; it may skip uploading/ingesting non-assigned portions.
- For very large datasets, manifest can be built from a deterministic CSV/JSON index file produced once (`--manifest-out` / `--manifest-in`) so shards don't need full Drive rescan.

### 9.3 Permission predicate (exact)

```ts
type Role = 'admin' | 'reviewer';

function canViewDataset(user: {role:Role,is_disabled:boolean}): boolean {
  return !user.is_disabled; // all authenticated active users
}

function canEditImage(user: {id:string,role:Role,is_disabled:boolean}, image: {portion_id: string|null}, assignedPortionIds: Set<string>): boolean {
  if (user.is_disabled) return false;
  if (user.role === 'admin') return true;
  if (!image.portion_id) return false; // unassigned images actionable only by admins
  return assignedPortionIds.has(image.portion_id);
}
```

Rules:
- **See all images:** any active authenticated user can list/get all images in dataset (scope=`all`).
- **Edit status/labels:** admin OR reviewer assigned to image's portion.
- **Unassigned image (`portion_id` null):** admin only.
- **Skipped images follow the same predicate:** any viewer may see them read-only; only an admin or an assigned-portion reviewer may skip, return to pending, or decide them.
- Default UI filter: `scope=mine` (My portions). User can switch to `scope=all` (read-only for non-assigned images).
- API returns `can_edit` per image; UI disables controls when false (including the Skip and "Return to pending" actions).

### 9.4 Portion reassignment
- Admin can reassign portions at any time. No image lock.
- In-flight edits by a reviewer who lost assignment fail with 403 on save/status update; UI refreshes and shows read-only.

---

## 10. Label JSON schema, validation, editor, import protection

### 10.1 Normalized label JSON schema (D1 `labels_json` / `imported_labels_json`)

```json
{
  "format": "normalized_v1",
  "image_width": 1920,
  "image_height": 1080,
  "boxes": [
    {
      "id": "box_uuid_or_stable_index",
      "category_id": 0,
      "category_name": "beetle",
      "cx": 0.5123,
      "cy": 0.3344,
      "w": 0.2041,
      "h": 0.1188,
      "confidence": 0.98
    }
  ]
}
```

Rules:
- `format` must be `"normalized_v1"`.
- `boxes` array required (empty allowed).
- `image_width/height` optional metadata (positive ints) when known.
- Box fields:
  - `id`: string, stable within image payload (UUID or `b_<n>`). Optional on import; the server generates deterministic `b_<n>` ids when missing so every stored box has one. The editor generates ids for new boxes.
  - `category_id`: integer >= 0, must exist in dataset categories.
  - `category_name`: optional denormalized string; server may fill/ignore but must not trust over category_id.
  - `cx,cy,w,h`: numbers in `[0,1]`, normalized to image dimensions. `w>0`, `h>0`.
  - Box must be within image bounds: `cx-w/2 >= 0`, `cy-h/2 >= 0`, `cx+w/2 <= 1`, `cy+h/2 <= 1` (allow tiny epsilon 1e-6 for float parsing; clamp on import, reject on editor save if grossly invalid).
  - `confidence`: optional number in `[0,1]`. Preserve/import; editor displays read-only; do not fabricate.
- Max boxes per image: 500 (conservative; verify). Max JSON size: 256 KB (reject 413/400).

TypeScript interface:
```ts
export type NormalizedLabelsV1 = {
  format: 'normalized_v1';
  image_width?: number;
  image_height?: number;
  boxes: NormalizedBox[];
};
export type NormalizedBox = {
  id: string;
  category_id: number;
  category_name?: string;
  cx: number; cy: number; w: number; h: number; // normalized 0..1
  confidence?: number; // 0..1
};
export type Category = { id: number; name: string; color: string };
```

### 10.2 Validation rules (server)
- Parse JSON; reject unknown top-level `format`.
- If a box lacks `id` during **import**, assign `b_<n>` deterministically by array index; manual editor saves must include ids (the editor always sends them).
- Validate every box; collect all errors (max 20) in 400 response.
- Ensure category_id exists in dataset `categories_json`.
- Reject NaN/Infinity.
- Normalize on save: round coordinates to 6 decimal places (optional) to reduce diff noise; do not alter meaningfully.
- On import, clamp tiny out-of-bounds epsilon to [0,1] and log warning; on manual editor save, reject invalid with actionable message.

### 10.3 Editor behavior (frontend)
- Canvas overlay on image viewer (same viewport, zoom/pan aware).
- Modes: Select (default), Draw.
- Interactions:
  - Select box: click box.
  - Move: drag selected box body.
  - Resize: drag corner/edge handles (8 handles).
  - Draw/add: choose category, drag rectangle on empty area to create box.
  - Delete: `Delete`/`Backspace` or button.
  - Change category: dropdown/palette for selected box.
  - Save: explicit Save button (`Ctrl/Cmd+S`).
  - Reset to imported: button with confirmation; calls reset endpoint.
  - Confidence: shown read-only in box inspector if present.
- Unsaved-changes guard: warn on navigation/filter/image switch when dirty.
- Coordinates conversion:
  - Display uses image natural pixel size; store normalized.
  - On pointer events, convert to image-space coords, clamp to image bounds, then normalize by image width/height.
- Handle hit-testing uses zoom-aware tolerance (e.g. 8px screen pixels).
- No status auto-change on label edit.

### 10.4 Save/reset/conflict flow
- Editor loads `image.version` and `labels_json`.
- Save sends `expected_version=image.version`.
- 200: update local image/version/labels_json, clear dirty.
- 409 `LABEL_VERSION_CONFLICT`: show conflict dialog with "Reload latest" (default) and "Copy my edits to clipboard" (safety). After reload, user reapplies manually (no auto-merge in v1).
- Reset uses same `expected_version` guard.

### 10.5 Import overwrite protection (critical)
- Ingest compares by `(dataset_id, image_key)`.
- New image: insert with `labels_json=imported_labels_json=<parsed>`, `labels_edited_at=NULL`.
- Existing image, `labels_edited_at IS NULL`: may update `labels_json` and `imported_labels_json` to latest parsed source; log `label_events` action `import` only if changed (optional).
- Existing image, `labels_edited_at IS NOT NULL`: **NEVER overwrite `labels_json`**. May update `imported_labels_json` to latest source. Preserve `labels_version`, `labels_edited_at`, `labels_edited_by`, `status`, review history.
- This rule must be enforced in Worker ingest SQL/code and covered by tests.

---

## 11. R2 key layout, public URLs, thumbnails

### 11.1 Key layout
All keys under dataset slug prefix:
```text
datasets/{dataset_slug}/originals/{relative_path}
datasets/{dataset_slug}/thumbs/{relative_path}.webp                 (append .webp to the full relative path)
datasets/{dataset_slug}/labels_raw/{relative_path}.{txt|json}       (optional provenance; append a suffix)
```
- `relative_path` is sanitized source-relative path with `/` separators.
- Preserve subfolders (class folders) for traceability.
- Do not include secrets/query strings.

### 11.2 Public URL construction
- `R2_PUBLIC_BASE_URL` env/config, e.g. `https://pub-<id>.r2.dev` (r2.dev) or `https://images.example.com` (custom domain later).
- Public URL = `${R2_PUBLIC_BASE_URL}/${r2_key}` (URL-encode path segments, preserve slashes).
- Store full `image_url`/`thumb_url` in D1 for simplicity; Worker/importer both use same builder.
- Future path: add `image_proxy_url` or switch builder to Worker proxy endpoint when auth is needed; keep `r2_original_key` so migration is mechanical.

### 11.3 Content types / cache headers
- Originals: `image/jpeg`, `image/png`, `image/webp`, etc. based on source.
- Thumbnails: `image/webp`.
- Raw labels: `text/plain; charset=utf-8` (YOLO) or `application/json` (COCO snippet) if uploaded.
- R2 object metadata/cache: `Cache-Control: public, max-age=31536000, immutable` for content-addressed or versioned paths. Since v1 keys are path-based (not hash-based), use `public, max-age=86400` for originals/thumbs and allow overwrite on re-import; or include content hash in key if desired later. **v1 conservative:** `public, max-age=3600` and overwrite same key on re-import.

### 11.4 Thumbnail specs
- Format: WebP.
- Max dimension: 1024 px (longest side), preserve aspect ratio, no upscale.
- Quality: 80 (conservative).
- Generated locally by importer (Pillow).
- Filename/key: append `.webp` to the full relative path (preserve the original extension, e.g. `img001.jpg.webp`) under `thumbs/` to avoid stem collisions.

### 11.5 CORS note
- Browser loads images via `<img src="public r2 url">` and draws to canvas. For canvas pixel access / `toDataURL` not needed; normal display is fine.
- If future canvas operations require CORS, configure R2 bucket CORS to allow `GET,HEAD` from app origin. v1: not required for simple `<img>` display; editor overlays DOM/canvas vectors over image element, not pixel-reading the image.
- **r2.dev caveat:** `r2.dev` is rate-limited and not recommended for production high traffic. Acceptable for now per decision. Custom domain path must be documented (Cloudflare R2 custom domain or Worker route/proxy in front of bucket).

### 11.6 Import/upload idempotency
- Before upload, optionally `HEAD` object (S3 HeadObject). If exists and size matches (and optional etag metadata), skip upload.
- Use deterministic keys so re-run is safe.
- R2 is eventual-consistent in some cases; importer should treat successful PUT as done and rely on D1 upsert as source of truth.

---

## 12. Importer CLI specification

### 12.1 Location
`importer/` Python package + `importer/cli.py` entrypoint (`python -m importer ...`).

### 12.2 CLI flags

| Flag | Default | Description |
|---|---|---|
| `--source <path>` | required | Local path to dataset root (Drive-mounted path in Colab or local folder). |
| `--dataset-slug <slug>` | required | Dataset slug (used in R2 keys and D1). |
| `--dataset-name <name>` | slug | Human name. |
| `--format <yolo|coco|auto>` | `auto` | Label format. `auto`: detect by presence of `*.txt` YOLO or COCO json. |
| `--coco-json <path>` | auto-detect | COCO annotation JSON path (required for COCO). |
| `--classes <path>` | auto-detect | YOLO classes file (`classes.txt` / `data.yaml` names) when needed. |
| `--ingest-url <url>` | env `INGEST_URL` | Worker ingest endpoint. |
| `--ingest-token <token>` | env `INGEST_TOKEN` | Bearer token. |
| `--r2-endpoint <url>` | env `R2_ENDPOINT` | S3 endpoint. |
| `--r2-access-key-id` | env `R2_ACCESS_KEY_ID` | R2 access key. |
| `--r2-secret-access-key` | env `R2_SECRET_ACCESS_KEY` | R2 secret key. |
| `--r2-bucket` | env `R2_BUCKET` | Bucket name. |
| `--r2-public-base-url` | env `R2_PUBLIC_BASE_URL` | Public base URL. |
| `--portion-size <int>` | 1000 | Fixed portion size. |
| `--shard-index <int>` | 0 | 0-based shard index. |
| `--shard-count <int>` | 1 | Total shards. |
| `--batch-size <int>` | 50 | Images per ingest API batch. |
| `--limit <int>` | 0 (all) | Max images to process (for testing). |
| `--dry-run` | false | Parse/plan only; no uploads, no ingest. |
| `--state-file <path>` | auto: `.import-state/<slug>.shard-<k>-of-<n>.json` | Resumable state file. |
| `--resume/--no-resume` | true | Resume from state file. |
| `--upload-raw-labels` | true | Upload raw label files to R2 for provenance. |
| `--skip-existing-r2` | true | HEAD check before upload. |
| `--thumb-max-size <int>` | 1024 | Thumbnail max dimension. |
| `--thumb-quality <int>` | 80 | WebP quality. |
| `--workers <int>` | 4 | Local upload concurrency (conservative). |
| `--retries <int>` | 5 | Per-operation retries. |
| `--log-level` | INFO | Logging. |

### 12.3 Pseudo-code (main loop)

```python
def main(args):
    cfg = load_config(args)  # env + flags; validate required secrets
    state = load_state(args.state_file) if args.resume else State()
    manifest = scan_source(cfg.source)  # deterministic sorted list
    manifest = [m for m in manifest if not is_symlink(m.path)]
    categories = load_categories(cfg)  # YOLO classes or COCO categories
    images = parse_labels_for_manifest(manifest, categories, cfg)  # normalized labels

    # deterministic global ordering
    images.sort(key=lambda x: x.image_key)
    if cfg.limit: images = images[:cfg.limit]

    # assign portions
    for idx, img in enumerate(images):
        img.ordinal = idx
        img.portion_ordinal = idx // cfg.portion_size
        img.portion_name = f"portion-{img.portion_ordinal+1:04d}"

    # shard by portion
    images = [i for i in images if i.portion_ordinal % cfg.shard_count == cfg.shard_index]

    r2 = R2Client(cfg)
    ingest = IngestClient(cfg.ingest_url, cfg.ingest_token)

    for batch in chunked(images, cfg.batch_size):
        payload_items = []
        for item in batch:
            if state.is_done(item.image_key):
                continue
            if args.dry_run:
                payload_items.append(build_payload(item, categories, cfg, uploaded=False))
                continue
            thumb_bytes = make_thumbnail(item.local_path, cfg.thumb_max_size, cfg.thumb_quality)
            orig_key = r2_key_original(cfg.dataset_slug, item.image_key)
            thumb_key = r2_key_thumb(cfg.dataset_slug, item.image_key)
            if not (cfg.skip_existing_r2 and r2.exists(orig_key, size=item.bytes)):
                r2.put_file(orig_key, item.local_path, content_type=item.mime_type)
            if not (cfg.skip_existing_r2 and r2.exists(thumb_key)):
                r2.put_bytes(thumb_key, thumb_bytes, content_type='image/webp')
            raw_label_key = None
            if cfg.upload_raw_labels and item.raw_label_path:
                raw_label_key = r2_key_label_raw(cfg.dataset_slug, item.image_key, item.raw_label_path)
                r2.put_file(raw_label_key, item.raw_label_path, content_type=guess_text_type(item.raw_label_path))
            payload_items.append(build_payload(item, categories, cfg,
                image_url=public_url(cfg, orig_key),
                thumb_url=public_url(cfg, thumb_key),
                r2_original_key=orig_key, r2_thumb_key=thumb_key, r2_label_key=raw_label_key))
        if payload_items and not args.dry_run:
            ingest.post_images(dataset=..., categories=..., portion_size=cfg.portion_size, images=payload_items)
            for it in payload_items: state.mark_done(it['image_key'])
            state.save(args.state_file)
        elif payload_items and args.dry_run:
            print_summary(payload_items)
    print_final_report(state)
```

### 12.4 State file format
Path: `.import-state/<dataset_slug>.shard-<k>-of-<n>.json` (include shard in name).

```json
{
  "version": 1,
  "dataset_slug": "pest-survey",
  "shard_index": 0,
  "shard_count": 1,
  "source": "/content/drive/...",
  "started_at": "...",
  "updated_at": "...",
  "completed_image_keys": ["a.jpg", "b.jpg"],
  "failed": {"c.jpg": {"error": "...", "attempts": 2, "at": "..."}},
  "stats": {"uploaded": 2, "ingested": 2, "skipped": 0}
}
```
- Write atomically (temp file + rename).
- `completed_image_keys` may grow large; acceptable for v1. Future: SQLite/JSONL. For 100k images this is ~few MB, acceptable.

### 12.5 Batching, retry/backoff, error handling
- Ingest batch size default 50 images (keep request < ~1-2 MB; verify Worker/D1 limits).
- Upload concurrency default 4.
- Retries: 5 attempts with exponential backoff + jitter (0.5s, 1s, 2s, 4s, 8s max 30s) for network/R2/5xx.
- Do not retry 4xx validation errors (except 429 with Retry-After).
- On batch ingest failure: do not mark items done; retry batch; if still failing, split batch (binary split) to isolate bad record.
- Log structured JSON lines optionally (`--json-log`).
- Exit non-zero on unresolved failures.

### 12.6 YOLO parser rules
- Input: one `.txt` per image (same stem) in YOLO dir or alongside image.
- Line formats supported:
  - `class cx cy w h` (5 fields)
  - `class cx cy w h confidence` (6 fields)
- Values are normalized floats. Validate 0<=cx,cy,w,h<=1.
- Ignore empty lines and comments starting with `#`.
- If class id not in classes map, record warning and either skip box or map to `unknown_{id}` category (prefer fail-fast with clear error; configurable `--unknown-category=error|create` default `error`).
- `classes.txt`: one class name per line, line index = class id. Also support `data.yaml`/`data.yml` `names:` list/dict.

### 12.7 COCO parser rules
- Input: COCO JSON with `images`, `annotations`, `categories`.
- Match annotations to image by `image_id`.
- BBox in COCO is `[x,y,width,height]` in pixels (top-left).
- Convert to normalized cx,cy,w,h:
  - `cx = (x + width/2) / image_width`
  - `cy = (y + height/2) / image_height`
  - `w = width / image_width`
  - `h = height / image_height`
- Confidence: use `score` if present (predictions-style COCO); otherwise omit.
- Category mapping by COCO `category_id` -> dataset category id/name/color. Preserve stable numeric IDs where possible; if non-contiguous, remap deterministically and store mapping in state.
- Support segmentation-only COCO? v1: if bbox absent but segmentation exists, compute bbox from polygon bounds; mark as conservative/verify.

### 12.8 Category extraction
- YOLO: from `classes.txt`/`data.yaml`; color assigned deterministically by palette index.
- COCO: from `categories`.
- Categories stored in dataset as JSON array `[{id,name,color}]`. Stable order by id.
- Import upserts categories by dataset; do not delete existing categories that are still referenced.

### 12.9 Edge cases
- Symlinks: skip.
- Missing label file: import image with empty boxes (`{"format":"normalized_v1","boxes":[]}`) and warning.
- Duplicate image keys: fail-fast.
- Non-image files: ignore.
- Corrupt image: record failure, continue.
- EXIF orientation: thumbnail generation should respect EXIF orientation.
- Huge images: thumbnail only; original uploaded as-is.
- Path normalization: Windows backslashes -> `/`.
- Unicode filenames: preserve UTF-8; URL-encode path segments for public URL.

---

## 13. Colab notebook outline

File: `notebooks/import_drive_to_r2.ipynb` (thin wrapper around CLI).

Cells:
1. **Title/README (markdown):** purpose, prerequisites, required secrets.
2. **Mount Drive:** `from google.colab import drive; drive.mount('/content/drive')`
3. **Install deps:** `pip install -r importer/requirements.txt` (or `pip install boto3 Pillow pyyaml requests`).
4. **Clone/pull repo (optional):** if running outside repo context.
5. **Configure secrets/env (no plaintext):**
   ```python
   from google.colab import userdata
   import os
   os.environ['R2_ENDPOINT'] = userdata.get('R2_ENDPOINT')
   os.environ['R2_ACCESS_KEY_ID'] = userdata.get('R2_ACCESS_KEY_ID')
   os.environ['R2_SECRET_ACCESS_KEY'] = userdata.get('R2_SECRET_ACCESS_KEY')
   os.environ['R2_BUCKET'] = userdata.get('R2_BUCKET')
   os.environ['R2_PUBLIC_BASE_URL'] = userdata.get('R2_PUBLIC_BASE_URL')
   os.environ['INGEST_URL'] = userdata.get('INGEST_URL')
   os.environ['INGEST_TOKEN'] = userdata.get('INGEST_TOKEN')
   ```
6. **Set parameters:** source path, dataset slug/name, format, portion size, shard index/count, dry-run/limit.
7. **Dry run:** run CLI with `--dry-run --limit 20`.
8. **Real import:** run CLI.
9. **Resume:** rerun same command (state file makes it resumable).
10. **Sharding example:** show two commands for shard 0/1 and 1/2.
11. **Verification:** print final report; optional GET `/api/health`.

Do not print secrets. Do not commit notebook outputs containing secrets.

---

## 14. Frontend spec

### 14.1 Stack
- React + Vite + TypeScript.
- Router: React Router (or TanStack Router) — simple SPA routes.
- Data fetching: TanStack Query (recommended) or small custom fetch wrapper with cache/invalidation.
- Styling: CSS modules or Tailwind (implementing agent may choose; keep consistent). Visual language can reference old app (clean, desktop-like review workflow) but this is a web app.
- No heavy UI framework required.

### 14.2 Routes/pages

| Route | Page | Auth | Notes |
|---|---|---|---|
| `/setup` | First-admin setup | public (only when setup required) | Setup token + email/name/password. |
| `/login` | Login | public | Email/password. |
| `/` | Review workspace | authenticated | Main image browser + viewer/editor. |
| `/admin/users` | Users admin | admin | List/create/disable/reset password. |
| `/admin/portions` | Portions admin | admin | Rename, assign reviewers. |
| `/admin/audit` | Audit/history | admin | Filter/export CSV. |
| `*` | Not found | - | |

### 14.3 Main workspace layout
- Top bar: dataset name, current user, logout, scope toggle (`My portions` / `All dataset`), status filter (`Pending/Accepted/Rejected/Skipped/All`), last-modified date range (`From` / `To` + presets: Today, Last 7 days, Last 30 days, Custom, Clear), portion filter, search.
- Left/main: image list/grid (thumb + filename + status badge + portion + `updated_at`). Keyboard navigable.
- Center: large image viewer with zoom/pan/fullscreen.
- Right/bottom panel: label editor (category list, box list, box properties, save/reset), review actions (Accept/Reject/Skip; "Return to pending" when the current image is skipped), image metadata, history.
- Stats bar: pending/accepted/rejected/skipped/total plus `reviewed` for the current scope/filter. When `pending == 0`, show a "Review skipped" call to action.

### 14.4 Components (suggested)
- `AppShell`, `AuthGate`, `SetupPage`, `LoginPage`
- `WorkspacePage`, `FilterBar`, `ImageList`, `ImageListItem`
- `ImageViewer` (zoom/pan/fullscreen)
- `LabelCanvasEditor` (overlay boxes/handles)
- `LabelInspector` (category select, box props, confidence read-only)
- `ReviewActions` (Accept/Reject/Skip buttons + "Return to pending" when skipped + shortcuts)
- `StatusFilter`, `DateRangeFilter` (last-modified `updated_from`/`updated_to`), `FilterBar`
- `StatsBar`, `HistoryPanel`
- `AdminUsersPage`, `AdminPortionsPage`, `AdminAuditPage`
- `Toast/InlineError`, `ConfirmDialog`

### 14.5 State management / API client
- `apiClient.ts`: small wrapper around `fetch` with JSON parsing, credentials `same-origin`, error normalization, 401 redirect to login.
- TanStack Query keys: `me`, `datasets`, `portions`, `images(list params)`, `image(id/url)`, `imageEvents(id)`, `labelEvents(id)`.
- Mutations invalidate relevant queries (`images`, `image`, stats).
- Optimistic UI: optional for status buttons (safe because same-state no-op/conflict handled). Prefer conservative update-after-success for v1.

### 14.6 Keyboard shortcuts
- `ArrowRight`: Accept (if `can_edit`; disabled/no-op when current status is `skipped`).
- `ArrowLeft`: Reject (if `can_edit`; disabled/no-op when current status is `skipped`).
- `S`: Skip (any editable status; same-state `skipped` is a no-op).
- `P`: Return to pending, only when the current image is `skipped` (and `can_edit`).
- `ArrowUp`/`ArrowDown`: previous/next image in list (no status change).
- `Ctrl/Cmd+S`: Save labels when editor dirty.
- `Delete`/`Backspace`: delete selected box (editor focused).
- `F`: toggle fullscreen viewer.
- `Esc`: exit fullscreen / deselect box / close dialog.
- `+` / `-` / mouse wheel: zoom.
- Space: toggle fit/100% (optional).
- Do not bind global shortcuts while typing in inputs. Show a small "S = Skip, P = Return to pending" hint in the review actions area.

### 14.7 Viewer/zoom/fullscreen
- Fit-to-view default; 100% toggle; zoom min 10% max 800%.
- Pan by drag when zoomed.
- Fullscreen uses Fullscreen API on viewer container.
- Show image loading/error states; use `thumb_url` in list, `image_url` in viewer.

### 14.8 Canvas box editor interactions & geometry
- Overlay element sized to rendered image bounds.
- Maintain transform: `naturalSize -> renderedSize -> screen`.
- Normalized <-> pixel conversion:
  ```ts
  const px = { x: box.cx*imgW - (box.w*imgW)/2, y: box.cy*imgH - (box.h*imgH)/2, w: box.w*imgW, h: box.h*imgH };
  const norm = { cx:(px.x+px.w/2)/imgW, cy:(px.y+px.h/2)/imgH, w:px.w/imgW, h:px.h/imgH };
  ```
- Draw: pointer down/move/up creates rect; ignore tiny rectangles (<3px).
- Move/resize: update in image pixel space, clamp to bounds, commit normalized.
- Handles: 8 (nw,n,ne,e,se,s,sw,w).
- Selected box highlighted; others visible with category color.
- Category palette colors from dataset categories; fallback deterministic palette.

### 14.9 Unsaved-changes guard
- Track dirty when editor labels differ from last saved payload.
- On image change/navigation/logout/filter change causing unload: confirm dialog "Discard unsaved label changes?"
- On `beforeunload`: standard browser prompt when dirty.

### 14.10 Filters/stats/history
- Filters: scope (mine/all), status (`pending/accepted/rejected/skipped/all`), last-modified range (`updated_from`/`updated_to`), portion, text query.
- The date picker is date-only; it converts the selected range to UTC day boundaries before calling the API (`from` inclusive, `to` exclusive next day). Presets set these boundaries automatically.
- Filter state is stored in URL query params so views are shareable and survive refresh/back-forward.
- Any filter change resets pagination (`cursor`) and refetches with the new params.
- Stats from API for the current scope/date/portion/search (independent of the status tab): `pending`, `accepted`, `rejected`, `skipped`, `total`, `reviewed`.
- When `pending == 0` and the other buckets are non-empty, show "Review skipped" / "Review all" actions.
- After a successful status change (Accept/Reject/Skip/Return to pending), advance to the next item in the current filtered list and refetch stats.
- On a skipped image, show "Return to pending" as the primary action and disable Accept/Reject (server still enforces the 409 if called).
- End of list: show an empty state with "Review skipped" when `stats.skipped > 0`, otherwise "All done".
- History panel: review events and label events for the selected image (user name + timestamp + from/to, including `skipped`).
- List rows display `updated_at` (last modification) so the date filter is understandable.

### 14.11 Admin pages
- Users: table, create user form, disable/enable, reset password.
- Portions: table with ordinal/name/image count/assignees; rename inline; assign reviewers multi-select.
- Audit: date/status/user filters (minimal; status includes `skipped`), download CSV button.

### 14.12 Conflict/error UX
- 409 status conflict: toast "This image was updated by another user." and refresh image row/detail.
- 409 `STATUS_RESET_FORBIDDEN`: toast "Accepted/Rejected images cannot return to Pending. Change the decision or skip instead."
- 409 `SKIPPED_TRANSITION_FORBIDDEN`: toast "Return this image to Pending before accepting or rejecting it." and refresh, showing the "Return to pending" action.
- 409 label conflict: modal with reload/copy JSON.
- 403 on action: show read-only message ("Not assigned to this portion").
- 401: redirect to login.
- 429: show retry-after message.

### 14.13 Responsive notes
- Desktop-first (review workflow) but usable on tablet.
- Small screens: stack panels vertically; viewer above list/editor.

---

## 15. Repo tree (exact intended paths)

```text
Dataset_Review_Studio/
  .github/workflows/ci.yml
  .gitignore
  README.md
  wrangler.jsonc
  package.json
  package-lock.json (use npm; do not mix package managers)
  tsconfig.json
  tsconfig.worker.json
  tsconfig.web.json
  vite.config.ts
  vitest.config.ts
  playwright.config.ts                 (optional)
  .dev.vars.example
  migrations/
    0001_init.sql
  worker/
    src/
      index.ts                        # Worker entry: routes + static asset serving
      env.ts                          # Env bindings/types
      router.ts
      middleware/
        auth.ts
        csrf.ts
        errors.ts
        securityHeaders.ts
        rateLimit.ts
      routes/
        health.ts
        setup.ts
        auth.ts
        me.ts
        datasets.ts
        portions.ts
        images.ts
        labels.ts
        adminUsers.ts
        adminPortions.ts
        adminIngest.ts
        adminExport.ts
      db/
        client.ts
        queries/
          users.ts
          sessions.ts
          datasets.ts
          portions.ts
          images.ts
          events.ts
      lib/
        crypto.ts                     # PBKDF2, token hash, constant-time compare
        cursor.ts
        ids.ts
        time.ts
        validation.ts                 # zod/valibot schemas
        labels.ts                     # label schema validation/normalize
        permissions.ts
        http.ts
      types.ts
    tests/
      integration/
        setup.test.ts
        auth.test.ts
        permissions.test.ts
        status_machine.test.ts
        labels.test.ts
        ingest.test.ts
        pagination.test.ts
        filters.test.ts
      helpers/
        testEnv.ts
        fixtures.ts
  web/
    index.html
    src/
      main.tsx
      App.tsx
      api/client.ts
      api/types.ts
      api/hooks.ts
      auth/AuthGate.tsx
      auth/LoginPage.tsx
      auth/SetupPage.tsx
      pages/WorkspacePage.tsx
      pages/admin/UsersPage.tsx
      pages/admin/PortionsPage.tsx
      pages/admin/AuditPage.tsx
      components/FilterBar.tsx
      components/StatusFilter.tsx
      components/DateRangeFilter.tsx
      components/ImageList.tsx
      components/ImageViewer.tsx
      components/LabelCanvasEditor.tsx
      components/LabelInspector.tsx
      components/ReviewActions.tsx
      components/StatsBar.tsx
      components/HistoryPanel.tsx
      components/ConfirmDialog.tsx
      components/Toast.tsx
      lib/labels.ts
      lib/geometry.ts
      lib/keyboard.ts
      styles/app.css
    tests/
      labels.test.ts
      geometry.test.ts
      permissions.test.tsx
      workspace.test.tsx
      filters.test.tsx
  importer/
    README.md
    pyproject.toml
    requirements.txt
    src/
      importer/
        __init__.py
        cli.py
        config.py
        scan.py
        yolo.py
        coco.py
        normalize.py
        thumbs.py
        r2.py
        ingest.py
        state.py
        manifest.py
        util.py
    tests/
      test_yolo.py
      test_coco.py
      test_manifest.py
      test_state.py
      test_importer_idempotency.py
      test_url_keys.py
  notebooks/
    import_drive_to_r2.ipynb
  scripts/
    export_accepted.py                # accepted-only YOLO/COCO export from D1 API
    dev_seed_local.ts                 (optional)
  docs/
    IMPLEMENTATION_PLAN.md            # this file
  legacy/
    desktop/                          # archived old app (not built)
      README.md                       # note: legacy, not part of new app
      main.py
      requirements.txt
      app/...
      ui/...
      tests/...
      assets/...
```

Notes:
- Keep lockfile at root. Use one package manager consistently.
- `legacy/desktop/` contains the moved old PySide6 app. No root build references it.

---

## 16. Package scripts and wrangler config

### 16.1 `package.json` scripts (suggested)
```json
{
  "name": "dataset-review-studio",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "wrangler dev",
    "dev:web": "vite",
    "build": "vite build",
    "build:worker": "wrangler deploy --dry-run --outdir=dist-worker",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "lint": "eslint .",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:worker": "vitest run worker/tests",
    "test:web": "vitest run web/tests",
    "test:e2e": "playwright test",
    "db:migrate:local": "wrangler d1 migrations apply DRS_DB --local",
    "db:migrate:remote": "wrangler d1 migrations apply DRS_DB --remote",
    "deploy": "npm run build && wrangler deploy",
    "cf:typegen": "wrangler types"
  }
}
```

### 16.2 `wrangler.jsonc` (placeholders)

```jsonc
{
  "name": "dataset-review-studio",
  "main": "worker/src/index.ts",
  "compatibility_date": "2026-04-01",
  "compatibility_flags": ["nodejs_compat"],
  "assets": {
    "directory": "./web/dist",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application"
  },
  "d1_databases": [
    {
      "binding": "DRS_DB",
      "database_name": "dataset-review-studio",
      "database_id": "<D1_DATABASE_ID>",
      "migrations_dir": "migrations"
    }
  ],
  "r2_buckets": [
    {
      "binding": "DRS_BUCKET",
      "bucket_name": "<R2_BUCKET_NAME>"
    }
  ],
  "vars": {
    "APP_ORIGIN": "https://<your-domain>",
    "SESSION_COOKIE_NAME": "drs_session",
    "SESSION_TTL_SECONDS": "259200",
    "R2_PUBLIC_BASE_URL": "https://pub-<id>.r2.dev",
    "PBKDF2_ITERATIONS": "210000"
  },
  // Secrets (set via `wrangler secret put`): SETUP_TOKEN, CURSOR_SECRET
  "observability": { "enabled": true }
}
```

Notes:
- `ASSETS` binding serves Vite build. Worker handles `/api/*`; non-API falls through to SPA asset handling.
- Do not put secrets in `wrangler.jsonc`.
- For local dev, `.dev.vars` contains secrets.

### 16.3 `.dev.vars.example`
```env
SETUP_TOKEN=change-me-long-random
CURSOR_SECRET=change-me-long-random
APP_ORIGIN=http://localhost:8787
R2_PUBLIC_BASE_URL=https://pub-xxxx.r2.dev
INGEST_TOKEN=change-me-long-random
```

### 16.4 Importer env vars
```env
R2_ENDPOINT=https://<accountid>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
R2_BUCKET=...
R2_PUBLIC_BASE_URL=https://pub-xxxx.r2.dev
INGEST_URL=https://<app>/api/admin/ingest/images
INGEST_TOKEN=...
```

---

## 17. Test plan

### 17.1 Worker integration tests (Vitest + Miniflare/Wrangler test env)

Auth/setup:
- `setup_status_requires_admin_absence`
- `bootstrap_creates_first_admin_and_session`
- `bootstrap_rejects_when_setup_closed`
- `bootstrap_rejects_invalid_setup_token`
- `login_success_sets_cookie`
- `login_invalid_password_generic_401`
- `login_disabled_user_denied`
- `logout_revokes_session`
- `password_reset_revokes_existing_sessions`
- `session_expiry_rejected`

Permissions:
- `reviewer_can_list_all_images_readonly`
- `reviewer_cannot_edit_unassigned_image`
- `reviewer_cannot_edit_other_portion_image`
- `reviewer_can_edit_assigned_portion_image`
- `reviewer_can_skip_assigned_portion_image`
- `reviewer_cannot_skip_unassigned_image`
- `admin_can_edit_unassigned_image`
- `scope_mine_returns_only_assigned_portions`
- `disabled_user_requests_rejected`

State machine:
- `pending_to_accepted_creates_event`
- `pending_to_rejected_creates_event`
- `pending_to_skipped_creates_event`
- `accepted_to_skipped_creates_event`
- `rejected_to_skipped_creates_event`
- `skipped_to_pending_creates_event`
- `skipped_to_skipped_is_idempotent_noop`
- `skipped_to_accepted_returns_409_and_db_trigger_blocks`
- `skipped_to_rejected_returns_409_and_db_trigger_blocks`
- `accepted_to_rejected_creates_event`
- `rejected_to_accepted_creates_event`
- `accepted_to_pending_returns_409_and_db_trigger_blocks`
- `rejected_to_pending_returns_409_and_db_trigger_blocks`
- `same_state_is_idempotent_no_event_no_version_bump`
- `from_status_conflict_returns_409`
- `concurrent_status_update_returns_409` (simulate stale version/status)
- `skipped_counts_as_reviewed_in_stats`

Labels:
- `label_save_validates_schema_and_coords`
- `label_save_requires_edit_permission`
- `label_save_version_conflict_returns_409`
- `label_save_bumps_versions_and_logs_event`
- `label_save_same_payload_noop`
- `label_reset_restores_imported_labels`
- `label_reset_conflict_returns_409`
- `label_edit_does_not_change_status`

Ingest/import protection:
- `ingest_creates_dataset_categories_portions_images`
- `ingest_is_idempotent_upsert`
- `ingest_preserves_status_on_reimport`
- `ingest_preserves_edited_labels_json_when_labels_edited_at_set`
- `ingest_updates_imported_labels_json_even_when_edited`
- `ingest_does_not_reset_edited_metadata`

Pagination/export:
- `images_pagination_cursor_stable`
- `images_filter_by_status_includes_skipped`
- `images_date_filter_inclusive_lower_exclusive_upper`
- `images_date_filter_combines_with_status_and_scope`
- `images_invalid_date_range_returns_400`
- `images_stats_honor_date_filter`
- `images_stats_ignore_status_filter`
- `images_status_filter_only_narrows_items`
- `events_pagination_descending`
- `audit_csv_export_contains_expected_columns`
- `export_images_status_filter_accepted_only`

Security:
- `state_change_requires_origin`
- `missing_origin_rejected_for_cookie_mutation`
- `ingest_requires_bearer_token`
- `login_throttling_returns_429`

### 17.2 Python importer tests (pytest)

- `test_yolo_parse_five_and_six_fields`
- `test_yolo_invalid_coords_rejected_or_clamped_by_rule`
- `test_coco_bbox_to_normalized_conversion`
- `test_coco_score_maps_to_confidence`
- `test_manifest_deterministic_sort_and_portion_assignment`
- `test_shard_filter_by_portion`
- `test_state_file_resume_skips_completed`
- `test_state_file_atomic_write`
- `test_public_url_builder_encodes_segments`
- `test_r2_key_builder_sanitizes_paths`
- `test_thumbnail_resizes_without_upscale`
- `test_ingest_batch_split_on_failure` (mock)
- `test_dry_run_no_upload_no_ingest` (mock)
- `test_skip_existing_r2_head_check` (mock)
- `test_import_preserves_edited_labels_contract` (payload builder/importer side expectation)

### 17.3 Frontend tests (Vitest + React Testing Library)

- `geometry_normalized_pixel_roundtrip`
- `geometry_clamp_to_bounds`
- `label_editor_draw_box_creates_normalized_box`
- `label_editor_resize_clamp`
- `workspace_hides_edit_actions_when_can_edit_false`
- `workspace_shows_accept_reject_when_can_edit_true`
- `workspace_shows_skip_action_when_can_edit_true`
- `skipped_image_shows_return_to_pending_and_hides_accept_reject`
- `return_to_pending_calls_status_endpoint`
- `date_filter_updates_query_and_refetches`
- `completion_flow_offers_review_skipped`
- `status_conflict_shows_refresh_message`
- `label_conflict_shows_reload_dialog`
- `unsaved_changes_guard_prompts_on_navigation`
- `login_and_setup_routes_render`

### 17.4 Optional Playwright smoke
- `smoke_setup_login_review_label_logout`
- `smoke_admin_assign_portion_reviewer_can_edit`

### 17.5 Test data fixtures
- Small dataset fixture: 3 images, 2 categories, YOLO labels.
- COCO fixture: 2 images with bboxes/scores.
- Two users: admin + reviewer; one assigned portion, one unassigned.

---

## 18. Milestones, ordered tasks, acceptance criteria

### M0 — Repo reshape & scaffolding
Tasks (ordered):
1. Create `legacy/desktop/` and move old desktop app files into it (`main.py`, `app/`, `ui/`, `tests/`, `assets/`, `requirements.txt`; keep desktop README content as `legacy/desktop/README.md`).
2. Add new root `README.md` describing the web app (and pointing to legacy desktop).
3. Scaffold Worker + Vite React TS app (`worker/`, `web/`, `migrations/`, `package.json`, TS configs).
4. Add `wrangler.jsonc`, `.dev.vars.example`, `.gitignore` updates (node_modules, web/dist, .wrangler, .dev.vars, importer state, __pycache__).
5. Add test runners (Vitest) and basic CI workflow.
6. Add `importer/` package skeleton and `scripts/export_accepted.py` stub.

Acceptance criteria:
- Old desktop code exists only under `legacy/desktop/` and is clearly marked legacy.
- `npm install`, `npm run typecheck`, `npm test` run (even if minimal tests).
- `wrangler dev --local` starts (health endpoint ok).
- No build/test script references `legacy/desktop/`.

### M1 — Data model & Worker API core
Tasks:
1. Add `migrations/0001_init.sql`.
2. Implement DB helpers, env types, error handling, security headers.
3. Implement setup/bootstrap, login/logout/me, session middleware.
4. Implement CSRF Origin checks and login throttling.
5. Implement datasets/portions/images read endpoints with pagination, `can_edit`, and `status` + last-modified date filters.
6. Implement status update endpoint (URL-keyed) with the four-state transition rules, optimistic guard, and audit events.
7. Implement admin user/portion assignment endpoints (minimal).
8. Add Worker integration tests for auth, permissions, state matrix, pagination.

Acceptance criteria:
- All state-matrix tests pass, including forbidden `accepted/rejected -> pending` and `skipped -> accepted/rejected`.
- Any state can transition to `skipped`; only `skipped -> pending` exits skipped.
- `GET /api/images` filters by `status` (including `skipped`) and by `updated_from`/`updated_to`; stats honor scope/date/portion/search but ignore the status tab.
- Unassigned image editable only by admin; reviewer assigned portion can edit; reviewer can read all.
- Same-state no-op does not create event or bump version.
- 409 on conflicts.

### M2 — Label model & editor APIs
Tasks:
1. Implement label schema validation/normalization (`worker/src/lib/labels.ts`).
2. Implement `GET image detail`, `PUT /api/images/labels`, `POST /api/images/labels/reset`.
3. Implement label events and history endpoints.
4. Implement ingest endpoint upsert with edited-label protection.
5. Add integration tests for labels/conflicts/ingest protection.

Acceptance criteria:
- Invalid coords/category IDs rejected.
- Label save conflict returns 409 with current payload.
- Re-import preserves edited labels_json and status.
- Reset restores imported_labels_json.

### M3 — Frontend SPA
Tasks:
1. Build auth/setup/login flows and API client.
2. Build workspace: status/date filters, list, viewer, status actions (Accept/Reject/Skip/Return to pending), stats.
3. Build label canvas editor + inspector + save/reset + unsaved guard.
4. Build history panel.
5. Build admin users/portions/audit pages.
6. Add frontend tests; optional Playwright smoke.

Acceptance criteria:
- Reviewer sees all images but can edit only assigned portions.
- Accept/reject/skip works with keyboard; skipped images can only return to pending; conflicts handled.
- Status and last-modified date filters update the list and stats (URL-persisted).
- Label edits save/reset/version conflict UX works.
- Admin can assign portions and reset passwords.

### M4 — Importer & export
Tasks:
1. Implement scanner, YOLO/COCO parsers, normalization, thumbnail generator.
2. Implement R2 uploader (boto3), public URL/key builder.
3. Implement ingest client, batching, retries, state file, sharding, dry-run/limit.
4. Implement Colab notebook.
5. Implement `scripts/export_accepted.py` (YOLO/COCO from D1 labels).
6. Add Python tests.

Acceptance criteria:
- Dry-run produces deterministic manifest with portion assignment.
- Re-run resumes without duplicate work.
- Import preserves reviewed status and edited labels.
- Accepted-only export produces valid YOLO/COCO from D1 labels_json.

### M5 — Hardening & deployment
Tasks:
1. Security headers, throttling tuning, error sanitization.
2. Verify Workers CPU limits for PBKDF2; adjust iterations/config if needed.
3. Finalize wrangler config, migration/deploy docs, custom domain notes.
4. Update README with setup/deploy/import/export/runbook.
5. Run full test suite.

Acceptance criteria:
- All tests pass in CI.
- Deployment runbook complete from zero to first admin + import + review.
- No secrets in repo.
- Legacy desktop app not referenced by build.

---

## 19. Deployment/setup runbook

### 19.1 Prerequisites
- Cloudflare account.
- Node 20+ and npm.
- Python 3.11+ for importer.
- Wrangler CLI (`npm install -D wrangler` or global).

### 19.2 First-time setup (local)
1. `npm install`
2. Copy `.dev.vars.example` to `.dev.vars` and set secrets.
3. Create local D1/R2: `npm run db:migrate:local`
4. `npm run dev` (runs Worker + serves built assets; for web dev also use Vite as needed).
5. Open app, complete `/setup` with `SETUP_TOKEN` to create first admin.

### 19.3 Cloudflare provisioning
1. `wrangler d1 create dataset-review-studio` -> put `database_id` in `wrangler.jsonc`.
2. `wrangler r2 bucket create <bucket-name>` -> put bucket name in `wrangler.jsonc`.
3. Enable public R2 access (r2.dev) for v1 OR configure custom domain. Set `R2_PUBLIC_BASE_URL`.
4. Set secrets:
   - `wrangler secret put SETUP_TOKEN`
   - `wrangler secret put CURSOR_SECRET`
   - `wrangler secret put INGEST_TOKEN` (admin automation token for import/export)
5. Apply migrations: `npm run db:migrate:remote`
6. Build and deploy: `npm run deploy`

### 19.4 First-admin bootstrap
- Ensure `SETUP_TOKEN` secret is set.
- Visit `https://<app>/setup`.
- Enter setup token, admin name/email/password.
- Confirm login works; setup becomes closed.

### 19.5 R2 public access
- v1: enable r2.dev public bucket URL and set `R2_PUBLIC_BASE_URL=https://pub-<id>.r2.dev`.
- Caveat: r2.dev is rate-limited/not ideal for production scale. Acceptable for v1.
- Future/custom domain path: attach custom domain to bucket (Cloudflare dashboard) or route through Worker proxy; update `R2_PUBLIC_BASE_URL`; no DB schema change needed because keys are stored.

### 19.6 Import run (local/Colab)
1. Create bucket-scoped R2 API token (Object Read/Write for this bucket only).
2. Set env vars / Colab secrets.
3. Run dry-run: `python -m importer --source <path> --dataset-slug <slug> --format auto --dry-run --limit 20`
4. Run import: `python -m importer ...`
5. Resume on interruption with same command/state file.
6. Use sharding for large datasets: `--shard-count 4 --shard-index 0` etc.

### 19.7 Backup/export
- D1 backups via Cloudflare tools (verify current Wrangler/D1 backup support).
- CSV audit export from admin UI/API.
- Accepted-only labels export: `python scripts/export_accepted.py --api-base ... --token "$INGEST_TOKEN" --dataset-id ... --format yolo --out ./export` (the automation token is the same `INGEST_TOKEN` used for ingest; it is not a browser session).

---

## 20. Risks, assumptions, and verification points

### 20.1 Risks
- **Workers CPU limit for PBKDF2:** password hashing may exceed free-plan CPU limits. *Mitigation:* recommend Workers Paid; default 210k iterations; make iterations configurable; verify on target plan. Consider moving to WebCrypto-friendly parameters only after measurement.
- **D1 limits/latency:** D1 has row/size/query limits and is SQLite-based. *Mitigation:* keyset pagination, batch ingest <=100 rows, small transactions, indexes, avoid large JSON scans.
- **r2.dev rate limits:** public bucket dev URL is not production-grade. *Mitigation:* acceptable v1; document custom domain.
- **Large import manifests:** in-memory manifest/state for very large datasets may be heavy. *Mitigation:* stream scan, per-shard state files, optional manifest file.
- **Concurrent edits:** multi-reviewer assignment can cause 409 conflicts. *Mitigation:* optimistic concurrency + clear UX.
- **Label schema drift:** YOLO/COCO variants differ. *Mitigation:* strict parser validation, fail-fast with actionable errors.

### 20.2 Assumptions (conservative)
- Dataset size: up to low hundreds of thousands of images is possible but v1 optimized for ~10k-100k; verify D1 performance.
- Team size small (internal reviewers/admins); DB-backed login throttling is acceptable.
- Public images are acceptable for v1.
- Same-origin deployment (Worker serves SPA and API).

### 20.3 Verification points (must verify against current Cloudflare limits/docs before production)
- Workers CPU/memory limits for PBKDF2 on chosen plan; adjust `PBKDF2_ITERATIONS`.
- D1 max database size, row size, statement size, batch/transaction limits.
- R2 r2.dev public bucket behavior and rate limits; custom domain setup steps.
- R2 CORS configuration if canvas pixel access ever needed.
- Wrangler assets + SPA routing behavior for chosen Wrangler version.
- Max request body size for ingest batches; keep batches conservative.

---

## 21. Definition of Done checklist

- [ ] Old desktop app archived under `legacy/desktop/` and no build/test/deploy path uses it.
- [ ] D1 migration creates all required tables/indexes/triggers; `accepted/rejected -> pending` and `skipped -> accepted/rejected` are blocked by triggers.
- [ ] `skipped` is supported end to end: any state -> skipped; skipped -> pending; `skipped -> accepted/rejected` is rejected with 409.
- [ ] Setup bootstrap works once; then closed.
- [ ] Email/password login works; PBKDF2-SHA256 per-user salt+iterations; constant-time compare.
- [ ] Session cookie is HttpOnly/Secure/SameSite=Lax; logout/expiry/disable/reset invalidate sessions.
- [ ] Origin check enforced on state-changing cookie-auth requests.
- [ ] Login throttling active.
- [ ] Security headers present.
- [ ] Portions are deterministic fixed-size batches; admin can rename/assign/unassign.
- [ ] Reviewers see all images read-only; can edit only assigned portions; admin can edit all; unassigned admin-only.
- [ ] Default filter is My portions; All dataset is read-only for unassigned/non-member images.
- [ ] `GET /api/images` filters by status (including `skipped`) and by last-modified date (`updated_from` inclusive / `updated_to` exclusive); stats honor scope/date/portion/search and are independent of the status tab.
- [ ] UI exposes status + date filters, Skip, and Return to pending; skipped images cannot be accepted/rejected directly.
- [ ] `skipped` counts as reviewed; completion offers "Review skipped" when the pending queue is empty.
- [ ] Status endpoint keyed by image_url; supports `from_status`; no file move/copy.
- [ ] State matrix passes exactly; `skipped` has no direct path to accepted/rejected; no undo from accepted/rejected to pending.
- [ ] Same-state update is no-op (no event/version bump).
- [ ] Review events append-only with user/timestamp.
- [ ] Labels normalized (YOLO/COCO) into D1 labels_json; categories stored per dataset.
- [ ] Label editor supports select/move/resize/draw/delete/category/save/reset; confidence read-only.
- [ ] Label save versioned; 409 on conflict; label events logged.
- [ ] Re-import never overwrites labels_json when labels_edited_at is set; imported_labels_json retained.
- [ ] Importer runs locally and in Colab; uploads originals+thumbs to R2; seeds D1 via ingest endpoint.
- [ ] Importer is resumable, sharded, dry-run/limit capable, retries/backoff, idempotent.
- [ ] R2 public URLs stored/returned; r2.dev caveat documented.
- [ ] CSV audit export works.
- [ ] Accepted-only YOLO/COCO export works from D1 labels.
- [ ] Worker integration tests, importer tests, frontend tests pass; Playwright smoke optional but scaffolded.
- [ ] README includes setup, deploy, import, export, and first-admin bootstrap runbook.

---

## 22. Instructions for the implementing agent

1. **Build in milestone order (M0-M5).** Do not implement M3 before M1/M2 APIs are stable.
2. **Do not deviate from the state machine or permission model.** The matrix in §7 and predicate in §9.3 are exact.
3. **Keep the old desktop app out of the build.** Move it to `legacy/desktop/` in M0 and ensure no scripts/tests/deploy reference it.
4. **Run tests after each milestone.** Add tests as specified; do not defer all testing to the end.
5. **Use conservative defaults and mark verification points** for Cloudflare limits (PBKDF2 CPU, D1/R2 limits, request sizes).
6. **Never commit secrets.** Use `.dev.vars`, Wrangler secrets, Colab Secrets, env vars.
7. **Do not invent new product behavior** (no undo from accepted/rejected to pending, no automatic unskip, no lock, no image proxy in v1). The four-state matrix in §7 and the date-filter rules in §6.4 are exact.
8. **Prefer concrete, small modules** over monoliths; keep Worker route handlers thin and tested.
9. **Update README** when setup/deploy/import behavior changes.
10. **When blocked by an external Cloudflare constraint,** document the constraint, choose the safest fallback, and leave a clear TODO/verification note.

### Open questions (non-blocking)
- **PBKDF2 iteration count on target plan:** default 210,000 is conservative; measure on Workers Paid and tune (keep stored per user).
- **Custom domain for R2 public assets:** v1 uses r2.dev; switch to custom domain before high-traffic production.
- **Single vs multi-dataset UI:** schema supports multiple datasets; v1 UI can pick the first/only dataset but should not hard-code assumptions in API.
- **Ingest auth model:** plan uses Bearer `INGEST_TOKEN` for importer; optionally also allow admin session for manual dev use. Keep Bearer path primary for Colab.
- **Category color source:** importer should assign deterministic palette colors when source has no colors (YOLO classes.txt). 

End of plan.
