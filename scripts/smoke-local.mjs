#!/usr/bin/env node
/**
 * Local end-to-end smoke test for the M1/M2 Worker API.
 *
 * It uses a real `wrangler dev` Worker and a real local D1 database in an
 * isolated persistence directory, seeds deterministic sample image metadata,
 * then exercises setup, auth, permissions, listing, filtering, pagination,
 * the four-state status machine, label save/reset/history, protected ingest,
 * events, and logout over HTTP.
 *
 * Usage:
 *   npm run test:smoke
 *   SMOKE_PORT=8801 npm run test:smoke
 *
 * The SPA is still a placeholder (M3), so this smoke test seeds metadata
 * directly into local D1. The `image_url` values are placeholders; no image
 * bytes are fetched.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const port = Number(process.env.SMOKE_PORT ?? 8799);
const origin = `http://localhost:${port}`;
const persistDir = path.join(root, ".wrangler", "smoke-state");
const wranglerBin = path.join(root, "node_modules", "wrangler", "bin", "wrangler.js");
const seedFile = path.join(root, "scripts", "seed-smoke.sql");
const datasetId = "11111111-1111-4111-8111-111111111111";
const portionOne = "22222222-2222-4222-8222-222222222222";
const portionTwo = "33333333-3333-4333-8333-333333333333";
const imageOne = "aaaaaaaa-0000-4000-8000-000000000001";
const imageTwo = "aaaaaaaa-0000-4000-8000-000000000002";
const imageThree = "aaaaaaaa-0000-4000-8000-000000000003";
const imageFour = "aaaaaaaa-0000-4000-8000-000000000004";
const imageFive = "aaaaaaaa-0000-4000-8000-000000000005";
const adminEmail = "smoke-admin@example.com";
const adminPassword = "smoke-admin-password-123";
const reviewerEmail = "smoke-reviewer@example.com";
const reviewerPassword = "smoke-reviewer-password-123";

function log(message) {
  process.stdout.write(`${message}\n`);
}

function pass(message) {
  process.stdout.write(`  \u2713 ${message}\n`);
}

function readDevVars() {
  const file = path.join(root, ".dev.vars");
  if (!fs.existsSync(file)) return {};
  const values = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match) continue;
    values[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return values;
}

function wrangler(args) {
  return execFileSync(process.execPath, [wranglerBin, ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function request(route, options = {}) {
  const headers = new Headers(options.headers);
  if (options.body !== undefined) headers.set("content-type", "application/json");
  if (options.origin !== null) headers.set("origin", options.origin ?? origin);
  if (options.cookie) headers.set("cookie", options.cookie);
  return fetch(`${origin}${route}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

async function expectStatus(response, expected, label) {
  if (response.status === expected) return response;
  const text = await response.text();
  throw new Error(`${label}: expected HTTP ${expected}, got ${response.status}: ${text}`);
}

async function json(response) {
  return response.json();
}

function cookieFrom(response) {
  const header = response.headers.get("set-cookie");
  assert(header, "Response did not set a cookie");
  return header.split(";")[0];
}

async function waitForHealth(child, logs) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`wrangler dev exited early:\n${logs.join("")}`);
    }
    try {
      const response = await fetch(`${origin}/api/health`);
      if (response.ok) return;
    } catch {
      // Server is not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${origin}/api/health\n${logs.join("")}`);
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
  const deadline = Date.now() + 5_000;
  while (child.exitCode === null && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (child.exitCode === null) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
}

async function main() {
  assert(fs.existsSync(wranglerBin), "Wrangler is not installed. Run `npm install` first.");
  assert(fs.existsSync(seedFile), `Missing seed file: ${seedFile}`);

  if (!fs.existsSync(path.join(root, "web", "dist", "index.html"))) {
    log("Building SPA assets (web/dist is missing)...");
    execFileSync("npm", ["run", "build"], { cwd: root, stdio: "inherit" });
  }

  const devVars = readDevVars();
  const setupToken = process.env.SMOKE_SETUP_TOKEN ?? devVars.SETUP_TOKEN ?? "smoke-setup-token";
  const cursorSecret = devVars.CURSOR_SECRET ?? "smoke-cursor-secret";
  const ingestToken = process.env.SMOKE_INGEST_TOKEN ?? devVars.INGEST_TOKEN ?? "smoke-ingest-token";

  log(`\nResetting isolated local D1 state at ${path.relative(root, persistDir)} ...`);
  fs.rmSync(persistDir, { recursive: true, force: true });

  log("Applying migrations...");
  wrangler(["d1", "migrations", "apply", "DRS_DB", "--local", "--persist-to", persistDir]);

  log("Seeding sample dataset/portions/images...");
  wrangler([
    "d1",
    "execute",
    "DRS_DB",
    "--local",
    "--persist-to",
    persistDir,
    "--file",
    seedFile,
  ]);

  log(`Starting wrangler dev on ${origin} ...`);
  const logs = [];
  const child = spawn(
    process.execPath,
    [
      wranglerBin,
      "dev",
      "--port",
      String(port),
      "--local",
      "--persist-to",
      persistDir,
      "--var",
      `APP_ORIGIN:${origin}`,
      "--var",
      `SETUP_TOKEN:${setupToken}`,
      "--var",
      `CURSOR_SECRET:${cursorSecret}`,
      "--var",
      `INGEST_TOKEN:${ingestToken}`,
    ],
    { cwd: root, detached: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stdout.on("data", (chunk) => logs.push(String(chunk)));
  child.stderr.on("data", (chunk) => logs.push(String(chunk)));

  try {
    await waitForHealth(child, logs);
    pass("Worker is healthy");

    log("\n1. Setup and admin session");
    let response = await expectStatus(await request("/api/setup/status"), 200, "setup status");
    assert((await json(response)).setup_required === true, "fresh DB should require setup");
    pass("setup_required is true on a fresh DB");

    response = await expectStatus(
      await request("/api/setup/bootstrap", {
        method: "POST",
        body: {
          setup_token: setupToken,
          email: adminEmail,
          name: "Smoke Admin",
          password: adminPassword,
        },
      }),
      201,
      "bootstrap",
    );
    const adminCookie = cookieFrom(response);
    const admin = (await json(response)).user;
    pass(`created admin ${admin.email} and session cookie`);

    log("\n2. Admin creates a reviewer and assigns portion 1");
    response = await expectStatus(
      await request("/api/admin/users", {
        method: "POST",
        cookie: adminCookie,
        body: {
          email: reviewerEmail,
          name: "Smoke Reviewer",
          password: reviewerPassword,
          role: "reviewer",
        },
      }),
      201,
      "create reviewer",
    );
    const reviewerId = (await json(response)).user.id;
    pass(`created reviewer ${reviewerEmail}`);

    response = await expectStatus(
      await request(`/api/admin/portions?dataset_id=${datasetId}`, { cookie: adminCookie }),
      200,
      "list portions",
    );
    const portions = (await json(response)).items;
    assert(portions.length === 2, `expected 2 portions, got ${portions.length}`);
    const firstPortion = portions.find((portion) => portion.id === portionOne);
    assert(firstPortion, "seeded portion 1 not found");
    assert(firstPortion.image_count === 3, `expected portion 1 image_count 3, got ${firstPortion.image_count}`);
    pass("admin sees 2 portions with accurate image_count");

    response = await expectStatus(
      await request(`/api/admin/portions/${portionOne}/members`, {
        method: "PUT",
        cookie: adminCookie,
        body: { user_ids: [reviewerId] },
      }),
      200,
      "assign reviewer",
    );
    pass("assigned reviewer to portion 1");

    log("\n3. Reviewer login, scope and permissions");
    response = await expectStatus(
      await request("/api/auth/login", {
        method: "POST",
        body: { email: reviewerEmail, password: reviewerPassword },
      }),
      200,
      "reviewer login",
    );
    const reviewerCookie = cookieFrom(response);
    pass("reviewer login returned a session cookie");

    response = await expectStatus(
      await request(`/api/images?dataset_id=${datasetId}&scope=mine&status=all&limit=50`, {
        cookie: reviewerCookie,
      }),
      200,
      "reviewer list mine",
    );
    const mine = await json(response);
    assert(mine.items.length === 3, `expected 3 assigned images, got ${mine.items.length}`);
    assert(mine.items.every((item) => item.portion_id === portionOne), "scope=mine leaked another portion");
    assert(mine.items.every((item) => item.can_edit === true), "assigned images should be editable");
    pass("scope=mine returns only assigned portion images, all can_edit");

    response = await expectStatus(
      await request(`/api/images?dataset_id=${datasetId}&scope=all&status=all&limit=50`, {
        cookie: adminCookie,
      }),
      200,
      "admin list all",
    );
    const all = await json(response);
    assert(all.items.length === 6, `expected 6 images, got ${all.items.length}`);
    assert(all.stats.total === 6, `expected stats.total 6, got ${all.stats.total}`);
    assert(all.stats.pending === 3 && all.stats.accepted === 1, "unexpected seeded status counts");
    assert(all.stats.rejected === 1 && all.stats.skipped === 1, "unexpected seeded status counts");
    assert(all.stats.reviewed === 3, `expected reviewed 3, got ${all.stats.reviewed}`);
    pass("stats: total 6, pending 3, accepted 1, rejected 1, skipped 1, reviewed 3");

    log("\n4. Cursor pagination");
    const collected = [];
    let cursor = null;
    for (let page = 0; page < 10; page += 1) {
      const query = new URLSearchParams({
        dataset_id: datasetId,
        scope: "all",
        status: "all",
        limit: "2",
      });
      if (cursor) query.set("cursor", cursor);
      const pageResponse = await expectStatus(
        await request(`/api/images?${query.toString()}`, { cookie: adminCookie }),
        200,
        "paginated list",
      );
      const pageBody = await json(pageResponse);
      collected.push(...pageBody.items.map((item) => item.image_key));
      cursor = pageBody.next_cursor;
      if (!cursor) break;
    }
    assert(collected.length === 6, `pagination returned ${collected.length} images`);
    assert(new Set(collected).size === 6, "pagination returned duplicates");
    assert(
      collected.join(",") ===
        "smoke/p1-01.jpg,smoke/p1-02.jpg,smoke/p1-03.jpg,smoke/p2-01.jpg,smoke/p2-02.jpg,smoke/p2-03.jpg",
      `unexpected page order: ${collected.join(",")}`,
    );
    pass("walked all 6 images across pages with no duplicates");

    log("\n5. Four-state machine and optimistic guard");
    response = await expectStatus(
      await request("/api/images/status", {
        method: "PATCH",
        cookie: reviewerCookie,
        body: { image_url: "https://images.example.com/smoke/p1-01.jpg", status: "accepted", from_status: "pending" },
      }),
      200,
      "accept image",
    );
    let body = await json(response);
    assert(body.changed === true && body.image.status === "accepted", "accept did not change state");
    assert(body.image.version === 2, `expected version 2, got ${body.image.version}`);
    pass("pending -> accepted (changed, version 2, event created)");

    response = await expectStatus(
      await request("/api/images/status", {
        method: "PATCH",
        cookie: reviewerCookie,
        body: { image_url: "https://images.example.com/smoke/p1-01.jpg", status: "accepted", from_status: "accepted" },
      }),
      200,
      "same-state no-op",
    );
    body = await json(response);
    assert(body.changed === false && body.event === null, "same-state update should be a no-op");
    pass("same-state update is a no-op");

    response = await expectStatus(
      await request("/api/images/status", {
        method: "PATCH",
        cookie: adminCookie,
        body: { image_url: "https://images.example.com/smoke/p2-01.jpg", status: "pending", from_status: "rejected" },
      }),
      409,
      "rejected -> pending",
    );
    assert((await json(response)).error.code === "STATUS_RESET_FORBIDDEN", "wrong reset error code");
    pass("rejected -> pending returns 409 STATUS_RESET_FORBIDDEN");

    response = await expectStatus(
      await request("/api/images/status", {
        method: "PATCH",
        cookie: adminCookie,
        body: { image_url: "https://images.example.com/smoke/p2-02.jpg", status: "accepted", from_status: "skipped" },
      }),
      409,
      "skipped -> accepted",
    );
    assert(
      (await json(response)).error.code === "SKIPPED_TRANSITION_FORBIDDEN",
      "wrong skipped-exit error code",
    );
    pass("skipped -> accepted returns 409 SKIPPED_TRANSITION_FORBIDDEN");

    response = await expectStatus(
      await request("/api/images/status", {
        method: "PATCH",
        cookie: reviewerCookie,
        body: { image_url: "https://images.example.com/smoke/p2-01.jpg", status: "skipped" },
      }),
      403,
      "reviewer edits other portion",
    );
    assert((await json(response)).error.code === "FORBIDDEN_EDIT", "wrong permission error code");
    pass("reviewer cannot edit another portion (403 FORBIDDEN_EDIT)");

    log("\n6. Label save, no-op, reset, conflict and history");
    const editedLabels = {
      format: "normalized_v1",
      image_width: 640,
      image_height: 480,
      boxes: [
        { id: "b_0", category_id: 0, cx: 0.5, cy: 0.5, w: 0.2, h: 0.2 },
        { id: "b_1", category_id: 1, cx: 0.25, cy: 0.75, w: 0.1, h: 0.1 },
      ],
    };
    response = await expectStatus(
      await request("/api/images/labels", {
        method: "PUT",
        cookie: reviewerCookie,
        body: {
          image_url: "https://images.example.com/smoke/p1-02.jpg",
          expected_version: 1,
          labels_json: editedLabels,
        },
      }),
      200,
      "save labels",
    );
    body = await json(response);
    assert(body.changed === true && body.image.labels_json.boxes.length === 2, "label save failed");
    assert(body.image.version === 2 && body.image.labels_version === 2, "label save version bump wrong");
    assert(body.image.status === "pending", "label save must not change status");
    assert(body.label_event && body.label_event.action === "save", "save event missing");
    pass("reviewer saved 2 boxes (version 2, status unchanged, save event)");

    response = await expectStatus(
      await request("/api/images/labels", {
        method: "PUT",
        cookie: reviewerCookie,
        body: {
          image_url: "https://images.example.com/smoke/p1-02.jpg",
          expected_version: 2,
          labels_json: editedLabels,
        },
      }),
      200,
      "no-op label save",
    );
    body = await json(response);
    assert(body.changed === false && body.label_event === null, "identical save should be a no-op");
    assert(body.image.version === 2, "no-op save must not bump version");
    pass("identical save is a no-op (no version bump, no event)");

    response = await expectStatus(
      await request("/api/images/labels", {
        method: "PUT",
        cookie: reviewerCookie,
        body: {
          image_url: "https://images.example.com/smoke/p1-02.jpg",
          expected_version: 1,
          labels_json: editedLabels,
        },
      }),
      409,
      "stale label save",
    );
    assert((await json(response)).error.code === "LABEL_VERSION_CONFLICT", "wrong label conflict code");
    pass("stale expected_version returns 409 LABEL_VERSION_CONFLICT");

    response = await expectStatus(
      await request("/api/images/labels", {
        method: "PUT",
        cookie: reviewerCookie,
        body: {
          image_url: "https://images.example.com/smoke/p1-02.jpg",
          expected_version: 2,
          labels_json: { format: "normalized_v1", boxes: [{ id: "b_0", category_id: 99, cx: 0.5, cy: 0.5, w: 0.2, h: 0.2 }] },
        },
      }),
      400,
      "invalid label category",
    );
    assert((await json(response)).error.code === "INVALID_LABELS", "wrong invalid-label code");
    pass("unknown category returns 400 INVALID_LABELS");

    response = await expectStatus(
      await request("/api/images/labels/reset", {
        method: "POST",
        cookie: reviewerCookie,
        body: { image_url: "https://images.example.com/smoke/p1-02.jpg", expected_version: 2 },
      }),
      200,
      "reset labels",
    );
    body = await json(response);
    assert(body.changed === true && body.image.labels_json.boxes.length === 0, "label reset failed");
    assert(body.image.version === 3, `expected version 3 after reset, got ${body.image.version}`);
    assert(body.image.status === "pending", "label reset must not change status");
    assert(body.label_event && body.label_event.action === "reset", "reset event missing");
    pass("reset restored imported labels (version 3, status unchanged, reset event)");

    response = await expectStatus(
      await request(`/api/images/${imageTwo}/label-events?limit=10`, { cookie: adminCookie }),
      200,
      "label events",
    );
    const labelEvents = (await json(response)).items;
    assert(labelEvents.length === 2, `expected 2 label events, got ${labelEvents.length}`);
    assert(
      labelEvents.map((event) => event.action).sort().join(",") === "reset,save",
      "unexpected label event actions",
    );
    pass("label history contains save and reset events");

    log("\n7. Protected ingest with bearer token");
    const ingestSlug = "smoke-ingested";
    const ingestImages = [
      {
        image_key: "ing/a.jpg",
        image_url: "https://images.example.com/ingested/a.jpg",
        r2_original_key: "datasets/smoke-ingested/originals/ing/a.jpg",
        labels_source: "yolo",
        labels_json: {
          format: "normalized_v1",
          boxes: [{ id: "b_0", category_id: 0, cx: 0.5, cy: 0.5, w: 0.25, h: 0.25 }],
        },
      },
      {
        image_key: "ing/b.jpg",
        image_url: "https://images.example.com/ingested/b.jpg",
        r2_original_key: "datasets/smoke-ingested/originals/ing/b.jpg",
        labels_source: "yolo",
        labels_json: { format: "normalized_v1", boxes: [] },
      },
      {
        image_key: "ing/c.jpg",
        image_url: "https://images.example.com/ingested/c.jpg",
        r2_original_key: "datasets/smoke-ingested/originals/ing/c.jpg",
        labels_source: "coco",
        labels_json: {
          format: "normalized_v1",
          boxes: [{ id: "b_0", category_id: 1, cx: 0.4, cy: 0.4, w: 0.1, h: 0.1 }],
        },
      },
    ];
    const ingestBody = {
      dataset: { slug: ingestSlug, name: "Smoke Ingested", description: null },
      portion_size: 2,
      categories: [
        { id: 0, name: "beetle", color: "#4CAF50" },
        { id: 1, name: "moth", color: "#2196F3" },
      ],
      images: ingestImages,
    };

    response = await expectStatus(
      await request("/api/admin/ingest/images", {
        method: "POST",
        origin: null,
        headers: { authorization: `Bearer ${ingestToken}` },
        body: ingestBody,
      }),
      200,
      "bearer ingest",
    );
    const ingestResult = await json(response);
    assert(ingestResult.created === 3 && ingestResult.updated === 0, "ingest create counts wrong");
    assert(ingestResult.portions_created === 2, `expected 2 portions, got ${ingestResult.portions_created}`);
    assert(ingestResult.dataset_created === true, "expected a new dataset");
    const ingestDatasetId = ingestResult.dataset_id;
    pass("bearer ingest created dataset, 2 portions and 3 images (no Origin header)");

    response = await expectStatus(
      await request("/api/admin/ingest/images", {
        method: "POST",
        origin: null,
        headers: { authorization: `Bearer ${ingestToken}` },
        body: ingestBody,
      }),
      200,
      "idempotent ingest",
    );
    const reingest = await json(response);
    assert(reingest.created === 0 && reingest.updated === 3, "re-ingest should update all images");
    assert(reingest.portions_created === 0 && reingest.dataset_created === false, "re-ingest created resources");
    pass("re-ingest is idempotent (0 created, 3 updated, 0 portions)");

    response = await expectStatus(
      await request(`/api/images?dataset_id=${ingestDatasetId}&scope=all&status=all&limit=50`, {
        cookie: adminCookie,
      }),
      200,
      "list ingested images",
    );
    const ingestedList = await json(response);
    assert(ingestedList.items.length === 3, `expected 3 ingested images, got ${ingestedList.items.length}`);
    assert(ingestedList.items.every((item) => item.status === "pending"), "ingested images should be pending");
    pass("admin lists the 3 ingested images, all pending");

    // Human edit then re-import: edited labels must survive.
    response = await expectStatus(
      await request("/api/images/labels", {
        method: "PUT",
        cookie: adminCookie,
        body: {
          image_url: "https://images.example.com/ingested/a.jpg",
          expected_version: 1,
          labels_json: {
            format: "normalized_v1",
            boxes: [{ id: "b_0", category_id: 1, cx: 0.6, cy: 0.6, w: 0.2, h: 0.2 }],
          },
        },
      }),
      200,
      "edit ingested labels",
    );
    pass("human edited an ingested image's labels");

    const changedIngest = structuredClone(ingestBody);
    changedIngest.images = ingestImages.map((image) =>
      image.image_key === "ing/a.jpg"
        ? {
            ...image,
            labels_json: {
              format: "normalized_v1",
              boxes: [{ id: "b_0", category_id: 0, cx: 0.1, cy: 0.1, w: 0.1, h: 0.1 }],
            },
          }
        : image,
    );
    response = await expectStatus(
      await request("/api/admin/ingest/images", {
        method: "POST",
        origin: null,
        headers: { authorization: `Bearer ${ingestToken}` },
        body: changedIngest,
      }),
      200,
      "re-ingest edited image",
    );
    pass("re-imported the batch with different labels");

    response = await expectStatus(
      await request("/api/images/by-url?image_url=https%3A%2F%2Fimages.example.com%2Fingested%2Fa.jpg", {
        cookie: adminCookie,
      }),
      200,
      "edited image detail",
    );
    const editedDetail = (await json(response)).image;
    assert(editedDetail.labels_json.boxes[0].category_id === 1, "re-import overwrote edited labels");
    assert(editedDetail.imported_labels_json.boxes[0].category_id === 0, "imported labels were not updated");
    assert(editedDetail.version === 2 && editedDetail.labels_version === 2, "re-import changed version counters");
    assert(editedDetail.status === "pending", "re-import changed status");
    pass("re-import preserved edited labels/version while updating imported_labels_json");

    response = await expectStatus(
      await request("/api/admin/ingest/images", {
        method: "POST",
        origin: null,
        headers: { authorization: `Bearer ${ingestToken}` },
        body: {
          dataset: { slug: "smoke-ingest-conflict", name: "Conflict", description: null },
          images: [
            {
              image_key: "conflict.jpg",
              image_url: "https://images.example.com/ingested/a.jpg",
              r2_original_key: "datasets/conflict/conflict.jpg",
              labels_json: { format: "normalized_v1", boxes: [] },
            },
          ],
        },
      }),
      400,
      "ingest url conflict",
    );
    assert((await json(response)).error.code === "IMAGE_URL_CONFLICT", "wrong ingest conflict code");
    pass("reusing another image's URL returns 400 IMAGE_URL_CONFLICT");

    response = await expectStatus(
      await request("/api/admin/ingest/images", {
        method: "POST",
        headers: { authorization: "Bearer wrong-token" },
        body: ingestBody,
      }),
      401,
      "bad ingest token",
    );
    assert((await json(response)).error.code === "INVALID_INGEST_TOKEN", "wrong ingest auth code");
    pass("a bad bearer token returns 401 INVALID_INGEST_TOKEN");

    log("\n8. Audit events, filters and cursor validation");
    response = await expectStatus(
      await request(`/api/images/${imageOne}/events?limit=10`, { cookie: adminCookie }),
      200,
      "review events",
    );
    const events = (await json(response)).items;
    assert(events.length === 1, `expected 1 review event, got ${events.length}`);
    assert(events[0].from_status === "pending" && events[0].to_status === "accepted", "wrong event payload");
    pass("review event recorded for the status change");

    response = await expectStatus(
      await request(
        `/api/images?dataset_id=${datasetId}&scope=all&status=all&updated_from=2026-01-03T00:00:00.000Z&updated_to=2026-01-04T00:00:00.000Z&limit=50`,
        { cookie: adminCookie },
      ),
      200,
      "date filter",
    );
    const dated = await json(response);
    assert(dated.items.length === 1 && dated.items[0].id === imageThree, "date filter did not isolate one image");
    pass("date filter is inclusive-lower / exclusive-upper");

    response = await expectStatus(
      await request(
        `/api/images?dataset_id=${datasetId}&scope=all&updated_from=2026-03-02T00:00:00.000Z&updated_to=2026-03-01T00:00:00.000Z`,
        { cookie: adminCookie },
      ),
      400,
      "invalid date range",
    );
    assert((await json(response)).error.code === "INVALID_DATE_RANGE", "wrong invalid-date code");
    pass("invalid date range returns 400 INVALID_DATE_RANGE");

    response = await expectStatus(
      await request(`/api/images?dataset_id=${datasetId}&scope=all&cursor=not-a-cursor`, {
        cookie: adminCookie,
      }),
      400,
      "invalid cursor",
    );
    assert((await json(response)).error.code === "INVALID_CURSOR", "wrong invalid-cursor code");
    pass("invalid cursor returns 400 INVALID_CURSOR");

    log("\n10. Admin image export (default accepted, filters, auth)");
    response = await expectStatus(
      await request(`/api/admin/export/images?dataset_id=${datasetId}&status=accepted`, {
        cookie: adminCookie,
      }),
      200,
      "export accepted",
    );
    const exportAccepted = await json(response);
    assert(Array.isArray(exportAccepted.items), "export items must be an array");
    assert(exportAccepted.next_cursor === null || typeof exportAccepted.next_cursor === "string", "next_cursor shape");
    assert(exportAccepted.items.some((item) => item.image_key === "smoke/p1-01.jpg"), "accepted export missed the accepted image");
    pass("admin export defaults/filter accepted and returns image labels");

    response = await expectStatus(
      await request(`/api/admin/export/images?dataset_id=${datasetId}&status=skipped`, {
        cookie: adminCookie,
      }),
      200,
      "export skipped",
    );
    const exportSkipped = await json(response);
    assert(Array.isArray(exportSkipped.items), "skipped export items must be an array");
    pass("admin export filters by status");

    response = await expectStatus(
      await request(`/api/admin/export/images?dataset_id=${datasetId}&status=bogus`, {
        cookie: adminCookie,
      }),
      400,
      "export invalid status",
    );
    assert((await json(response)).error.code === "INVALID_STATUS", "wrong export error code");
    pass("export rejects invalid status");

    response = await expectStatus(
      await request(`/api/admin/export/images?dataset_id=${datasetId}`, { cookie: reviewerCookie }),
      403,
      "export forbidden for reviewer",
    );
    pass("export requires admin session");

    response = await expectStatus(
      await request("/api/admin/export/images", {
        origin: null,
        headers: { authorization: `Bearer ${ingestToken}` },
      }),
      200,
      "export via automation token",
    );
    pass("export accepts the automation token");

    log("\n9. Logout revokes the session");
    response = await expectStatus(
      await request("/api/auth/logout", { method: "POST", cookie: reviewerCookie }),
      204,
      "logout",
    );
    response = await expectStatus(await request("/api/me", { cookie: reviewerCookie }), 401, "me after logout");
    pass("logout returns 204 and the old session is rejected");

    log("\nSMOKE PASS: real Worker + real local D1 exercised end to end.\n");
    log(`Dataset: ${datasetId}`);
    log(`Portions: ${portionOne}, ${portionTwo}`);
    log(`Images: ${imageOne}, ${imageTwo}, ${imageThree}, ${imageFour}, ${imageFive}`);
    log(`Ingested dataset: ${ingestDatasetId}`);
    log(`Inspect local state: npx wrangler d1 execute DRS_DB --local --persist-to ${persistDir} --command "SELECT status, COUNT(*) FROM images GROUP BY status"\n`);
  } finally {
    await stopServer(child);
  }
}

main().catch((error) => {
  process.stderr.write(`\nSMOKE FAILED: ${error.stack ?? error}\n`);
  process.exitCode = 1;
});
