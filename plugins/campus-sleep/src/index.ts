import { definePlugin, validatePluginManifest } from "@orahako/sdk"
import manifest from "../manifest.json"
import { registerSleepGate } from "./gate"

export default definePlugin({
  manifest: validatePluginManifest(manifest),
  inject: ["slots", "router", "navigation"] as const,
  apply(ctx) {
    registerSleepGate(ctx)
  },
})
