import { DEFAULT_KEY_ENV, hasApiKey } from "./server/dotenv"
import { createRoutes } from "./server/routes"
import type { AIChatServerOptions } from "./server/routes"
import type { ServerRoute } from "./server/types"

export type AIChatEmitterOptions = AIChatServerOptions

/**
 * The server half of the AI chat. It emits no files: it only adds the `/__ai/*` routes to the dev
 * server (`quartz build --serve`). A production build never calls `serverRoutes`.
 */
export const AIChatServer = (opts?: AIChatEmitterOptions) => ({
  name: "AIChatServer",
  async emit() {
    return []
  },
  serverRoutes(): ServerRoute[] {
    // no key, no plugin: the routes are not wired (the component renders nothing either)
    if (!hasApiKey(opts?.apiKeyEnv)) {
      console.log(
        `[ai-chat] disabled: no ${opts?.apiKeyEnv ?? DEFAULT_KEY_ENV} found (environment or .env). Set it and restart to enable.`,
      )
      return []
    }
    return createRoutes(opts)
  },
})

export default AIChatServer
