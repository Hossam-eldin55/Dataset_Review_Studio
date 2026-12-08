import { hashIp } from "./crypto";
import { addSeconds, nowIso } from "./time";
import { first, run } from "../db/helpers";
import { ApiError } from "./http";
import type { Env } from "../env";

const WINDOW_SECONDS = 15 * 60;
const MAX_FAILURES = 10;
const LOCK_SECONDS = 15 * 60;

export interface ThrottleKeys {
  ipKey: string;
  emailKey: string;
}

export async function throttleKeys(
  db: D1Database,
  env: Env,
  ip: string,
  email: string,
): Promise<ThrottleKeys> {
  const salt = env.CURSOR_SECRET || "dev-throttle-salt";
  return {
    ipKey: `ip:${await hashIp(ip, salt)}`,
    emailKey: `email:${email.trim().toLowerCase()}`,
  };
}

export async function checkThrottle(db: D1Database, keys: ThrottleKeys): Promise<void> {
  const now = nowIso();
  for (const key of [keys.ipKey, keys.emailKey]) {
    const row = await first<{ locked_until: string | null; window_start: string; failure_count: number }>(
      db,
      "SELECT locked_until, window_start, failure_count FROM login_throttle WHERE key = ?1",
      [key],
    );
    if (!row) continue;
    if (row.locked_until && row.locked_until > now) {
      throw new ApiError(429, "TOO_MANY_ATTEMPTS", "Too many failed login attempts. Try again later.", {
        retry_after_seconds: LOCK_SECONDS,
      });
    }
    const windowStart = addSeconds(now, -WINDOW_SECONDS);
    if (row.window_start >= windowStart && row.failure_count >= MAX_FAILURES) {
      throw new ApiError(429, "TOO_MANY_ATTEMPTS", "Too many failed login attempts. Try again later.", {
        retry_after_seconds: LOCK_SECONDS,
      });
    }
  }
}

export async function recordFailure(db: D1Database, keys: ThrottleKeys): Promise<void> {
  const now = nowIso();
  const windowStart = addSeconds(now, -WINDOW_SECONDS);

  for (const key of [keys.ipKey, keys.emailKey]) {
    const row = await first<{ window_start: string; failure_count: number }>(
      db,
      "SELECT window_start, failure_count FROM login_throttle WHERE key = ?1",
      [key],
    );

    let start = now;
    let count = 1;
    if (row && row.window_start >= windowStart) {
      start = row.window_start;
      count = row.failure_count + 1;
    }
    const lockedUntil = count >= MAX_FAILURES ? addSeconds(now, LOCK_SECONDS) : null;

    await run(
      db,
      `INSERT INTO login_throttle (key, window_start, failure_count, locked_until)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(key) DO UPDATE SET
         window_start = excluded.window_start,
         failure_count = excluded.failure_count,
         locked_until = excluded.locked_until`,
      [key, start, count, lockedUntil],
    );
  }
}

export async function clearThrottle(db: D1Database, keys: ThrottleKeys): Promise<void> {
  await run(db, "DELETE FROM login_throttle WHERE key = ?1 OR key = ?2", [keys.ipKey, keys.emailKey]);
}
