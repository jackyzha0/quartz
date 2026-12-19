import type {
  QuartzComponent,
  QuartzComponentConstructor,
  QuartzComponentProps,
} from "@quartz-community/types"
import { i18n } from "../i18n"
import { hasApiKey } from "../server/dotenv"
// @ts-expect-error - inline script import handled by the Quartz bundler
import aiChatScript from "./scripts/aichat.inline.ts"
import styles from "./styles/aichat.scss"

export interface AIChatOptions {
  /** name of the variable that holds the API key (shared with the server half) */
  apiKeyEnv?: string
}

/**
 * Floating AI assistant (balloon bottom-right + chat dialog).
 * Author mode only: renders nothing unless Quartz runs with `--serve`.
 */
export default ((opts?: AIChatOptions) => {
  const AIChat: QuartzComponent = ({ ctx, cfg, fileData, displayClass }: QuartzComponentProps) => {
    const argv = (ctx as { argv?: { serve?: boolean; baseDir?: string } } | undefined)?.argv
    if (!argv?.serve) return null
    if (!hasApiKey(opts?.apiKeyEnv)) return null // no API key: the plugin is not wired

    const t = i18n(String(cfg.locale ?? "en-US")).components.aiChat
    const frontmatter = fileData.frontmatter as { title?: string } | undefined
    const config = {
      slug: fileData.slug,
      title: frontmatter?.title ?? fileData.slug,
      baseUrl: argv.baseDir ?? "",
      strings: t,
    }

    return (
      <div
        id="aichat-root"
        class={["aichat", displayClass].filter(Boolean).join(" ")}
        data-aichat={JSON.stringify(config)}
      >
        <button type="button" class="aichat-balloon" aria-label={t.openLabel} title={t.openLabel}>
          <svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true">
            <path d="M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm3 5v2h10V8H7zm0 4v2h7v-2H7z" />
          </svg>
          <span class="aichat-badge" hidden></span>
        </button>
      </div>
    )
  }

  // Only the dev server (`quartz build --serve`, which sets QUARTZ_SERVE) gets the script and the
  // styles: a production build neither renders the chat nor bundles its code.
  if (process.env.QUARTZ_SERVE === "1") {
    AIChat.afterDOMLoaded = aiChatScript
    AIChat.css = styles
  }
  return AIChat
}) satisfies QuartzComponentConstructor<AIChatOptions>
