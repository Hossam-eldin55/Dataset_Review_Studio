import type { SessionUser } from "../types";

/**
 * A reviewer may edit an image only in the single portion assigned to them.
 * Admins may edit any image. `is_disabled` is always false for JWT-backed
 * sessions, so it is kept for callers that pass a database user.
 */
export function canEditImage(
  user: Pick<SessionUser, "role" | "is_disabled">,
  imagePortionId: string | null,
  viewerPortionId: string | null,
): boolean {
  if (user.is_disabled) return false;
  if (user.role === "admin") return true;
  if (!imagePortionId || !viewerPortionId) return false;
  return imagePortionId === viewerPortionId;
}

export function canViewDataset(user: Pick<SessionUser, "is_disabled">): boolean {
  return !user.is_disabled;
}
