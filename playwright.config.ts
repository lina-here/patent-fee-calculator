import { defineConfig } from "@playwright/test";

export default defineConfig({
  projects: [
    { name: "unit", testDir: "tests/unit" },
    { name: "e2e", testDir: "tests/e2e", use: { baseURL: "http://localhost:8130" } },
  ],
  webServer: {
    command: "python3 -m http.server 8130 -b 127.0.0.1 -d site",
    url: "http://localhost:8130",
    reuseExistingServer: !process.env.CI,
  },
});
