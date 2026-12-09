import type { Env } from "../env";
import type { Category, ImageListRow } from "../types";
import { getDataset, parseCategories } from "../db/datasets";
import { getImageById, getImageByUrl, toImageDetail } from "../db/images";
import { getUserPortionId } from "../db/users";
import { insertLabelEvent, resetImageLabels, updateImageLabels } from "../db/labels";
import { ApiError, json, readJson } from "../lib/http";
import {
  countBoxes,
  parseStoredLabels,
  sameLabels,
  validateLabels,
} from "../lib/labels";
import { canEditImage } from "../lib/permissions";
import { requireUser } from "../lib/session";
import { nowIso } from "../lib/time";
import { assertInteger, requireString } from "../lib/validation";

function conflict(latest: ImageListRow, categories: Category[]): ApiError {
  return new ApiError(
    409,
    "LABEL_VERSION_CONFLICT",
    "The image changed. Refresh and retry.",
    { image: toImageDetail(latest, categories, true) },
  );
}

export async function handleSaveLabels(request: Request, env: Env): Promise<Response> {
  const user = await requireUser(env, request);
  const body = await readJson<{
    image_url?: unknown;
    expected_version?: unknown;
    labels_json?: unknown;
    base_labels_source?: unknown;
  }>(request);

  const imageUrl = requireString(body.image_url, "image_url", 2000);
  const expectedVersion = assertInteger(body.expected_version, "expected_version", 1);

  const image = await getImageByUrl(env.DRS_DB, imageUrl);
  if (!image) throw new ApiError(404, "NOT_FOUND", "Image not found.");

  const viewerPortion = user.role === "admin" ? null : await getUserPortionId(env.DRS_DB, user.id);
  if (!canEditImage(user, image.portion_id, viewerPortion)) {
    throw new ApiError(403, "FORBIDDEN_EDIT", "You are not assigned to this image's portion.");
  }

  const dataset = await getDataset(env.DRS_DB, image.dataset_id);
  const categories = dataset ? parseCategories(dataset) : [];

  if (image.version !== expectedVersion) throw conflict(image, categories);

  const { labels, warnings } = validateLabels(body.labels_json, categories, "save");
  const labelsJson = JSON.stringify(labels);
  const current = parseStoredLabels(image.labels_json);

  if (sameLabels(current, labels)) {
    return json({
      image: toImageDetail(image, categories, true),
      changed: false,
      label_event: null,
      warnings,
    });
  }

  const now = nowIso();
  const updated = await updateImageLabels(env.DRS_DB, {
    imageId: image.id,
    expectedVersion,
    labelsJson,
    userId: user.id,
    now,
  });
  if (!updated) {
    const latest = await getImageById(env.DRS_DB, image.id);
    if (!latest) throw new ApiError(404, "NOT_FOUND", "Image not found.");
    throw conflict(latest, categories);
  }

  const event = await insertLabelEvent(env.DRS_DB, {
    datasetId: image.dataset_id,
    imageId: image.id,
    userId: user.id,
    action: "save",
    fromLabelsVersion: image.labels_version,
    toLabelsVersion: updated.labels_version,
    boxCountBefore: countBoxes(current),
    boxCountAfter: labels.boxes.length,
    summary: { warnings },
  });

  return json({
    image: toImageDetail(updated, categories, true),
    changed: true,
    label_event: event,
    warnings,
  });
}

export async function handleResetLabels(request: Request, env: Env): Promise<Response> {
  const user = await requireUser(env, request);
  const body = await readJson<{ image_url?: unknown; expected_version?: unknown }>(request);

  const imageUrl = requireString(body.image_url, "image_url", 2000);
  const expectedVersion = assertInteger(body.expected_version, "expected_version", 1);

  const image = await getImageByUrl(env.DRS_DB, imageUrl);
  if (!image) throw new ApiError(404, "NOT_FOUND", "Image not found.");

  const viewerPortion = user.role === "admin" ? null : await getUserPortionId(env.DRS_DB, user.id);
  if (!canEditImage(user, image.portion_id, viewerPortion)) {
    throw new ApiError(403, "FORBIDDEN_EDIT", "You are not assigned to this image's portion.");
  }

  const dataset = await getDataset(env.DRS_DB, image.dataset_id);
  const categories = dataset ? parseCategories(dataset) : [];

  if (image.version !== expectedVersion) throw conflict(image, categories);

  const current = parseStoredLabels(image.labels_json);
  const imported = parseStoredLabels(image.imported_labels_json);
  if (sameLabels(current, imported)) {
    return json({
      image: toImageDetail(image, categories, true),
      changed: false,
      label_event: null,
    });
  }

  const updated = await resetImageLabels(env.DRS_DB, {
    imageId: image.id,
    expectedVersion,
    now: nowIso(),
  });
  if (!updated) {
    const latest = await getImageById(env.DRS_DB, image.id);
    if (!latest) throw new ApiError(404, "NOT_FOUND", "Image not found.");
    throw conflict(latest, categories);
  }

  const event = await insertLabelEvent(env.DRS_DB, {
    datasetId: image.dataset_id,
    imageId: image.id,
    userId: user.id,
    action: "reset",
    fromLabelsVersion: image.labels_version,
    toLabelsVersion: updated.labels_version,
    boxCountBefore: countBoxes(current),
    boxCountAfter: countBoxes(imported),
    summary: {},
  });

  return json({
    image: toImageDetail(updated, categories, true),
    changed: true,
    label_event: event,
  });
}
