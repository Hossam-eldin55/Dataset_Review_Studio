import type { Status } from "../types";

export type TransitionKind =
  | "noop"
  | "update"
  | "forbidden_reset"
  | "forbidden_skip_exit"
  | "conflict";

export function applyStatusTransition(input: {
  current: Status;
  requested: Status;
  fromStatus?: Status;
}): TransitionKind {
  if (input.fromStatus && input.fromStatus !== input.current) return "conflict";
  if (input.requested === input.current) return "noop";

  // Any state may be deferred.
  if (input.requested === "skipped") return "update";

  // Only skipped may be re-queued; accepted/rejected cannot return to pending.
  if (input.requested === "pending") {
    if (input.current === "skipped") return "update";
    return "forbidden_reset";
  }

  // requested is accepted|rejected here.
  if (input.current === "skipped") return "forbidden_skip_exit";

  return "update";
}
