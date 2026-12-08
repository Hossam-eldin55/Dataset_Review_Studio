import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    include: ["web/tests/**/*.test.ts", "web/tests/**/*.test.tsx"],
    environment: "jsdom",
    setupFiles: ["web/tests/setup.ts"],
  },
});
