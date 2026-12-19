import { structuredPatch } from "diff"

// `ignoreNewlineAtEof` exists in jsdiff but is missing from its type definitions
const hunksOf = (before: string, after: string, ignoreNewlineAtEof: boolean) =>
  structuredPatch("a", "b", before, after, "", "", {
    context: 3,
    ignoreNewlineAtEof,
  } as { context: number }).hunks

/**
 * Unified diff (hunks only, 3 lines of context) between two versions of a file, for display.
 * Computed on LF text so CRLF files do not show every line as changed. A missing newline at the
 * end of the file is not a change of that line: appending text to a file that lacks one would
 * otherwise show the old last line as removed and added again. (The exported patch is exact: it
 * is built separately, because `git apply` needs the true newline state.)
 */
export function unifiedDiff(before: string, after: string): string {
  const lf = (s: string) => s.replace(/\r\n/g, "\n")
  const a = lf(before)
  const b = lf(after)
  let hunks = hunksOf(a, b, true)
  // the only difference is the final newline: show it rather than "no changes"
  if (hunks.length === 0 && a !== b) hunks = hunksOf(a, b, false)
  return hunks
    .map(
      (h) =>
        `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@\n${h.lines.join("\n")}`,
    )
    .join("\n")
}
