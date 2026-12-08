import type { SessionUser } from "../types";

export function canEditImage(
  user: Pick<SessionUser, "role" | "is_disabled">,
  portionId: string | null,
  assignedPortionIds: Set<string>,
): boolean {
  if (user.is_disabled) return false;
  if (user.role === "admin") return true;
  if (!portionId) return false;
  return assignedPortionIds.has(portionId);
}

export function canViewDataset(user: Pick<SessionUser, "is_disabled">): boolean {
  return !user.is_disabled;
}
