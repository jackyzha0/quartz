import { structuredPatch } from "diff"

/**
 * Unified diff (hunks only, 3 lines of context) between two versions of a file, for display.
 * Computed on LF text so CRLF files do not show every line as changed.
 */
export function unifiedDiff(before: string, after: string): string {
  const lf = (s: string) => s.replace(/\r\n/g, "\n")
  const patch = structuredPatch("a", "b", lf(before), lf(after), "", "", { context: 3 })
  return patch.hunks
    .map(
      (h) =>
        `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@\n${h.lines.join("\n")}`,
    )
    .join("\n")
}
