/** Font categories as Capsize names them; a row stores the index. */
export const CATEGORIES = ["sans-serif", "serif", "monospace", "display", "handwriting"] as const

/**
 * Metrics of one font family (from `@capsizecss/metrics`, see ./fontMetrics.generated.ts):
 * [category index, unitsPerEm, ascent, descent, lineGap, xWidthAvg, xWidthAvg of weight 700 if
 * the family has it]. xWidthAvg is the latin subset's average character width.
 */
export type FontMetricsRow =
  | readonly [number, number, number, number, number, number]
  | readonly [number, number, number, number, number, number, number]
