import type { Env } from "./env";
import { ApiError, assertOrigin, errorResponse, json, methodNotAllowed, securityHeaders } from "./lib/http";
import { handleLogin, handleLogout, handleMe } from "./routes/auth";
import { handleSetupBootstrap, handleSetupStatus } from "./routes/setup";
import {
  handleAdminDataset,
  handleAdminDatasets,
  handleAdminPortionMembers,
  handleAdminPortionPatch,
  handleAdminPortions,
  handleAdminResetPassword,
  handleAdminUserPatch,
  handleAdminUsers,
} from "./routes/admin";
import { handleDataset, handleDatasets } from "./routes/datasets";
import { handlePortions } from "./routes/portions";
import {
  handleImageById,
  handleImageByUrl,
  handleImageEvents,
  handleImageLabelEvents,
  handleImageStatus,
  handleImagesList,
} from "./routes/images";
import { handleResetLabels, handleSaveLabels } from "./routes/labels";
import { handleIngestImages } from "./routes/ingest";
import { handleAdminAudit, handleAdminAuditCsv } from "./routes/audit";
import { handleAdminExportImages } from "./routes/export";

function ensureMethod(request: Request, methods: string[]): void {
  if (!methods.includes(request.method.toUpperCase())) {
    methodNotAllowed(methods);
  }
}

function routeId(path: string, pattern: RegExp): string | null {
  const match = pattern.exec(path);
  return match ? decodeURIComponent(match[1]) : null;
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }

  if (!path.startsWith("/api/")) {
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not found", { status: 404 });
  }

  if (method !== "GET" && method !== "HEAD") {
    assertOrigin(request, env);
  }

  if (path === "/api/health") {
    ensureMethod(request, ["GET"]);
    return json({ ok: true, version: env.APP_VERSION ?? "dev" });
  }

  if (path === "/api/setup/status") {
    ensureMethod(request, ["GET"]);
    return handleSetupStatus(request, env);
  }
  if (path === "/api/setup/bootstrap") {
    ensureMethod(request, ["POST"]);
    return handleSetupBootstrap(request, env);
  }
  if (path === "/api/auth/login") {
    ensureMethod(request, ["POST"]);
    return handleLogin(request, env);
  }
  if (path === "/api/auth/logout") {
    ensureMethod(request, ["POST"]);
    return handleLogout(request, env);
  }
  if (path === "/api/me") {
    ensureMethod(request, ["GET"]);
    return handleMe(request, env);
  }

  if (path === "/api/datasets") {
    ensureMethod(request, ["GET"]);
    return handleDatasets(request, env);
  }
  const datasetId = routeId(path, /^\/api\/datasets\/([^/]+)$/);
  if (datasetId) {
    ensureMethod(request, ["GET"]);
    return handleDataset(request, env, datasetId);
  }

  if (path === "/api/portions") {
    ensureMethod(request, ["GET"]);
    return handlePortions(request, env, url);
  }

  if (path === "/api/images") {
    ensureMethod(request, ["GET"]);
    return handleImagesList(request, env, url);
  }
  if (path === "/api/images/status") {
    ensureMethod(request, ["PATCH", "POST"]);
    return handleImageStatus(request, env);
  }
  if (path === "/api/images/by-url") {
    ensureMethod(request, ["GET"]);
    return handleImageByUrl(request, env, url);
  }
  if (path === "/api/images/labels") {
    ensureMethod(request, ["PUT"]);
    return handleSaveLabels(request, env);
  }
  if (path === "/api/images/labels/reset") {
    ensureMethod(request, ["POST"]);
    return handleResetLabels(request, env);
  }

  const imageEventsId = routeId(path, /^\/api\/images\/([^/]+)\/events$/);
  if (imageEventsId) {
    ensureMethod(request, ["GET"]);
    return handleImageEvents(request, env, imageEventsId, url);
  }
  const imageLabelEventsId = routeId(path, /^\/api\/images\/([^/]+)\/label-events$/);
  if (imageLabelEventsId) {
    ensureMethod(request, ["GET"]);
    return handleImageLabelEvents(request, env, imageLabelEventsId, url);
  }
  const imageId = routeId(path, /^\/api\/images\/([^/]+)$/);
  if (imageId) {
    ensureMethod(request, ["GET"]);
    return handleImageById(request, env, imageId);
  }

  if (path === "/api/admin/ingest/images") {
    ensureMethod(request, ["POST"]);
    return handleIngestImages(request, env);
  }

  if (path === "/api/admin/audit") {
    ensureMethod(request, ["GET"]);
    return handleAdminAudit(request, env, url);
  }
  if (path === "/api/admin/export/audit.csv") {
    ensureMethod(request, ["GET"]);
    return handleAdminAuditCsv(request, env, url);
  }
  if (path === "/api/admin/export/images") {
    ensureMethod(request, ["GET"]);
    return handleAdminExportImages(request, env, url);
  }

  if (path === "/api/admin/users") {
    ensureMethod(request, ["GET", "POST"]);
    return handleAdminUsers(request, env, url);
  }
  const resetPasswordId = routeId(path, /^\/api\/admin\/users\/([^/]+)\/reset-password$/);
  if (resetPasswordId) {
    ensureMethod(request, ["POST"]);
    return handleAdminResetPassword(request, env, resetPasswordId);
  }
  const adminUserId = routeId(path, /^\/api\/admin\/users\/([^/]+)$/);
  if (adminUserId) {
    ensureMethod(request, ["PATCH"]);
    return handleAdminUserPatch(request, env, adminUserId);
  }

  if (path === "/api/admin/portions") {
    ensureMethod(request, ["GET"]);
    return handleAdminPortions(request, env, url);
  }
  const membersPortionId = routeId(path, /^\/api\/admin\/portions\/([^/]+)\/members$/);
  if (membersPortionId) {
    ensureMethod(request, ["PUT"]);
    return handleAdminPortionMembers(request, env, membersPortionId);
  }
  const adminPortionId = routeId(path, /^\/api\/admin\/portions\/([^/]+)$/);
  if (adminPortionId) {
    ensureMethod(request, ["PATCH"]);
    return handleAdminPortionPatch(request, env, adminPortionId);
  }

  if (path === "/api/admin/datasets") {
    ensureMethod(request, ["GET"]);
    return handleAdminDatasets(request, env);
  }
  const adminDatasetId = routeId(path, /^\/api\/admin\/datasets\/([^/]+)$/);
  if (adminDatasetId) {
    ensureMethod(request, ["GET"]);
    return handleAdminDataset(request, env, adminDatasetId);
  }

  throw new ApiError(404, "NOT_FOUND", "Not found.");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const isApi = new URL(request.url).pathname.startsWith("/api/");
    try {
      return securityHeaders(await route(request, env), isApi);
    } catch (error) {
      return securityHeaders(errorResponse(error), true);
    }
  },
} satisfies ExportedHandler<Env>;
