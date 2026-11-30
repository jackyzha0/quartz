import type { Argv } from "./ctx"

/**
 * The path the site is served under, as pages put it in `data-basepath`: "" at the root, else
 * e.g. "/docs" (no trailing slash). Under `--serve` that is `--baseDir`, since the dev server
 * serves the site only below it; otherwise the path of `baseUrl`.
 */
export function siteBasePath(argv: Pick<Argv, "serve" | "baseDir">, baseUrl?: string): string {
  if (argv.serve) {
    const dir = (argv.baseDir ?? "").replace(/\/+$/, "")
    return dir === "" || dir.startsWith("/") ? dir : `/${dir}`
  }
  if (!baseUrl) return ""
  return new URL(`https://${baseUrl}`).pathname.replace(/\/$/, "")
}
