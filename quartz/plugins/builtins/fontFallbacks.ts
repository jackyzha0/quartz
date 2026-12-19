import { createRequire } from "node:module"

/**
 * Metric-adjusted fallback fonts: while a web font loads (`display=swap`), text renders in a
 * local system font that is scaled (`size-adjust`) and given the web font's vertical metrics
 * (`ascent-override`, …) so it takes the same space, and the swap no longer shifts the layout.
 * Same approach and math as next/font, fontaine and Capsize's `createFontStack`.
 *
 * Metrics come from `@capsizecss/metrics` (Google Fonts and common system fonts); only the files
 * of the configured fonts are loaded. A font without known metrics gets no fallback.
 */

export interface FontMetrics {
  familyName: string
  category?: string
  ascent: number
  descent: number
  lineGap: number
  unitsPerEm: number
  xWidthAvg: number
  subsets?: Record<string, { xWidthAvg: number }>
}

export type MetricsLoader = (family: string, variant?: "700") => FontMetrics | undefined

/**
 * Fonts `@capsizecss/metrics` doesn't have. Source Sans Pro (Quartz's default body font) was
 * renamed Source Sans 3, whose metrics differ (ascent 1024/descent 400 vs 984/273); these were
 * measured with `@capsizecss/unpack` from the files Google Fonts serves for "Source Sans Pro"
 * (v2.045, latin subset).
 */
const EXTRA_METRICS: Record<string, { regular: FontMetrics; "700": FontMetrics }> = {
  "source sans pro": {
    regular: {
      familyName: "Source Sans Pro",
      category: "sans-serif",
      ascent: 984,
      descent: -273,
      lineGap: 0,
      unitsPerEm: 1000,
      xWidthAvg: 418,
    },
    "700": {
      familyName: "Source Sans Pro",
      category: "sans-serif",
      ascent: 984,
      descent: -273,
      lineGap: 0,
      unitsPerEm: 1000,
      xWidthAvg: 443,
    },
  },
}

/** `@capsizecss/metrics` module name of a family: "IBM Plex Mono" → "iBMPlexMono". */
export function metricsModuleName(family: string): string | undefined {
  const compact = family.replace(/\s+/g, "")
  if (!/^[A-Za-z0-9]+$/.test(compact)) return undefined
  return compact.charAt(0).toLowerCase() + compact.slice(1)
}

const metricsCache = new Map<string, FontMetrics | undefined>()

/** Loads one font's metrics from `@capsizecss/metrics`; undefined when unknown. */
export const loadCapsizeMetrics: MetricsLoader = (family, variant) => {
  const key = `${family.toLowerCase()}/${variant ?? "regular"}`
  if (metricsCache.has(key)) return metricsCache.get(key)
  let metrics: FontMetrics | undefined = EXTRA_METRICS[family.toLowerCase()]?.[variant ?? "regular"]
  const name = metricsModuleName(family)
  if (!metrics && name) {
    try {
      const mod = createRequire(import.meta.url)(
        `@capsizecss/metrics/${name}${variant ? `/${variant}` : ""}`,
      )
      const loaded = (mod?.default ?? mod) as FontMetrics | undefined
      // module names are lossy (case); only accept the family that was asked for
      if (loaded && loaded.familyName.toLowerCase() === family.toLowerCase()) metrics = loaded
    } catch {
      metrics = undefined
    }
  }
  metricsCache.set(key, metrics)
  return metrics
}

interface LocalFallback {
  /** family in `@capsizecss/metrics` whose metrics the local fonts share */
  metricsFamily: string
  generic: string
  regular: string[]
  bold: string[]
}

/**
 * Local fonts per category. Liberation and Croscore fonts are metric-compatible with Arial,
 * Times New Roman and Courier New, so Linux without the Microsoft fonts gets the same result.
 */
const SANS: LocalFallback = {
  metricsFamily: "Arial",
  generic: "sans-serif",
  regular: ["Arial", "ArialMT", "Liberation Sans", "LiberationSans", "Arimo"],
  bold: [
    "Arial Bold",
    "Arial-BoldMT",
    "Liberation Sans Bold",
    "LiberationSans-Bold",
    "Arimo Bold",
    "Arimo-Bold",
  ],
}
const SERIF: LocalFallback = {
  metricsFamily: "Times New Roman",
  generic: "serif",
  regular: ["Times New Roman", "TimesNewRomanPSMT", "Liberation Serif", "LiberationSerif", "Tinos"],
  bold: [
    "Times New Roman Bold",
    "TimesNewRomanPS-BoldMT",
    "Liberation Serif Bold",
    "LiberationSerif-Bold",
    "Tinos Bold",
    "Tinos-Bold",
  ],
}
const MONO: LocalFallback = {
  metricsFamily: "Courier New",
  generic: "monospace",
  regular: ["Courier New", "CourierNewPSMT", "Liberation Mono", "LiberationMono", "Cousine"],
  bold: [
    "Courier New Bold",
    "CourierNewPS-BoldMT",
    "Liberation Mono Bold",
    "LiberationMono-Bold",
    "Cousine Bold",
    "Cousine-Bold",
  ],
}

function localFallbackFor(category: string | undefined): LocalFallback {
  if (category === "serif") return SERIF
  if (category === "monospace") return MONO
  return SANS
}

const xWidthAvg = (m: FontMetrics) => m.subsets?.latin?.xWidthAvg ?? m.xWidthAvg

/** Capsize's 4-decimal percentage. */
const percent = (value: number) => `${parseFloat((value * 100).toFixed(4))}%`

/** The overrides that make `fallback` occupy the space of `font` (Capsize's createFontStack). */
export function overrideValues(font: FontMetrics, fallback: FontMetrics) {
  const fontRatio = xWidthAvg(font) / font.unitsPerEm
  const fallbackRatio = xWidthAvg(fallback) / fallback.unitsPerEm
  const sizeAdjust = fontRatio && fallbackRatio ? fontRatio / fallbackRatio : 1
  const em = font.unitsPerEm * sizeAdjust
  return {
    ascentOverride: percent(font.ascent / em),
    descentOverride: percent(Math.abs(font.descent) / em),
    lineGapOverride: percent(font.lineGap / em),
    sizeAdjust: percent(sizeAdjust),
  }
}

export interface FallbackFont {
  family: string
  /** name of the generated fallback family, e.g. "Schibsted Grotesk Fallback" */
  fallbackFamily: string
  generic: string
  css: string
}

const quote = (name: string) => `"${name.replace(/["\\]/g, "")}"`

function fontFace(
  family: string,
  weight: string,
  locals: string[],
  o: ReturnType<typeof overrideValues>,
) {
  return [
    "@font-face {",
    `  font-family: ${quote(family)};`,
    `  src: ${locals.map((l) => `local(${quote(l)})`).join(", ")};`,
    `  font-weight: ${weight};`,
    `  ascent-override: ${o.ascentOverride};`,
    `  descent-override: ${o.descentOverride};`,
    `  line-gap-override: ${o.lineGapOverride};`,
    `  size-adjust: ${o.sizeAdjust};`,
    "}",
  ].join("\n")
}

/**
 * The fallback `@font-face` rules for one web font: a regular face (weights up to 549) and a
 * bold one (550 and up, from the bold local font) so bold text isn't synthesised from the
 * regular face, which is wider. Undefined when the font's or the local font's metrics are
 * unknown.
 */
export function fallbackFontFor(
  family: string,
  load: MetricsLoader = loadCapsizeMetrics,
): FallbackFont | undefined {
  const font = load(family)
  if (!font) return undefined
  const local = localFallbackFor(font.category)
  const fallback = load(local.metricsFamily)
  if (!fallback) return undefined
  const fallbackFamily = `${font.familyName} Fallback`
  const fontBold = load(family, "700")
  const fallbackBold = fontBold ? load(local.metricsFamily, "700") : undefined
  const bold =
    fontBold && fallbackBold
      ? overrideValues(fontBold, fallbackBold)
      : overrideValues(font, fallback)
  const css = [
    fontFace(fallbackFamily, "100 549", local.regular, overrideValues(font, fallback)),
    fontFace(fallbackFamily, "550 900", local.bold, bold),
  ].join("\n")
  return { family: font.familyName, fallbackFamily, generic: local.generic, css }
}

/** Splits a font-family value at top-level commas. */
function splitFamilies(value: string): string[] {
  return value
    .split(/,(?=(?:[^"']*["'][^"']*["'])*[^"']*$)/)
    .map((f) => f.trim())
    .filter(Boolean)
}

const unquote = (name: string) => name.replace(/^["']|["']$/g, "").trim()

/**
 * Inserts the fallback family right after the web font when the value starts with it: a single
 * family becomes `"Font", "Font Fallback", <generic>`, a stack gets the fallback as its second
 * entry. Other values are returned unchanged.
 */
export function withFallback(value: string, fallbacks: Map<string, FallbackFont>): string {
  const families = splitFamilies(value)
  const first = families[0]
  if (!first) return value
  const fallback = fallbacks.get(unquote(first).toLowerCase())
  if (!fallback) return value
  const rest = families.slice(1)
  if (rest.some((f) => unquote(f) === fallback.fallbackFamily)) return value
  return [
    quote(unquote(first)),
    quote(fallback.fallbackFamily),
    ...(rest.length > 0 ? rest : [fallback.generic]),
  ].join(", ")
}

/** Fallbacks for the given web font families, keyed by lowercased family name. */
export function fallbackFonts(
  families: string[],
  load: MetricsLoader = loadCapsizeMetrics,
): Map<string, FallbackFont> {
  const result = new Map<string, FallbackFont>()
  for (const family of families) {
    const key = family.trim().toLowerCase()
    if (!key || result.has(key)) continue
    const fallback = fallbackFontFor(family.trim(), load)
    if (fallback) result.set(key, fallback)
  }
  return result
}
