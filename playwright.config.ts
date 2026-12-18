import { defineConfig } from "@playwright/test";

export default defineConfig({
  projects: [
    { name: "unit", testDir: "tests/unit" },
    { name: "e2e", testDir: "tests/e2e", use: { baseURL: "http://localhost:8130" } },
  ],
  webServer: {
    command: "python3 scripts/serve.py 8130",
    url: "http://localhost:8130",
    reuseExistingServer: !process.env.CI,
  },
});
