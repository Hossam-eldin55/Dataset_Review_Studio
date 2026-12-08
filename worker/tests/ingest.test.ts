import { describe, expect, it } from "vitest";
import { uuidv5 } from "../src/lib/crypto";
import { PORTION_NAMESPACE } from "../src/db/ingest";
import {
  INGEST_TOKEN,
  changeStatus,
  createFixture,
  getImageLabels,
  ingestImages,
  ingestPayload,
  responseJson,
  sampleLabels,
  saveLabels,
  testEnv,
  unique,
} from "./helpers/testEnv";
import type { Status } from "../src/types";

interface IngestResponse {
  dataset_id: string;
  dataset_created: boolean;
  upserted: number;
  created: number;
  updated: number;
  skipped: number;
  portions_created: number;
  warnings: string[];
}

interface ErrorBody {
  error: { code: string };
}

async function imageByKey(datasetId: string, imageKey: string) {
  return testEnv.DRS_DB.prepare(
    `SELECT id, dataset_id, portion_id, image_key, image_url, status, version,
            labels_json, imported_labels_json, labels_version, labels_edited_at
     FROM images WHERE dataset_id = ? AND image_key = ?`,
  )
    .bind(datasetId, imageKey)
    .first<{
      id: string;
      dataset_id: string;
      portion_id: string | null;
      image_key: string;
      image_url: string;
      status: Status;
      version: number;
      labels_json: string;
      imported_labels_json: string;
      labels_version: number;
      labels_edited_at: string | null;
    }>();
}

async function portionsFor(datasetId: string) {
  const result = await testEnv.DRS_DB.prepare(
    "SELECT id, ordinal, name, start_index, end_index FROM portions WHERE dataset_id = ? ORDER BY ordinal",
  )
    .bind(datasetId)
    .all<{ id: string; ordinal: number; name: string; start_index: number; end_index: number }>();
  return result.results;
}

async function datasetBySlug(slug: string) {
  return testEnv.DRS_DB.prepare("SELECT id, slug FROM datasets WHERE slug = ?")
    .bind(slug)
    .first<{ id: string; slug: string }>();
}

describe("ingest endpoint", () => {
  it("creates datasets, deterministic portions, and images with a bearer token", async () => {
    const slug = unique("ingest");
    const payload = ingestPayload({
      slug,
      portionSize: 2,
      images: [
        { image_key: "a.jpg", labels_json: sampleLabels([{ id: "b_0", category_id: 0 }]) },
        { image_key: "b.jpg", labels_json: sampleLabels([{ id: "b_0", category_id: 1 }]) },
        { image_key: "c.jpg" },
      ],
    });

    // Bearer requests must work without an Origin header.
    const res = await ingestImages(payload, { origin: null });
    expect(res.status).toBe(200);
    const body = await responseJson<IngestResponse>(res);
    expect(body.dataset_created).toBe(true);
    expect(body.created).toBe(3);
    expect(body.updated).toBe(0);
    expect(body.upserted).toBe(3);
    expect(body.portions_created).toBe(2);
    expect(body.warnings).toEqual([]);

    const dataset = await datasetBySlug(slug);
    expect(dataset?.id).toBe(body.dataset_id);

    const portions = await portionsFor(body.dataset_id);
    expect(portions).toHaveLength(2);
    expect(portions[0]).toMatchObject({
      ordinal: 0,
      name: "portion-0001",
      start_index: 0,
      end_index: 1,
    });
    expect(portions[1]).toMatchObject({
      ordinal: 1,
      name: "portion-0002",
      start_index: 2,
      end_index: 3,
    });
    expect(portions[0].id).toBe(
      await uuidv5(`${body.dataset_id}:0`, PORTION_NAMESPACE),
    );
    expect(portions[1].id).toBe(
      await uuidv5(`${body.dataset_id}:1`, PORTION_NAMESPACE),
    );

    const a = await imageByKey(body.dataset_id, "a.jpg");
    expect(a?.portion_id).toBe(portions[0].id);
    expect(a?.status).toBe("pending");
    expect(a?.version).toBe(1);
    expect(a?.labels_version).toBe(1);
    expect(JSON.parse(a!.labels_json).boxes[0]).toMatchObject({
      id: "b_0",
      category_id: 0,
      category_name: "beetle",
    });
    expect(a?.labels_json).toBe(a?.imported_labels_json);

    const c = await imageByKey(body.dataset_id, "c.jpg");
    expect(c?.portion_id).toBe(portions[1].id);
  });

  it("assigns explicit portion ordinals when provided", async () => {
    const slug = unique("ingest");
    const body = await responseJson<IngestResponse>(
      await ingestImages(
        ingestPayload({
          slug,
          portionSize: 100,
          images: [{ image_key: "x.jpg", portion_ordinal: 7 }],
        }),
      ),
    );
    expect(body.portions_created).toBe(1);
    const portions = await portionsFor(body.dataset_id);
    expect(portions).toHaveLength(1);
    expect(portions[0].ordinal).toBe(7);
    expect(portions[0].name).toBe("portion-0008");
    expect((await imageByKey(body.dataset_id, "x.jpg"))?.portion_id).toBe(portions[0].id);
  });

  it("is idempotent for repeated identical batches", async () => {
    const slug = unique("ingest");
    const payload = ingestPayload({
      slug,
      portionSize: 2,
      images: [{ image_key: "a.jpg" }, { image_key: "b.jpg" }, { image_key: "c.jpg" }],
    });

    const first = await responseJson<IngestResponse>(await ingestImages(payload));
    const before = await imageByKey(first.dataset_id, "a.jpg");

    const res = await ingestImages(payload);
    expect(res.status).toBe(200);
    const second = await responseJson<IngestResponse>(res);
    expect(second.dataset_created).toBe(false);
    expect(second.created).toBe(0);
    expect(second.updated).toBe(3);
    expect(second.upserted).toBe(3);
    expect(second.portions_created).toBe(0);

    const after = await imageByKey(first.dataset_id, "a.jpg");
    expect(after?.id).toBe(before?.id);
    expect(after?.version).toBe(before?.version);
    expect(after?.labels_version).toBe(before?.labels_version);
    expect(after?.labels_json).toBe(before?.labels_json);
  });

  it("never overwrites edited labels, status, or version", async () => {
    const fx = await createFixture();
    const slug = fx.datasetSlug;
    const datasetId = fx.datasetId;
    const imageUrl = "https://pub-test.r2.dev/reimport/protected.jpg";

    const first = await responseJson<IngestResponse>(
      await ingestImages(
        ingestPayload({
          slug,
          images: [
            {
              image_key: "protected.jpg",
              image_url: imageUrl,
              labels_json: sampleLabels([{ id: "b_0", category_id: 0 }]),
            },
          ],
        }),
      ),
    );
    expect(first.created).toBe(1);
    const ingested = await imageByKey(datasetId, "protected.jpg");
    expect(ingested?.id).toBeTruthy();

    // A human edits the labels and accepts the image.
    const edited = sampleLabels([{ id: "b_0", category_id: 1 }]);
    const saved = await saveLabels(fx.adminCookie, imageUrl, 1, edited);
    expect(saved.status).toBe(200);
    const status = await changeStatus(fx.adminCookie, imageUrl, "accepted");
    expect(status.status).toBe(200);
    const beforeReingest = await getImageLabels(ingested!.id);
    expect(beforeReingest.status).toBe("accepted");
    expect(beforeReingest.version).toBe(3);
    expect(beforeReingest.labels_version).toBe(2);

    // Re-import with different labels.
    const reimported = sampleLabels([{ id: "b_0", category_id: 0 }, { id: "b_1" }]);
    const res = await ingestImages(
      ingestPayload({
        slug,
        images: [
          { image_key: "protected.jpg", image_url: imageUrl, labels_json: reimported },
        ],
      }),
    );
    expect(res.status).toBe(200);
    const body = await responseJson<IngestResponse>(res);
    expect(body.updated).toBe(1);

    const after = await getImageLabels(ingested!.id);
    expect(after.status).toBe("accepted");
    expect(after.version).toBe(beforeReingest.version);
    expect(after.labels_version).toBe(beforeReingest.labels_version);
    expect(after.labels_json).toEqual(beforeReingest.labels_json);
    expect(after.labels_edited_at).not.toBeNull();
    expect(after.imported_labels_json.boxes).toHaveLength(2);
  });

  it("updates unedited labels and bumps labels_version only", async () => {
    const slug = unique("ingest");
    const imageUrl = `https://pub-test.r2.dev/${slug}/update.jpg`;
    const first = await responseJson<IngestResponse>(
      await ingestImages(
        ingestPayload({
          slug,
          images: [
            {
              image_key: "update.jpg",
              image_url: imageUrl,
              labels_json: sampleLabels([{ id: "b_0", category_id: 0 }]),
            },
          ],
        }),
      ),
    );
    const before = await imageByKey(first.dataset_id, "update.jpg");

    const res = await ingestImages(
      ingestPayload({
        slug,
        images: [
          {
            image_key: "update.jpg",
            image_url: imageUrl,
            labels_json: sampleLabels([{ id: "b_0", category_id: 1 }]),
          },
        ],
      }),
    );
    expect(res.status).toBe(200);

    const after = await imageByKey(first.dataset_id, "update.jpg");
    expect(after?.version).toBe(before?.version);
    expect(after?.labels_version).toBe((before?.labels_version ?? 0) + 1);
    expect(after?.status).toBe("pending");
    expect(after?.labels_edited_at).toBeNull();
    expect(JSON.parse(after!.labels_json).boxes[0].category_id).toBe(1);
    expect(after?.imported_labels_json).toBe(after?.labels_json);
  });

  it("rejects an image_url owned by a different image before creating the dataset", async () => {
    const slugA = unique("ingest");
    const sharedUrl = `https://pub-test.r2.dev/${slugA}/shared.jpg`;
    const first = await responseJson<IngestResponse>(
      await ingestImages(
        ingestPayload({
          slug: slugA,
          images: [{ image_key: "shared.jpg", image_url: sharedUrl }],
        }),
      ),
    );
    expect(first.created).toBe(1);

    const slugB = unique("ingest");
    const res = await ingestImages(
      ingestPayload({
        slug: slugB,
        images: [{ image_key: "other.jpg", image_url: sharedUrl }],
      }),
    );
    expect(res.status).toBe(400);
    expect((await responseJson<ErrorBody>(res)).error.code).toBe("IMAGE_URL_CONFLICT");
    expect(await datasetBySlug(slugB)).toBeNull();
  });

  it("skips duplicate image keys inside one batch", async () => {
    const slug = unique("ingest");
    const res = await ingestImages(
      ingestPayload({
        slug,
        images: [{ image_key: "dup.jpg" }, { image_key: "dup.jpg" }],
      }),
    );
    expect(res.status).toBe(200);
    const body = await responseJson<IngestResponse>(res);
    expect(body.created).toBe(1);
    expect(body.skipped).toBe(1);
    expect(body.warnings.some((warning) => warning.includes("dup.jpg"))).toBe(true);
  });

  it("rejects unknown categories in labels", async () => {
    const slug = unique("ingest");
    const res = await ingestImages(
      ingestPayload({
        slug,
        images: [
          {
            image_key: "bad.jpg",
            labels_json: sampleLabels([{ id: "b_0", category_id: 42 }]),
          },
        ],
      }),
    );
    expect(res.status).toBe(400);
    expect((await responseJson<ErrorBody>(res)).error.code).toBe("INVALID_LABELS");
    expect(await datasetBySlug(slug)).toBeNull();
  });

  it("authenticates with the ingest token or an admin session", async () => {
    const slug = unique("ingest");
    const payload = ingestPayload({ slug, images: [{ image_key: "auth.jpg" }] });

    // With a valid Origin (CSRF passes) the missing credentials produce 401.
    const noAuth = await ingestImages(payload, {
      token: null,
      origin: "http://localhost:8787",
    });
    expect(noAuth.status).toBe(401);
    expect((await responseJson<ErrorBody>(noAuth)).error.code).toBe("UNAUTHENTICATED");

    const wrongToken = await ingestImages(payload, { token: "nope", origin: null });
    expect(wrongToken.status).toBe(401);
    expect((await responseJson<ErrorBody>(wrongToken)).error.code).toBe(
      "INVALID_INGEST_TOKEN",
    );

    const fx = await createFixture();
    const reviewer = await ingestImages(payload, {
      token: null,
      cookie: fx.reviewerCookie,
      origin: "http://localhost:8787",
    });
    expect(reviewer.status).toBe(403);
    expect((await responseJson<ErrorBody>(reviewer)).error.code).toBe("FORBIDDEN");

    const admin = await ingestImages(payload, {
      token: null,
      cookie: fx.adminCookie,
      origin: "http://localhost:8787",
    });
    expect(admin.status).toBe(200);
    expect((await responseJson<IngestResponse>(admin)).created).toBe(1);
  });

  it("uses the configured token constant", () => {
    expect(INGEST_TOKEN).toBe("test-ingest-token");
  });
});
