import assert from "node:assert/strict"
import test, { describe } from "node:test"
import { fileURLToPath } from "node:url"
import { Features, transform } from "lightningcss"
import { compile } from "sass"

const lightningTargets = {
  safari: (15 << 16) | (6 << 8),
  ios_saf: (15 << 16) | (6 << 8),
  edge: 115 << 16,
  firefox: 102 << 16,
  chrome: 109 << 16,
}

function compileBaseCss(): string {
  const scssPath = fileURLToPath(new URL("./base.scss", import.meta.url))
  const { css } = compile(scssPath)
  return transform({
    filename: "index.css",
    code: Buffer.from(`@layer quartz-base {\n${css}\n}`),
    minify: true,
    targets: lightningTargets,
    include: Features.MediaQueries,
  }).code.toString()
}

function rulesMatching(css: string, selectorPattern: RegExp) {
  return [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)]
    .map(([, selector, body]) => ({ selector, body }))
    .filter(({ selector }) => selectorPattern.test(selector))
}

describe("base.scss task lists", () => {
  const css = compileBaseCss()

  test("removes list bullets and left padding for both tight and loose task items", () => {
    for (const selectorPattern of [
      /\.page article li:has\(>input\[type=checkbox\]\)(?:$|[,)])/,
      /\.page article li:has\(>p:first-of-type>input\[type=checkbox\]\)(?:$|[,)])/,
    ]) {
      const matches = rulesMatching(css, selectorPattern)
      assert.ok(
        matches.some(
          ({ body }) => body.includes("list-style-type:none") && body.includes("padding-left:0"),
        ),
        `expected bullet-removal rule for ${selectorPattern}`,
      )
    }
  })

  test("styles checked tight task items and checked loose task paragraphs as done", () => {
    for (const selectorPattern of [
      /\.page article li:has\(>input\[type=checkbox\]:checked\)(?:$|[,)])/,
      /\.page article li:has\(>p:first-of-type>input\[type=checkbox\]:checked\)>p(?:$|[,)])/,
    ]) {
      const matches = rulesMatching(css, selectorPattern)
      assert.ok(
        matches.some(
          ({ body }) =>
            body.includes("text-decoration:line-through") &&
            body.includes("text-decoration-color:var(--gray)") &&
            body.includes("color:var(--gray)"),
        ),
        `expected done task rule for ${selectorPattern}`,
      )
    }
  })
})
