export interface Env {
  ASSETS: Fetcher;
  DRS_DB: D1Database;
  DRS_BUCKET: R2Bucket;
  APP_ORIGIN: string;
  R2_PUBLIC_BASE_URL: string;
  SESSION_TTL_SECONDS: string;
  PBKDF2_ITERATIONS: string;
  APP_VERSION?: string;
  SETUP_TOKEN?: string;
  JWT_SECRET?: string;
  CURSOR_SECRET?: string;
  INGEST_TOKEN?: string;
  IP_HASH_SECRET?: string;
}
