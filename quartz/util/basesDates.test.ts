import assert from "node:assert/strict"
import test, { describe } from "node:test"
import { formatBasesDatesInHtml, parseQuotedIsoTimestamp } from "./basesDates"

describe("parseQuotedIsoTimestamp", () => {
  test("parses valid JSON-quoted ISO timestamps from Date serialization", () => {
    assert.deepEqual(parseQuotedIsoTimestamp('"2024-10-30T00:00:00.000Z"'), {
      rawIso: "2024-10-30T00:00:00.000Z",
      sortValue: "2024-10-30T00:00:00.000Z",
      displayDate: "2024-10-30",
    })
    assert.deepEqual(parseQuotedIsoTimestamp('"2024-02-29T12:34:56Z"'), {
      rawIso: "2024-02-29T12:34:56Z",
      sortValue: "2024-02-29T12:34:56.000Z",
      displayDate: "2024-02-29",
    })
    assert.deepEqual(parseQuotedIsoTimestamp('"2024-10-30T02:15:00+08:00"'), {
      rawIso: "2024-10-30T02:15:00+08:00",
      sortValue: "2024-10-29T18:15:00.000Z",
      displayDate: "2024-10-30",
    })
  })

  test("rejects empty, null-like, unquoted, non-date, and impossible calendar dates", () => {
    for (const input of [
      "",
      '""',
      "null",
      '"null"',
      "undefined",
      "2024-10-30T00:00:00.000Z",
      '"2024-10-30"',
      '"not-a-date"',
      '"2024-02-30T00:00:00.000Z"',
      '"2023-02-29T00:00:00.000Z"',
      '"2024-13-01T00:00:00.000Z"',
      '"2024-10-30T25:00:00.000Z"',
      '"2024-10-30T00:60:00.000Z"',
      '"2024-10-30T00:00:60.000Z"',
      '"2024-10-30T00:00:00+25:00"',
      '"2024-10-30T00:00:00+08:60"',
      '{"mtime":"2024-10-30T00:00:00.000Z"}',
    ]) {
      assert.equal(parseQuotedIsoTimestamp(input), undefined, `expected ${input} to be rejected`)
    }
  })
})

describe("formatBasesDatesInHtml", () => {
  test("formats file.mtime code cells and unquotes data-value in Bases tables", () => {
    const html = [
      "<!DOCTYPE html><html><body>",
      '<div class="bases-page">',
      '<table class="bases-table" data-view-type="table"><tbody><tr>',
      '<td data-value="健康笔记"><a href="./cards/a" class="internal internal-link" data-slug="cards/a">健康笔记</a></td>',
      '<td data-value="&quot;2024-10-30T00:00:00.000Z&quot;"><code>&quot;2024-10-30T00:00:00.000Z&quot;</code></td>',
      '<td data-value="&quot;2025-05-21T08:30:00+08:00&quot;" style="width:120px;min-width:120px"><code>&quot;2025-05-21T08:30:00+08:00&quot;</code></td>',
      '<td data-value="Cards"><span class="bases-text">Cards</span></td>',
      "</tr></tbody></table>",
      "</div></body></html>",
    ].join("")

    const out = formatBasesDatesInHtml(html)

    assert.ok(
      out.includes(
        '<td data-value="2024-10-30T00:00:00.000Z"><time datetime="2024-10-30T00:00:00.000Z">2024-10-30</time></td>',
      ),
    )
    assert.ok(
      out.includes(
        '<td data-value="2025-05-21T00:30:00.000Z" style="width:120px;min-width:120px"><time datetime="2025-05-21T08:30:00+08:00">2025-05-21</time></td>',
      ),
    )
    assert.ok(
      out.includes(
        '<td data-value="健康笔记"><a href="./cards/a" class="internal internal-link" data-slug="cards/a">健康笔记</a></td>',
      ),
    )
    assert.ok(out.includes('<td data-value="Cards"><span class="bases-text">Cards</span></td>'))
    assert.doesNotMatch(out, /<code>&quot;2024-10-30/)
  })

  test("preserves empty, null, invalid dates, non-date code strings, and attributed code tags", () => {
    const html = [
      "<!DOCTYPE html><html><body>",
      '<div class="bases-page"><table class="bases-table"><tbody><tr>',
      '<td data-value=""><span class="bases-empty">—</span></td>',
      '<td data-value="null"><code>null</code></td>',
      '<td data-value="&quot;2024-02-30T00:00:00.000Z&quot;"><code>&quot;2024-02-30T00:00:00.000Z&quot;</code></td>',
      '<td data-value="&quot;invalid&quot;"><code>&quot;invalid&quot;</code></td>',
      '<td data-value="{&quot;a&quot;:1}"><code>{&quot;a&quot;:1}</code></td>',
      '<td data-value="&quot;hello&quot;"><code>&quot;hello&quot;</code></td>',
      '<td data-value="&quot;2024-10-30T00:00:00.000Z&quot;"><code class="language-json">&quot;2024-10-30T00:00:00.000Z&quot;</code></td>',
      "</tr></tbody></table></div>",
      "</body></html>",
    ].join("")

    assert.equal(formatBasesDatesInHtml(html), html)
  })

  test("formats date code elements in list/cards/board views, arrays, and table group headers", () => {
    const html = [
      '<div class="bases-page">',
      '<table class="bases-table"><tbody>',
      '<tr class="bases-table-group-header"><td colSpan="2"><span class="bases-table-group-label">&quot;2024-10-30T00:00:00.000Z&quot;</span></td></tr>',
      '<tr><td data-value="list"><span class="bases-list"><code>&quot;2024-10-30T00:00:00.000Z&quot;</code><span class="bases-separator">, </span><code>&quot;2024-11-01T00:00:00.000Z&quot;</code></span></td></tr>',
      "</tbody></table>",
      '<span class="bases-card-value"><code>&quot;2024-10-30T00:00:00.000Z&quot;</code></span>',
      '<span class="bases-board-card-value"><code>&quot;2024-11-02T00:00:00.000Z&quot;</code></span>',
      '<span class="bases-rendered-value"><code>&quot;2024-11-03T00:00:00.000Z&quot;</code></span>',
      "</div>",
    ].join("")

    const out = formatBasesDatesInHtml(html)

    assert.ok(
      out.includes(
        '<span class="bases-table-group-label"><time datetime="2024-10-30T00:00:00.000Z">2024-10-30</time></span>',
      ),
    )
    assert.ok(
      out.includes(
        '<span class="bases-list"><time datetime="2024-10-30T00:00:00.000Z">2024-10-30</time><span class="bases-separator">, </span><time datetime="2024-11-01T00:00:00.000Z">2024-11-01</time></span>',
      ),
    )
    assert.ok(
      out.includes(
        '<span class="bases-card-value"><time datetime="2024-10-30T00:00:00.000Z">2024-10-30</time></span>',
      ),
    )
    assert.ok(
      out.includes(
        '<span class="bases-board-card-value"><time datetime="2024-11-02T00:00:00.000Z">2024-11-02</time></span>',
      ),
    )
    assert.ok(
      out.includes(
        '<span class="bases-rendered-value"><time datetime="2024-11-03T00:00:00.000Z">2024-11-03</time></span>',
      ),
    )
  })

  test("does not rewrite quoted ISO code outside Bases containers", () => {
    const html =
      '<!DOCTYPE html><html><body><article><p>Sample: <code>&quot;2024-10-30T00:00:00.000Z&quot;</code></p><div class="bases-page"></div></article></body></html>'

    assert.equal(formatBasesDatesInHtml(html), html)
  })

  test("keeps data-value sortable in chronological order", () => {
    const html = [
      '<div class="bases-page"><table class="bases-table"><tbody>',
      '<tr><td data-value="&quot;2025-05-21T00:00:00.000Z&quot;"><code>&quot;2025-05-21T00:00:00.000Z&quot;</code></td></tr>',
      '<tr><td data-value="&quot;2024-10-30T00:00:00.000Z&quot;"><code>&quot;2024-10-30T00:00:00.000Z&quot;</code></td></tr>',
      '<tr><td data-value="&quot;2025-05-21T08:00:00+08:00&quot;"><code>&quot;2025-05-21T08:00:00+08:00&quot;</code></td></tr>',
      '<tr><td data-value="&quot;2025-05-21T01:00:00.000Z&quot;"><code>&quot;2025-05-21T01:00:00.000Z&quot;</code></td></tr>',
      "</tbody></table></div>",
    ].join("")

    const out = formatBasesDatesInHtml(html)
    const values = Array.from(out.matchAll(/data-value="([^"]+)"/g), (match) => match[1]!)

    assert.deepEqual(values, [
      "2025-05-21T00:00:00.000Z",
      "2024-10-30T00:00:00.000Z",
      "2025-05-21T00:00:00.000Z",
      "2025-05-21T01:00:00.000Z",
    ])
    for (const value of values) {
      assert.ok(!Number.isNaN(Date.parse(value)), `expected valid date: ${value}`)
    }
    const sorted = [...values].sort((a, b) => a.localeCompare(b))
    assert.deepEqual(sorted, [
      "2024-10-30T00:00:00.000Z",
      "2025-05-21T00:00:00.000Z",
      "2025-05-21T00:00:00.000Z",
      "2025-05-21T01:00:00.000Z",
    ])
  })
})
