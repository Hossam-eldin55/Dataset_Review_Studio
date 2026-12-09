import { env, SELF } from "cloudflare:test";
import type { Env } from "../../src/env";
import type { Category, Role, Status } from "../../src/types";
import { hashPassword, passwordIterations } from "../../src/db/users";
import { signJwt } from "../../src/lib/jwt";

export const testEnv = env as unknown as Env;
export const ORIGIN = "http://localhost:8787";
export const DEFAULT_PASSWORD = "correct-horse-battery";
export const SETUP_TOKEN = "test-setup-token";
export const INGEST_TOKEN = "test-ingest-token";

export interface ApiOptions {
  method?: string;
  body?: unknown;
  cookie?: string;
  origin?: string | null;
  headers?: HeadersInit;
  contentType?: string | null;
}

export async function api(path: string, options: ApiOptions = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  const method = options.method ?? "GET";
  if (options.body !== undefined) {
    const contentType =
      options.contentType === undefined ? "application/json" : options.contentType;
    if (contentType !== null) headers.set("Content-Type", contentType);
  }
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.set("Origin", origin);
  if (options.cookie) headers.set("Cookie", options.cookie);
  return SELF.fetch(`${ORIGIN}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

export function sessionTokenFromResponse(response: Response): string | null {
  const header = response.headers.get("set-cookie");
  if (!header) return null;
  const match = header.match(/drs_session=([^;]*)/);
  return match ? match[1] : null;
}

export function cookieFromResponse(response: Response): string {
  const token = sessionTokenFromResponse(response);
  if (!token) throw new Error("Response did not set a drs_session cookie");
  return `drs_session=${token}`;
}

/**
 * Build a correctly signed but already-expired JWT for an existing user.
 * Used to test stateless expiry without touching the old sessions table.
 */
export async function expiredCookie(email: string): Promise<string> {
  const user = await testEnv.DRS_DB.prepare(
    "SELECT id, email, name, role FROM users WHERE email_normalized = ?",
  )
    .bind(email.trim().toLowerCase())
    .first<{ id: string; email: string; name: string; role: Role }>();
  if (!user) throw new Error(`user ${email} not found`);

  const now = Math.floor(Date.now() / 1000);
  const token = await signJwt(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      iat: now - 7200,
      exp: now - 3600,
    },
    testEnv.JWT_SECRET ?? "test-jwt-secret-0123456789abcdef",
  );
  return `drs_session=${token}`;
}

export async function responseJson<T = any>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

let sequence = 0;
export function unique(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function bootstrapAdmin(options: {
  email?: string;
  name?: string;
  password?: string;
  setupToken?: string;
} = {}): Promise<{ response: Response; cookie: string; userId: string }> {
  const response = await api("/api/setup/bootstrap", {
    method: "POST",
    body: {
      setup_token: options.setupToken ?? SETUP_TOKEN,
      email: options.email ?? "admin@example.com",
      name: options.name ?? "Admin User",
      password: options.password ?? DEFAULT_PASSWORD,
    },
  });
  const body = await responseJson<{ user: { id: string } }>(response);
  return {
    response,
    cookie: cookieFromResponse(response),
    userId: body.user?.id,
  };
}

export async function login(
  email: string,
  password = DEFAULT_PASSWORD,
): Promise<{ response: Response; cookie: string }> {
  const response = await api("/api/auth/login", {
    method: "POST",
    body: { email, password },
  });
  return { response, cookie: sessionTokenFromResponse(response) ? cookieFromResponse(response) : "" };
}

export async function createUser(options: {
  email?: string;
  name?: string;
  role?: Role;
  password?: string;
  isDisabled?: boolean;
}): Promise<{ id: string; email: string; password: string; role: Role }> {
  const email = options.email ?? `${unique("user")}@example.com`;
  const body = {
    email,
    name: options.name ?? "Test User",
    role: options.role ?? "reviewer",
    password: options.password ?? DEFAULT_PASSWORD,
    isDisabled: options.isDisabled ?? false,
  };
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const passwordHash = await hashPassword(body.password, passwordIterations(testEnv.PBKDF2_ITERATIONS));
  await testEnv.DRS_DB.prepare(
    `INSERT INTO users
      (id,email,email_normalized,name,role,password_hash,password_salt,password_iterations,password_alg,is_disabled,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
  )
    .bind(
      id,
      body.email,
      body.email.toLowerCase(),
      body.name,
      body.role,
      passwordHash.hash,
      passwordHash.salt,
      passwordHash.iterations,
      passwordHash.alg,
      body.isDisabled ? 1 : 0,
      now,
      now,
    )
    .run();
  return { id, email: body.email, password: body.password, role: body.role };
}

export async function loginUser(
  email: string,
  password = DEFAULT_PASSWORD,
): Promise<string> {
  const result = await login(email, password);
  if (result.response.status !== 200) {
    throw new Error(`login failed: ${result.response.status} ${await result.response.text()}`);
  }
  return result.cookie;
}

export async function createDataset(options: {
  slug?: string;
  name?: string;
  categories?: Category[];
} = {}): Promise<{ id: string; slug: string; name: string }> {
  const id = crypto.randomUUID();
  const slug = options.slug ?? unique("dataset");
  const name = options.name ?? "Test Dataset";
  const now = new Date().toISOString();
  const categories =
    options.categories ?? [
      { id: 0, name: "beetle", color: "#4CAF50" },
      { id: 1, name: "moth", color: "#2196F3" },
    ];
  await testEnv.DRS_DB.prepare(
    `INSERT INTO datasets (id,name,slug,description,categories_json,default_portion_size,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?)`,
  )
    .bind(id, name, slug, null, JSON.stringify(categories), 1000, now, now)
    .run();
  return { id, slug, name };
}

export async function createPortion(options: {
  datasetId: string;
  ordinal?: number;
  name?: string;
  startIndex?: number;
  endIndex?: number;
  imageCount?: number;
}): Promise<{ id: string; name: string; ordinal: number }> {
  const ordinal = options.ordinal ?? 0;
  const id = crypto.randomUUID();
  const name = options.name ?? `portion-${String(ordinal + 1).padStart(4, "0")}`;
  const now = new Date().toISOString();
  await testEnv.DRS_DB.prepare(
    `INSERT INTO portions
      (id,dataset_id,name,slug,ordinal,start_index,end_index,image_count,is_active,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,1,?,?)`,
  )
    .bind(
      id,
      options.datasetId,
      name,
      name,
      ordinal,
      options.startIndex ?? ordinal * 1000,
      options.endIndex ?? ordinal * 1000 + 999,
      options.imageCount ?? 0,
      now,
      now,
    )
    .run();
  return { id, name, ordinal };
}

export async function assignPortion(
  portionId: string,
  userId: string,
  assignedBy: string | null = null,
): Promise<void> {
  await testEnv.DRS_DB.prepare(
    `UPDATE users
     SET portion_id = ?, portion_assigned_by = ?, portion_assigned_at = ?
     WHERE id = ?`,
  )
    .bind(portionId, assignedBy, new Date().toISOString(), userId)
    .run();
}

export interface TestImage {
  id: string;
  imageKey: string;
  imageUrl: string;
  status: Status;
}

export async function createImage(options: {
  datasetId: string;
  datasetSlug: string;
  portionId?: string | null;
  key?: string;
  status?: Status;
  updatedAt?: string;
  createdAt?: string;
  version?: number;
  imageUrl?: string;
  filename?: string;
}): Promise<TestImage> {
  const key = options.key ?? unique("img") + ".jpg";
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const imageUrl =
    options.imageUrl ??
    `https://pub-test.r2.dev/datasets/${options.datasetSlug}/originals/${encodeURIComponent(key)}`;
  const status = options.status ?? "pending";
  const filename = options.filename ?? key.split("/").pop() ?? key;
  await testEnv.DRS_DB.prepare(
    `INSERT INTO images
      (id,dataset_id,portion_id,image_key,image_url,thumb_url,r2_original_key,r2_thumb_key,r2_label_key,
       source_relative_path,filename,width,height,bytes,mime_type,status,labels_json,imported_labels_json,
       labels_version,labels_source,labels_edited_at,labels_edited_by,version,last_reviewed_at,last_reviewed_by,
       created_at,updated_at)
     VALUES (?,?,?,?,?,NULL,?,NULL,NULL,?,?,100,100,1000,'image/jpeg',?,?,?,1,'yolo',NULL,NULL,?,NULL,NULL,?,?)`,
  )
    .bind(
      id,
      options.datasetId,
      options.portionId ?? null,
      key,
      imageUrl,
      `datasets/${options.datasetSlug}/originals/${key}`,
      key,
      filename,
      status,
      JSON.stringify({ format: "normalized_v1", boxes: [] }),
      JSON.stringify({ format: "normalized_v1", boxes: [] }),
      options.version ?? 1,
      options.createdAt ?? now,
      options.updatedAt ?? now,
    )
    .run();
  return { id, imageKey: key, imageUrl, status };
}

export async function getImage(id: string): Promise<{
  status: Status;
  version: number;
  updated_at: string;
  last_reviewed_at: string | null;
  last_reviewed_by: string | null;
}> {
  const row = await testEnv.DRS_DB.prepare(
    "SELECT status,version,updated_at,last_reviewed_at,last_reviewed_by FROM images WHERE id = ?",
  )
    .bind(id)
    .first<{
      status: Status;
      version: number;
      updated_at: string;
      last_reviewed_at: string | null;
      last_reviewed_by: string | null;
    }>();
  if (!row) throw new Error(`image ${id} not found`);
  return row;
}

export async function countReviewEvents(imageId: string): Promise<number> {
  const row = await testEnv.DRS_DB.prepare(
    "SELECT COUNT(*) AS n FROM review_events WHERE image_id = ?",
  )
    .bind(imageId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export async function reviewEventCountForStatuses(
  imageId: string,
  fromStatus: Status,
  toStatus: Status,
): Promise<number> {
  const row = await testEnv.DRS_DB.prepare(
    "SELECT COUNT(*) AS n FROM review_events WHERE image_id = ? AND from_status = ? AND to_status = ?",
  )
    .bind(imageId, fromStatus, toStatus)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export async function changeStatus(
  cookie: string,
  imageUrl: string,
  status: Status,
  fromStatus?: Status,
): Promise<Response> {
  return api("/api/images/status", {
    method: "PATCH",
    cookie,
    body: {
      image_url: imageUrl,
      status,
      ...(fromStatus ? { from_status: fromStatus } : {}),
    },
  });
}

export interface TestImageLabels {
  labels_json: { format: string; boxes: Array<Record<string, unknown>>; [key: string]: unknown };
  imported_labels_json: {
    format: string;
    boxes: Array<Record<string, unknown>>;
    [key: string]: unknown;
  };
  labels_version: number;
  labels_edited_at: string | null;
  labels_edited_by: string | null;
  status: Status;
  version: number;
}

export async function getImageLabels(id: string): Promise<TestImageLabels> {
  const row = await testEnv.DRS_DB.prepare(
    `SELECT labels_json, imported_labels_json, labels_version, labels_edited_at,
            labels_edited_by, status, version
     FROM images WHERE id = ?`,
  )
    .bind(id)
    .first<{
      labels_json: string;
      imported_labels_json: string;
      labels_version: number;
      labels_edited_at: string | null;
      labels_edited_by: string | null;
      status: Status;
      version: number;
    }>();
  if (!row) throw new Error(`image ${id} not found`);
  return {
    ...row,
    labels_json: JSON.parse(row.labels_json),
    imported_labels_json: JSON.parse(row.imported_labels_json),
  };
}

export async function countLabelEvents(imageId: string): Promise<number> {
  const row = await testEnv.DRS_DB.prepare(
    "SELECT COUNT(*) AS n FROM label_events WHERE image_id = ?",
  )
    .bind(imageId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export function sampleLabels(
  boxes: Array<{ id?: string; category_id?: number; cx?: number; cy?: number; w?: number; h?: number }> = [
    { id: "b_0", category_id: 0, cx: 0.5, cy: 0.5, w: 0.2, h: 0.2 },
  ],
): { format: "normalized_v1"; boxes: Array<Record<string, unknown>> } {
  return {
    format: "normalized_v1",
    boxes: boxes.map((box) => ({
      id: box.id ?? "b_0",
      category_id: box.category_id ?? 0,
      cx: box.cx ?? 0.5,
      cy: box.cy ?? 0.5,
      w: box.w ?? 0.2,
      h: box.h ?? 0.2,
    })),
  };
}

export async function saveLabels(
  cookie: string,
  imageUrl: string,
  expectedVersion: number,
  labelsJson: unknown,
): Promise<Response> {
  return api("/api/images/labels", {
    method: "PUT",
    cookie,
    body: { image_url: imageUrl, expected_version: expectedVersion, labels_json: labelsJson },
  });
}

export async function resetLabels(
  cookie: string,
  imageUrl: string,
  expectedVersion: number,
): Promise<Response> {
  return api("/api/images/labels/reset", {
    method: "POST",
    cookie,
    body: { image_url: imageUrl, expected_version: expectedVersion },
  });
}

export async function ingestImages(
  body: unknown,
  options: { token?: string | null; cookie?: string; origin?: string | null } = {},
): Promise<Response> {
  const headers = new Headers();
  if (options.token !== null) {
    headers.set("Authorization", `Bearer ${options.token ?? INGEST_TOKEN}`);
  }
  return api("/api/admin/ingest/images", {
    method: "POST",
    headers,
    cookie: options.cookie,
    origin:
      options.origin === undefined ? (options.cookie ? ORIGIN : null) : options.origin,
    body,
  });
}

export interface IngestImageInput {
  image_key: string;
  image_url?: string;
  r2_original_key?: string;
  labels_json?: unknown;
  imported_labels_json?: unknown;
  portion_ordinal?: number;
  width?: number;
  height?: number;
  bytes?: number;
  mime_type?: string;
  labels_source?: "yolo" | "coco" | "unknown";
}

export function ingestPayload(options: {
  slug: string;
  name?: string;
  portionSize?: number;
  categories?: Category[];
  images: IngestImageInput[];
}): Record<string, unknown> {
  return {
    dataset: {
      slug: options.slug,
      name: options.name ?? "Ingest Dataset",
      description: null,
    },
    portion_size: options.portionSize ?? 1000,
    categories:
      options.categories ?? [
        { id: 0, name: "beetle", color: "#4CAF50" },
        { id: 1, name: "moth", color: "#2196F3" },
      ],
    images: options.images.map((image) => ({
      image_url: image.image_url ?? `https://pub-test.r2.dev/${options.slug}/${image.image_key}`,
      r2_original_key: image.r2_original_key ?? `${options.slug}/${image.image_key}`,
      labels_source: image.labels_source ?? "yolo",
      labels_json: image.labels_json ?? sampleLabels(),
      ...image,
    })),
  };
}

export interface Fixture {
  datasetId: string;
  datasetSlug: string;
  assignedPortionId: string;
  otherPortionId: string;
  adminId: string;
  reviewerId: string;
  reviewerEmail: string;
  adminCookie: string;
  reviewerCookie: string;
  assignedImage: TestImage;
  otherImage: TestImage;
  unassignedImage: TestImage;
}

export async function createFixture(): Promise<Fixture> {
  const { cookie: adminCookie, userId: adminId } = await bootstrapAdmin();
  const reviewer = await createUser({ role: "reviewer", name: "Reviewer" });
  const reviewerCookie = await loginUser(reviewer.email, reviewer.password);
  const dataset = await createDataset();
  const assignedPortion = await createPortion({ datasetId: dataset.id, ordinal: 0 });
  const otherPortion = await createPortion({ datasetId: dataset.id, ordinal: 1 });
  await assignPortion(assignedPortion.id, reviewer.id, adminId);
  const assignedImage = await createImage({
    datasetId: dataset.id,
    datasetSlug: dataset.slug,
    portionId: assignedPortion.id,
    key: "assigned/a.jpg",
  });
  const otherImage = await createImage({
    datasetId: dataset.id,
    datasetSlug: dataset.slug,
    portionId: otherPortion.id,
    key: "other/b.jpg",
  });
  const unassignedImage = await createImage({
    datasetId: dataset.id,
    datasetSlug: dataset.slug,
    portionId: null,
    key: "loose/c.jpg",
  });
  return {
    datasetId: dataset.id,
    datasetSlug: dataset.slug,
    assignedPortionId: assignedPortion.id,
    otherPortionId: otherPortion.id,
    adminId,
    reviewerId: reviewer.id,
    reviewerEmail: reviewer.email,
    adminCookie,
    reviewerCookie,
    assignedImage,
    otherImage,
    unassignedImage,
  };
}
