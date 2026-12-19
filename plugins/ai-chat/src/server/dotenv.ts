import fs from "node:fs"
import path from "node:path"

/** Minimal `.env` parser: KEY=value lines, `#` comments, optional quotes and `export`. */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw)
    if (!m) continue
    let v = m[2]
    const q = v[0]
    if ((q === '"' || q === "'") && v.lastIndexOf(q) > 0) v = v.slice(1, v.lastIndexOf(q))
    else v = v.replace(/\s+#.*$/, "")
    out[m[1]] = v
  }
  return out
}

/**
 * Looks up a setting: the process environment first, then `.env.local` and `.env` in `dir`.
 * Read on every call, so a key added to the file works without restarting the server.
 */
export function lookupSetting(
  name: string,
  env: NodeJS.ProcessEnv,
  dir: string = process.cwd(),
): string | undefined {
  if (env[name]) return env[name]
  for (const file of [".env.local", ".env"]) {
    try {
      const v = parseDotEnv(fs.readFileSync(path.join(dir, file), "utf8"))[name]
      if (v) return v
    } catch {
      /* no such file */
    }
  }
  return undefined
}

export const DEFAULT_KEY_ENV = "ANTHROPIC_API_KEY"

/** true when the API key is available (environment, `.env.local` or `.env`) */
export function hasApiKey(
  apiKeyEnv: string = DEFAULT_KEY_ENV,
  env: NodeJS.ProcessEnv = process.env,
  dir?: string,
): boolean {
  return !!lookupSetting(apiKeyEnv, env, dir)
}
