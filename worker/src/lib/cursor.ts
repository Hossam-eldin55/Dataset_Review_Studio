import { ApiError } from "./http";
import { base64UrlDecode, base64UrlEncode, hmacSha256 } from "./crypto";
import type { CursorPayload } from "../types";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function cursorSecret(env: { CURSOR_SECRET?: string }): string {
  return env.CURSOR_SECRET || "dev-cursor-secret-change-me";
}

export async function encodeCursor(payload: CursorPayload, secret: string): Promise<string> {
  const encoded = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const signature = await hmacSha256(encoded, secret);
  return `${encoded}.${signature}`;
}

export async function decodeCursor(cursor: string, secret: string): Promise<CursorPayload> {
  const [encoded, signature] = cursor.split(".");
  if (!encoded || !signature) {
    throw new ApiError(400, "INVALID_CURSOR", "Cursor is invalid.");
  }
  const expected = await hmacSha256(encoded, secret);
  if (expected !== signature) {
    throw new ApiError(400, "INVALID_CURSOR", "Cursor is invalid.");
  }
  try {
    const payload = JSON.parse(decoder.decode(base64UrlDecode(encoded))) as CursorPayload;
    if (
      (payload.sort !== "path" && payload.sort !== "updated") ||
      typeof payload.key !== "string" ||
      typeof payload.id !== "string"
    ) {
      throw new Error("bad payload");
    }
    return payload;
  } catch {
    throw new ApiError(400, "INVALID_CURSOR", "Cursor is invalid.");
  }
}
