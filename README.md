# Dataset Review Studio

Dataset Review Studio is a Cloudflare web application for reviewing image datasets with multi-user access control, auditable review state, and editable labels.

This repository is being reshaped from the original offline desktop app into a web app:

- **Frontend:** React + Vite + TypeScript single-page app (`web/`)
- **API:** Cloudflare Worker (`worker/`)
- **Database:** Cloudflare D1 (metadata, review state, sessions, audit events)
- **Object storage:** Cloudflare R2 (images/thumbnails; public URL delivery in v1)

The legacy PySide6 desktop application is preserved under [`legacy/desktop/`](legacy/desktop/). It is not part of the new web build, test, or deploy path.

## Repository layout

- `web/` — React/Vite SPA
- `worker/` — Worker API entry and routes
- `migrations/` — D1 SQL migrations
- `importer/` — Python importer skeleton (Colab/local CLI, implemented in M4)
- `scripts/` — maintenance/export scripts
- `docs/IMPLEMENTATION_PLAN.md` — implementation plan and milestones
- `legacy/desktop/` — archived desktop app (PySide6)

## Prerequisites

- Node.js 22+
- npm
- A Cloudflare account for remote D1/R2 deployment (local dev can run without real Cloudflare IDs)

## Local setup

```bash
npm install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run build
npm run dev
```

The Worker dev server serves the API and static assets. The health check is:

```bash
curl http://localhost:8787/api/health
```

For frontend-only iteration:

```bash
npm run dev:web
```

## Scripts

- `npm run dev` — run the Worker locally with Wrangler
- `npm run dev:web` — run the Vite dev server
- `npm run build` — build the SPA to `web/dist`
- `npm run typecheck` — TypeScript typecheck
- `npm test` — run Vitest tests
- `npm run test:smoke` — run a real local Worker + D1 end-to-end smoke test
- `npm run db:migrate:local` — apply D1 migrations locally
- `npm run db:migrate:remote` — apply D1 migrations to the remote D1 database
- `npm run deploy` — build and deploy with Wrangler

## Testing

### Automated tests

```bash
npm test
```

This runs the web tests and the Worker integration tests. The Worker suite uses
`@cloudflare/vitest-pool-workers` with a real Miniflare D1 database and covers
setup/auth, sessions, CSRF, throttling, permissions, the full 4×4 status matrix,
label save/reset/history, protected ingest, filters, stats, pagination, events,
and security headers.

### Local end-to-end smoke test

```bash
npm run test:smoke
```

This is a real HTTP test against `wrangler dev` and a real local D1 database. It:

1. Uses an isolated persistence directory (`.wrangler/smoke-state`) so your normal dev data is untouched.
2. Applies migrations and seeds a sample dataset with two portions and six images in mixed statuses (`scripts/seed-smoke.sql`).
3. Bootstraps the first admin, creates a reviewer, and assigns a portion.
4. Exercises login/logout, `scope=mine`, `can_edit`, stats, cursor pagination, the four-state machine (including forbidden transitions), label save/reset/history, bearer-token ingest with edited-label protection, audit events, date filters, and invalid cursors.

Use a different port if 8799 is busy:

```bash
SMOKE_PORT=8801 npm run test:smoke
```

Inspect the seeded state afterwards:

```bash
npx wrangler d1 execute DRS_DB --local --persist-to .wrangler/smoke-state \
  --command "SELECT status, COUNT(*) FROM images GROUP BY status"
```

> The SPA is still a placeholder until M3, so the first dataset is seeded
> directly into D1. The ingest section creates its own dataset through
> `POST /api/admin/ingest/images`. Seeded `image_url` values are placeholders;
> no image bytes are downloaded or served. Real image upload/display and
> importer-driven e2e arrive in later milestones.

### Manual API testing

Start the normal dev server, then use `curl` (or any HTTP client) with an
`Origin` header on mutations:

```bash
npm run dev
curl -s http://localhost:8787/api/health
curl -s -X POST http://localhost:8787/api/auth/login \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:8787' \
  -d '{"email":"you@example.com","password":"..."}'
```

Mutations require both a session cookie and a matching `Origin` header
(`CSRF_ORIGIN_REQUIRED` / `CSRF_ORIGIN_MISMATCH` otherwise).

Save labels with the image row `version` as `expected_version`:

```bash
curl -s -X PUT http://localhost:8787/api/images/labels \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:8787' \
  -H 'Cookie: drs_session=...' \
  -d '{"image_url":"https://images.example.com/smoke/p1-02.jpg","expected_version":1,
       "labels_json":{"format":"normalized_v1","boxes":[
         {"id":"b_0","category_id":0,"cx":0.5,"cy":0.5,"w":0.2,"h":0.2}]}}'
```

Reset to the imported labels (same `expected_version` rules):

```bash
curl -s -X POST http://localhost:8787/api/images/labels/reset \
  -H 'Content-Type: application/json' \
  -H 'Origin: http://localhost:8787' \
  -H 'Cookie: drs_session=...' \
  -d '{"image_url":"https://images.example.com/smoke/p1-02.jpg","expected_version":2}'
```

Protected ingest accepts either an admin session or the `INGEST_TOKEN` bearer
token. Bearer requests do not need an `Origin` header:

```bash
curl -s -X POST http://localhost:8787/api/admin/ingest/images \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer $INGEST_TOKEN" \
  -d '{"dataset":{"slug":"my-dataset","name":"My Dataset"},
       "portion_size":1000,
       "categories":[{"id":0,"name":"beetle","color":"#4CAF50"}],
       "images":[{"image_key":"a.jpg","image_url":"https://.../a.jpg",
                  "r2_original_key":"my-dataset/a.jpg","labels_source":"yolo",
                  "labels_json":{"format":"normalized_v1","boxes":[]}}]}'
```

Ingest is idempotent per `image_key`. Re-import updates `imported_labels_json`
but never overwrites `labels_json` once `labels_edited_at` is set.


## Deployment

The Worker is deployed with Wrangler and expects a Cloudflare account with
remote D1 + R2 available (local dev runs against local/miniflare resources and
does not need real Cloudflare IDs).

### One-time setup

1. **R2 bucket** (public bucket is acceptable for v1):

   ```bash
   npx wrangler r2 bucket create <bucket-name>
   ```

   Set the bucket name in `wrangler.jsonc` under `r2_buckets[0].bucket_name`.

2. **D1 database:**

   ```bash
   npx wrangler d1 create dataset-review-studio
   ```

   Copy the returned `database_id` into `wrangler.jsonc` under
   `d1_databases[0].database_id`, then apply migrations:

   ```bash
   npm run db:migrate:remote
   ```

3. **Worker secrets** (high-entropy random values):

   ```bash
   npx wrangler secret put SETUP_TOKEN
   npx wrangler secret put CURSOR_SECRET
   npx wrangler secret put INGEST_TOKEN
   ```

4. **Worker vars** (non-secret, set in `wrangler.jsonc` or dashboard):

   - `APP_ORIGIN` — real deployment origin (e.g. `https://dataset-review-studio.example.com`)
   - `R2_PUBLIC_BASE_URL` — `https://pub-<account-id>.r2.dev` (or custom domain)
   - `SESSION_TTL_SECONDS`, `PBKDF2_ITERATIONS` — tuning knobs

### Deploy

```bash
npm run deploy
```

Wrangler auth is required (`npx wrangler login` or `CLOUDFLARE_API_TOKEN`).

### Post-deploy smoke

```bash
curl https://<worker-domain>/api/health
```

### Import + export flow (post-deploy)

```bash
python -m importer \
  --source /path/to/images \
  --labels-source /path/to/labels \
  --coco-json /path/to/annotations_coco.json \
  --dataset-slug <slug> \
  --format coco \
  --ingest-url https://<worker-domain>/api/admin/ingest/images \
  --ingest-token <INGEST_TOKEN> \
  --r2-endpoint https://<account-id>.r2.cloudflarestorage.com \
  --r2-access-key-id <key> \
  --r2-secret-access-key <secret> \
  --r2-bucket <bucket> \
  --r2-public-base-url https://pub-<account-id>.r2.dev
```

## Configuration

- `wrangler.jsonc` contains Worker, assets, D1, and R2 binding configuration. D1/R2 IDs are placeholders until you provision real resources.
- `.dev.vars.example` documents local Worker secrets. Copy it to `.dev.vars` for local development.
- Never commit `.dev.vars` or importer credentials.

## Legacy dese-url https://pub-<account-id>.r2.dev
```

## Configuration

- `wrangler.jsonc` contains Worker, assets, D1, and R2 binding configuration. D1/R2 IDs are placeholders until you provision real resources.
- `.dev.vars.example` documents local Worker secrets. Copy it to `.dev.vars` for local development.
- Never commit `.dev.vars` or importer credentials.

## Legacy desktop app

The original offline review tool (PySide6 + local SQLite) is archived at [`legacy/desktop/`](legacy/desktop/). See [`legacy/desktop/README.md`](legacy/desktop/README.md) for its old run instructions.
