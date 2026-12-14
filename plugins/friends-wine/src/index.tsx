import { definePlugin, validatePluginManifest } from "@orahako/sdk"
import manifest from "../manifest.json"
import { FriendsWineRuntime } from "./runtime"
import { registerFriendsWineHeaderToggle, registerFriendsWineSettings } from "./settings"
import { friendsWineStore } from "./store"
import "./jelly.css"

export default definePlugin({
  manifest: validatePluginManifest(manifest),
  inject: ["slots", "storage", "settings", "assets"] as const,
  optionalInject: ["http"] as const,
  apply(ctx) {
    const store = friendsWineStore.create(ctx.storage)
    ctx.effect(() => () => store.dispose())

    const runtime = new FriendsWineRuntime(
      store.source.getSnapshot(),
      () => ctx.assets.url("assets/friends-wine.mp3"),
    )
    ctx.effect(() => () => runtime.dispose())

    const unsubscribe = store.source.subscribe(() => {
      runtime.update(store.source.getSnapshot())
    })
    ctx.effect(() => unsubscribe)

    registerFriendsWineSettings(ctx.settings, store, ctx.http)
    registerFriendsWineHeaderToggle(ctx.slots, store)
  },
})
