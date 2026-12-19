import test, { describe } from "node:test"
import assert from "node:assert"
import { findQuote, makeQuote } from "./quote"

describe("quote selectors", () => {
  const text = "Alpha beta gamma. Delta beta gamma. Epsilon beta zeta."

  test("makeQuote captures context around the span", () => {
    const start = text.indexOf("beta")
    const q = makeQuote(text, start, start + 4)
    assert.strictEqual(q.quote, "beta")
    assert.strictEqual(q.prefix, "Alpha ")
    assert.ok(q.suffix.startsWith(" gamma."))
  })

  test("findQuote returns the unique occurrence", () => {
    assert.deepStrictEqual(findQuote(text, makeQuote(text, 0, 5)), { start: 0, end: 5 })
  })

  test("findQuote disambiguates repeated quotes by prefix/suffix", () => {
    const second = text.indexOf("beta", text.indexOf("Delta"))
    const third = text.lastIndexOf("beta")
    assert.deepStrictEqual(findQuote(text, makeQuote(text, second, second + 4)), {
      start: second,
      end: second + 4,
    })
    assert.deepStrictEqual(findQuote(text, makeQuote(text, third, third + 4)), {
      start: third,
      end: third + 4,
    })
  })

  test("re-anchors after text was inserted before the quote", () => {
    const q = makeQuote(text, text.lastIndexOf("beta"), text.lastIndexOf("beta") + 4)
    const changed = "Intro line. " + text
    const span = findQuote(changed, q)!
    assert.strictEqual(changed.slice(span.start, span.end), "beta")
    assert.ok(changed.slice(span.start - 8, span.start).includes("Epsilon"))
  })

  test("returns null when the quote no longer exists or is empty", () => {
    assert.strictEqual(findQuote("nothing here", { quote: "beta", prefix: "", suffix: "" }), null)
    assert.strictEqual(findQuote(text, { quote: "", prefix: "", suffix: "" }), null)
  })
})
