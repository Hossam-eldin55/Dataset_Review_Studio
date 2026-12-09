import {
  base64Decode,
  base64Encode,
  constantTimeEqual,
  dummyVerify,
  normalizeEmail,
  pbkdf2,
  randomBytes,
} from "../lib/crypto";
import { nowIso } from "../lib/time";
import type { Role, UserPublic, UserRow } from "../types";
import { all, first, run } from "./helpers";

export const DEFAULT_ITERATIONS = 210_000;

export function passwordIterations(envValue: string | undefined): number {
  const parsed = Number(envValue);
  if (!Number.isInteger(parsed) || parsed < 100_000) return DEFAULT_ITERATIONS;
  return parsed;
}

export async function hashPassword(
  password: string,
  iterations: number,
): Promise<{ hash: string; salt: string; iterations: number; alg: string }> {
  const salt = randomBytes(16);
  const derived = await pbkdf2(password, salt, iterations);
  return {
    hash: base64Encode(derived),
    salt: base64Encode(salt),
    iterations,
    alg: "pbkdf2_sha256",
  };
}

export async function verifyPassword(password: string, row: UserRow): Promise<boolean> {
  if (row.password_alg !== "pbkdf2_sha256") return false;
  const salt = base64Decode(row.password_salt);
  const expected = base64Decode(row.password_hash);
  const derived = await pbkdf2(password, salt, row.password_iterations);
  return constantTimeEqual(derived, expected);
}

export async function verifyUnknownUser(password: string, iterations: number): Promise<void> {
  await dummyVerify(password, iterations);
}

export function publicUser(row: UserRow): UserPublic {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    is_disabled: row.is_disabled === 1,
  };
}

export async function findUserByEmail(db: D1Database, email: string): Promise<UserRow | null> {
  return first<UserRow>(db, "SELECT * FROM users WHERE email_normalized = ?1", [normalizeEmail(email)]);
}

export async function findUserById(db: D1Database, id: string): Promise<UserRow | null> {
  return first<UserRow>(db, "SELECT * FROM users WHERE id = ?1", [id]);
}

/**
 * The single portion a reviewer may edit. Returns null for unassigned users
 * and admins. One indexed row; callers skip it entirely for admins.
 */
export async function getUserPortionId(
  db: D1Database,
  userId: string,
): Promise<string | null> {
  const row = await first<{ portion_id: string | null }>(
    db,
    "SELECT portion_id FROM users WHERE id = ?1",
    [userId],
  );
  return row?.portion_id ?? null;
}

export async function countAdmins(db: D1Database, activeOnly = false): Promise<number> {
  const sql = activeOnly
    ? "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND is_disabled = 0"
    : "SELECT COUNT(*) AS n FROM users WHERE role = 'admin'";
  const row = await first<{ n: number }>(db, sql);
  return Number(row?.n ?? 0);
}

export async function createUser(
  db: D1Database,
  input: { email: string; name: string; password: string; role: Role; iterations: number },
): Promise<UserRow> {
  const now = nowIso();
  const id = crypto.randomUUID();
  const emailNormalized = normalizeEmail(input.email);
  const password = await hashPassword(input.password, input.iterations);

  await run(
    db,
    `INSERT INTO users
      (id, email, email_normalized, name, role, password_hash, password_salt, password_iterations,
       password_alg, is_disabled, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, ?10, ?10)`,
    [
      id,
      input.email.trim(),
      emailNormalized,
      input.name,
      input.role,
      password.hash,
      password.salt,
      password.iterations,
      password.alg,
      now,
    ],
  );

  const row = await findUserById(db, id);
  if (!row) throw new Error("Failed to create user");
  return row;
}

export async function listUsers(
  db: D1Database,
  input: { q: string | null; limit: number },
): Promise<UserRow[]> {
  if (input.q) {
    const escaped = input.q.replace(/[\\%_]/g, (char) => `\\${char}`);
    return all<UserRow>(
      db,
      `SELECT * FROM users
       WHERE email LIKE ?1 ESCAPE '\\' OR name LIKE ?1 ESCAPE '\\'
       ORDER BY email ASC LIMIT ?2`,
      [`%${escaped}%`, input.limit],
    );
  }
  return all<UserRow>(db, "SELECT * FROM users ORDER BY email ASC LIMIT ?1", [input.limit]);
}

export async function updateUser(
  db: D1Database,
  id: string,
  input: { name?: string; role?: Role; is_disabled?: boolean },
): Promise<UserRow | null> {
  const row = await findUserById(db, id);
  if (!row) return null;

  const name = input.name ?? row.name;
  const role = input.role ?? row.role;
  const isDisabled = input.is_disabled === undefined ? row.is_disabled : input.is_disabled ? 1 : 0;
  const now = nowIso();

  await run(
    db,
    "UPDATE users SET name = ?1, role = ?2, is_disabled = ?3, updated_at = ?4 WHERE id = ?5",
    [name, role, isDisabled, now, id],
  );
  return findUserById(db, id);
}

export async function resetUserPassword(
  db: D1Database,
  id: string,
  password: string,
  iterations: number,
): Promise<boolean> {
  const row = await findUserById(db, id);
  if (!row) return false;
  const hashed = await hashPassword(password, iterations);
  await run(
    db,
    `UPDATE users
     SET password_hash = ?1, password_salt = ?2, password_iterations = ?3, password_alg = ?4, updated_at = ?5
     WHERE id = ?6`,
    [hashed.hash, hashed.salt, hashed.iterations, hashed.alg, nowIso(), id],
  );
  return true;
}
