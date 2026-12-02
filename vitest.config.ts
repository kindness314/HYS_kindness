import { defineConfig } from "vitest/config"

export default defineConfig({
  test: { include: ["plugins/**/*.test.{ts,tsx}"], environment: "node" },
})
