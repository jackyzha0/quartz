import assert from "node:assert/strict"
import test, { beforeEach, describe } from "node:test"
import { h, type VNode } from "preact"
import { render } from "preact-render-to-string"
import type { QuartzComponent } from "../components/types"
import type { BuildCtx } from "./ctx"
import { getDiagnostics, resetDiagnostics } from "./diagnostics"
import {
  collectIcons,
  iconSpriteHref,
  iconSpriteSvg,
  renderWithIconSprite,
  withIconSprite,
} from "./icons"
import { FullSlug } from "./path"

const component = (name: string, icons: Record<string, unknown>): QuartzComponent => {
  const c: QuartzComponent = () => null
  c.displayName = name
  c.icons = icons
  return c
}

const sun = h("path", { d: "M0 0h10v10z", "stroke-width": "2" })

/** A component like Darkmode: the icon inline, with its title, as data-icon. */
const Toggle = () =>
  h(
    "button",
    { class: "toggle" },
    h(
      "svg",
      { "data-icon": "test-sun", class: "sun", viewBox: "5 8 14 8", "aria-label": "Sun" },
      h("title", null, "Sun"),
      sun,
    ),
    h("svg", { class: "other", viewBox: "0 0 1 1" }, h("circle", { r: "1" })),
  )

const ctx = (sprite?: { file: string; names: string[] }, baseUrl = "example.com/site") =>
  ({ iconSprite: sprite, cfg: { configuration: { baseUrl } } }) as unknown as BuildCtx

describe("collectIcons", () => {
  beforeEach(() => resetDiagnostics())

  test("renders each component's drawings as SVG markup", () => {
    const icons = collectIcons([
      component("A", { "a-sun": sun, "a-raw": '<path d="M1 1"/>' }),
      component("B", { "b-pair": [h("path", { d: "M2 2" }), h("circle", { r: "3" })] }),
    ])
    assert.deepEqual(Object.fromEntries(icons), {
      "a-sun": '<path d="M0 0h10v10z" stroke-width="2"></path>',
      "a-raw": '<path d="M1 1"/>',
      "b-pair": '<path d="M2 2"></path><circle r="3"></circle>',
    })
    assert.equal(getDiagnostics().length, 0)
  })

  test("keeps the first drawing of a name declared twice differently, with a warning", () => {
    const icons = collectIcons([
      component("A", { shared: sun }),
      component("B", { shared: sun }),
      component("C", { shared: h("circle", { r: "1" }) }),
    ])
    assert.equal(icons.get("shared"), '<path d="M0 0h10v10z" stroke-width="2"></path>')
    const warnings = getDiagnostics().map((d) => d.message)
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /"shared" is declared by A and, with another drawing, by C/)
  })

  test("skips names that aren't valid ids, with a warning", () => {
    const icons = collectIcons([component("A", { "bad name": sun, "1x": sun, ok: sun })])
    assert.deepEqual([...icons.keys()], ["ok"])
    assert.equal(getDiagnostics().length, 2)
  })
})

test("iconSpriteSvg: symbols without viewBox, sorted, overflow visible", () => {
  const svg = iconSpriteSvg(
    new Map([
      ["b", "<circle/>"],
      ["a", "<path/>"],
    ]),
  )
  assert.equal(
    svg,
    '<svg xmlns="http://www.w3.org/2000/svg">' +
      '<symbol id="a" overflow="visible"><path/></symbol>' +
      '<symbol id="b" overflow="visible"><circle/></symbol></svg>',
  )
})

describe("iconSpriteHref", () => {
  const sprite = { file: "static/icons-abc.svg", names: ["test-sun"] }
  test("is relative to the page", () => {
    assert.equal(iconSpriteHref(ctx(sprite), "notes/a" as FullSlug), "../static/icons-abc.svg")
    assert.equal(iconSpriteHref(ctx(sprite), "index" as FullSlug), "./static/icons-abc.svg")
  })
  test("is absolute on the 404 page, which is served at any path", () => {
    assert.equal(iconSpriteHref(ctx(sprite), "404" as FullSlug), "/site/static/icons-abc.svg")
  })
  test("is undefined without a sprite", () => {
    assert.equal(iconSpriteHref(ctx(), "index" as FullSlug), undefined)
  })
})

describe("withIconSprite", () => {
  const sprite = { file: "static/icons-abc.svg", names: ["test-sun"] }
  const toggle = () => render(h(Toggle, {}))

  test("replaces the drawing of a known data-icon, keeping the svg's attributes and title", () => {
    assert.deepEqual(withIconSprite(sprite, "../static/icons-abc.svg", toggle), {
      value:
        '<button class="toggle">' +
        '<svg data-icon="test-sun" class="sun" viewBox="5 8 14 8" aria-label="Sun"><title>Sun</title>' +
        '<use href="../static/icons-abc.svg#test-sun"></use></svg>' +
        '<svg class="other" viewBox="0 0 1 1"><circle r="1"></circle></svg></button>',
      used: true,
    })
  })

  test("leaves icons inline without a sprite, for a name the sprite lacks, and after the render", () => {
    const inline = toggle()
    assert.match(inline, /<title>Sun<\/title><path d="M0 0h10v10z" stroke-width="2"><\/path>/)
    assert.deepEqual(withIconSprite(undefined, undefined, toggle), { value: inline, used: false })
    const other = { file: "static/icons-abc.svg", names: ["other"] }
    assert.deepEqual(withIconSprite(other, "x.svg", toggle), { value: inline, used: false })
    // the hook is only active during withIconSprite
    withIconSprite(sprite, "x.svg", toggle)
    assert.equal(toggle(), inline)
  })
})

describe("renderWithIconSprite", () => {
  const sprite = { file: "static/icons-abc.svg", names: ["test-sun"] }
  const page = (body: () => VNode) => () =>
    render(
      h(
        "html",
        null,
        h(
          "head",
          null,
          h("link", { rel: "preload", href: "x.svg", as: "image", "data-icon-sprite": "" }),
          h("link", { rel: "preload", href: "a.css", as: "style" }),
        ),
        h("body", null, body()),
      ),
    )

  test("keeps the sprite's preload on a page with an icon", () => {
    const html = renderWithIconSprite(
      sprite,
      "x.svg",
      page(() => h(Toggle, {})),
    )
    assert.match(html, /<link rel="preload" href="x.svg" as="image" data-icon-sprite\/>/)
    assert.match(html, /<use href="x.svg#test-sun">/)
  })

  test("removes it from a page without icons, and only it", () => {
    const html = renderWithIconSprite(
      sprite,
      "x.svg",
      page(() => h("p", null, "Not found")),
    )
    assert.doesNotMatch(html, /data-icon-sprite/)
    assert.match(html, /<link rel="preload" href="a.css" as="style"\/>/)
  })
})
