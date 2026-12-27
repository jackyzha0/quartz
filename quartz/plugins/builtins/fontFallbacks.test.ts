import test, { describe } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import { createRequire } from "node:module"
import type { BuildCtx } from "../../util/ctx"
import {
  fallbackFontFor,
  fallbackFonts,
  loadCapsizeMetrics,
  overrideValues,
  withFallback,
} from "./fontFallbacks"
import { Fonts, resolveFonts, resolveFontSpecs, withFallbackFonts } from "./fonts"
import { GENERATED_FILE, renderFontMetrics } from "./generate-font-metrics"

describe("metric-adjusted fallback fonts", () => {
  test("the committed metrics table is what the generator produces (npm run generate-font-metrics)", async () => {
    assert.strictEqual(fs.readFileSync(GENERATED_FILE, "utf8"), await renderFontMetrics())
  })

  test("the table matches @capsizecss/metrics", () => {
    const require = createRequire(import.meta.url)
    for (const [module, family] of [
      ["schibstedGrotesk", "Schibsted Grotesk"],
      ["iBMPlexMono", "IBM Plex Mono"],
      ["arial", "Arial"],
      ["timesNewRoman", "Times New Roman"],
      ["courierNew", "Courier New"],
      ["lora", "Lora"],
      ["notoSansJP", "Noto Sans JP"],
    ]) {
      for (const variant of [undefined, "700"] as const) {
        const expected = require(`@capsizecss/metrics/${module}${variant ? `/${variant}` : ""}`)
        const actual = loadCapsizeMetrics(family, variant)!
        assert.strictEqual(actual.familyName, expected.familyName)
        assert.strictEqual(actual.category, expected.category)
        for (const key of ["unitsPerEm", "ascent", "descent", "lineGap"] as const)
          assert.strictEqual(
            actual[key],
            (variant ? require(`@capsizecss/metrics/${module}`) : expected)[key],
            `${family} ${key}`,
          )
        assert.strictEqual(
          actual.xWidthAvg,
          expected.subsets.latin.xWidthAvg,
          `${family} ${variant}`,
        )
      }
    }
  })

  test("lookup ignores case and extra spaces; unknown names are undefined", () => {
    assert.strictEqual(loadCapsizeMetrics("  ibm   plex MONO")?.familyName, "IBM Plex Mono")
    assert.strictEqual(loadCapsizeMetrics("../../etc/passwd"), undefined)
    assert.strictEqual(loadCapsizeMetrics("constructor"), undefined)
    assert.strictEqual(loadCapsizeMetrics("ABeeZee", "700"), undefined)
  })

  test("Schibsted Grotesk over Arial matches Capsize's createFontStack", () => {
    // expected values: createFontStack([schibstedGrotesk, arial]) and the /700 variants
    // (@capsizecss/core 4.x, @capsizecss/metrics 4.5.0)
    const font = fallbackFontFor("Schibsted Grotesk")!
    assert.strictEqual(font.fallbackFamily, "Schibsted Grotesk Fallback")
    assert.strictEqual(font.generic, "sans-serif")
    const [regular, bold] = font.css.split("@font-face").slice(1)
    assert.match(regular, /src: local\("Arial"\), local\("ArialMT"\), local\("Liberation Sans"\)/)
    assert.match(regular, /font-weight: 100 549;/)
    assert.match(regular, /ascent-override: 93\.4593%;/)
    assert.match(regular, /descent-override: 24\.6733%;/)
    assert.match(regular, /line-gap-override: 0%;/)
    assert.match(regular, /size-adjust: 104\.4907%;/)
    assert.match(bold, /src: local\("Arial Bold"\), local\("Arial-BoldMT"\)/)
    assert.match(bold, /font-weight: 550 900;/)
    assert.match(bold, /ascent-override: 95\.709%;/)
    assert.match(bold, /descent-override: 25\.2672%;/)
    assert.match(bold, /size-adjust: 102\.0346%;/)
  })

  test("the formula, on explicit metrics", () => {
    const font = {
      familyName: "A",
      ascent: 2000,
      descent: -528,
      lineGap: 0,
      unitsPerEm: 2048,
      xWidthAvg: 954,
    }
    const arial = {
      familyName: "Arial",
      ascent: 1854,
      descent: -434,
      lineGap: 67,
      unitsPerEm: 2048,
      xWidthAvg: 913,
    }
    assert.deepStrictEqual(overrideValues(font, arial), {
      ascentOverride: "93.4593%",
      descentOverride: "24.6733%",
      lineGapOverride: "0%",
      sizeAdjust: "104.4907%",
    })
  })

  test("the fallback font follows the category", () => {
    assert.match(fallbackFontFor("IBM Plex Mono")!.css, /local\("Courier New"\)/)
    assert.match(fallbackFontFor("IBM Plex Mono")!.css, /size-adjust: 99\.9837%;/)
    assert.strictEqual(fallbackFontFor("IBM Plex Mono")!.generic, "monospace")
    const lora = fallbackFontFor("Lora")!
    assert.match(lora.css, /local\("Times New Roman"\)/)
    assert.match(lora.css, /ascent-override: 87\.3264%;[\s\S]*size-adjust: 115\.2%;/)
  })

  test("Source Sans Pro (not in @capsizecss/metrics) uses its measured metrics", () => {
    assert.ok(loadCapsizeMetrics("Source Sans Pro"))
    assert.match(fallbackFontFor("Source Sans Pro")!.css, /font-family: "Source Sans Pro Fallback"/)
  })

  test("a font without metrics gets no fallback and no error", () => {
    assert.strictEqual(fallbackFontFor("Not A Real Font"), undefined)
    assert.strictEqual(fallbackFontFor("Weird/../Name"), undefined)
    assert.strictEqual(fallbackFonts(["Not A Real Font"]).size, 0)
  })

  test("the fallback family goes right after the web font", () => {
    const fallbacks = fallbackFonts(["Schibsted Grotesk"])
    assert.strictEqual(
      withFallback("Schibsted Grotesk", fallbacks),
      '"Schibsted Grotesk", "Schibsted Grotesk Fallback", sans-serif',
    )
    assert.strictEqual(
      withFallback('"Schibsted Grotesk", system-ui, sans-serif', fallbacks),
      '"Schibsted Grotesk", "Schibsted Grotesk Fallback", system-ui, sans-serif',
    )
    assert.strictEqual(withFallback("Inter, sans-serif", fallbacks), "Inter, sans-serif")
  })

  test("the fonts built-in emits fallbacks for web fonts, not for local fonts", () => {
    delete (globalThis as Record<string, unknown>).__quartzFonts
    const opts = { header: "Schibsted Grotesk", body: "Not A Real Font" }
    const fonts = resolveFonts(opts, {})
    const specs = resolveFontSpecs(opts, {})
    const web = withFallbackFonts(fonts, specs, "googleFonts")
    assert.strictEqual(
      web.fonts.header,
      '"Schibsted Grotesk", "Schibsted Grotesk Fallback", sans-serif',
    )
    assert.strictEqual(web.fonts.h1, web.fonts.header)
    assert.strictEqual(web.fonts.body, "Not A Real Font")
    assert.match(web.fallbackCss, /"Schibsted Grotesk Fallback"/)
    assert.match(web.fallbackCss, /"IBM Plex Mono Fallback"/)
    assert.deepStrictEqual(withFallbackFonts(fonts, specs, "selfHosted"), web)
    const local = withFallbackFonts(fonts, specs, "local")
    assert.strictEqual(local.fonts, fonts)
    assert.strictEqual(local.fallbackCss, "")

    const css = (fontOrigin: string) => {
      const ctx = { cfg: { configuration: { theme: {} } } } as unknown as BuildCtx
      const res = Fonts({ fontOrigin: fontOrigin as never })!.externalResources!(ctx) as {
        css: { content: string }[]
      }
      return res.css.map((c) => c.content).join("\n")
    }
    assert.match(
      css("googleFonts"),
      /--bodyFont: "Source Sans Pro", "Source Sans Pro Fallback", sans-serif;/,
    )
    assert.match(css("googleFonts"), /@font-face \{\n {2}font-family: "Schibsted Grotesk Fallback"/)
    assert.match(css("local"), /--bodyFont: "Source Sans Pro";/)
    assert.doesNotMatch(css("local"), /@font-face|Fallback/)
  })
})
