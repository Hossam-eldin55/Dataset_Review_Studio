import {
  defineWorkersConfig,
  readD1Migrations,
} from "@cloudflare/vitest-pool-workers/config";

export default defineWorkersConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    test: {
      include: ["worker/tests/**/*.test.ts"],
      setupFiles: ["./worker/tests/helpers/setup.ts"],
      poolOptions: {
        workers: {
          singleWorker: true,
          wrangler: { configPath: "./wrangler.test.jsonc" },
          miniflare: {
            bindings: {
              TEST_MIGRATIONS: migrations,
              SETUP_TOKEN: "test-setup-token",
              JWT_SECRET: "test-jwt-secret-0123456789abcdef",
              CURSOR_SECRET: "test-cursor-secret-0123456789",
              INGEST_TOKEN: "test-ingest-token",
              IP_HASH_SECRET: "test-ip-secret",
            },
          },
        },
      },
    },
  };
});
