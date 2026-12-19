import type { VersionMeta } from "./types"

export type HistoryStrings = {
  versionOriginal: string
  versionExternal: string
  /** "restore of v{n}" */
  versionRestoreOf: string
}

/** `v0 (original)`, `v1 – "Shorten the intro"`, `v4 – external edit`, `v5 – restore of v2` */
export function versionTitle(v: VersionMeta, t: HistoryStrings): string {
  const head = `v${v.n}`
  switch (v.kind) {
    case "original":
      return `${head} (${t.versionOriginal})`
    case "external":
      return `${head} – ${t.versionExternal}`
    case "restore":
      return `${head} – ${
        v.restoredFrom !== undefined
          ? t.versionRestoreOf.replace("{n}", String(v.restoredFrom))
          : v.label
      }`
    default:
      return `${head} – “${v.label}”`
  }
}

/** size change as shown in the list: `+12 B`, `−1.5 kB`, `±0 B` */
export function formatDelta(bytes: number): string {
  if (bytes === 0) return "±0 B"
  const sign = bytes > 0 ? "+" : "−"
  const abs = Math.abs(bytes)
  return `${sign}${abs < 1024 ? `${abs} B` : `${(abs / 1024).toFixed(1)} kB`}`
}
