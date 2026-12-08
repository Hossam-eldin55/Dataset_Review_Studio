import { ApiError } from "./http";
import type { Role, Status } from "../types";

export function requireString(value: unknown, field: string, maxLength = 500): string {
  if (typeof value !== "string") {
    throw new ApiError(400, "INVALID_REQUEST", `${field} must be a string.`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new ApiError(400, "INVALID_REQUEST", `${field} is required.`);
  }
  if (trimmed.length > maxLength) {
    throw new ApiError(400, "INVALID_REQUEST", `${field} is too long.`);
  }
  return trimmed;
}

export function optionalString(value: unknown, field: string, maxLength = 500): string | null {
  if (value === undefined || value === null) return null;
  return requireString(value, field, maxLength);
}

export function assertEmail(value: unknown): string {
  const email = requireString(value, "email", 320);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, "INVALID_REQUEST", "email is invalid.");
  }
  return email;
}

export function assertPassword(value: unknown): string {
  const password = requireString(value, "password", 500);
  if (password.length < 12) {
    throw new ApiError(400, "INVALID_REQUEST", "password must be at least 12 characters.");
  }
  return password;
}

export function assertRole(value: unknown): Role {
  if (value === "admin" || value === "reviewer") return value;
  throw new ApiError(400, "INVALID_REQUEST", "role must be admin or reviewer.");
}

export function assertStatus(value: unknown): Status {
  if (value === "pending" || value === "accepted" || value === "rejected" || value === "skipped") {
    return value;
  }
  throw new ApiError(400, "INVALID_STATUS", "status is invalid.");
}

export function optionalStatus(value: unknown): Status | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return assertStatus(value);
}

export function assertInteger(value: unknown, field: string, min = 0): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min) {
    throw new ApiError(400, "INVALID_REQUEST", `${field} must be an integer >= ${min}.`);
  }
  return value;
}

export function parseLimit(value: string | null, defaultValue = 50, max = 200): number {  if (value === null) return defaultValue;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new ApiError(400, "INVALID_REQUEST", "limit must be a positive integer.");
  }
  return Math.min(parsed, max);
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function isTruthy(value: string | null): boolean {
  return value === "1" || value === "true";
}
