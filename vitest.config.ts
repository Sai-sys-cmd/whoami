import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// the tests run inside the real Workers runtime, so Durable Objects, SQLite and WebSockets aren't mocked
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: { bindings: { ADMIN_KEY: "test-admin-key" } },
    }),
  ],
});
