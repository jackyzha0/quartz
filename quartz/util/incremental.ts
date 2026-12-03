import type { ChangeEvent } from "../plugins/types"
import type { FilePath } from "./path"

export type ChangeRecord = Record<FilePath, ChangeEvent["type"]>

export function clearChangeRecord(changes: ChangeRecord) {
  for (const fp of Object.keys(changes)) {
    delete changes[fp as FilePath]
  }
}

/**
 * The content folder's files once `changes` apply to `files` (the previous build's), so a rebuild
 * reads permalinks and aliases before it parses the changed files with them.
 */
export function filesAfterChanges(files: Iterable<string>, changes: ChangeRecord): FilePath[] {
  const result = new Set<string>(files)
  for (const [fp, type] of Object.entries(changes)) {
    if (type === "delete") result.delete(fp)
    else result.add(fp)
  }
  return [...result] as FilePath[]
}

/** Permalinks and aliases as one comparable value: when it changes, pages' addresses moved. */
export function addressesKey(
  permalinks: Record<string, string> | undefined,
  aliases: Record<string, string> | undefined,
): string {
  const sorted = (map: Record<string, string> | undefined) =>
    Object.entries(map ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return JSON.stringify([sorted(permalinks), sorted(aliases)])
}

/**
 * Record every Markdown file of `files` as changed, unless it already is: links are resolved when
 * a page is parsed, so after an address moved every page is parsed and emitted again.
 */
export function markAllMarkdownChanged(files: Iterable<string>, changes: ChangeRecord): void {
  for (const fp of files) {
    if (fp.endsWith(".md") && !Object.hasOwn(changes, fp)) changes[fp as FilePath] = "change"
  }
}
