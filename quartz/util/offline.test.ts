import assert from "node:assert/strict"
import test, { describe } from "node:test"
import { h } from "preact"
import { render } from "preact-render-to-string"
import { isOffline, offlineHref, pageSlugs, withOfflineLinks } from "./offline"
import { FullSlug } from "./path"

const slugs = new Set(["index", "notes/a", "notes/v1.2", "notes/index", "folder/index", "Über uns"])
const from = "notes/a" as FullSlug
const link = (href: string) => offlineHref(href, from, slugs)

describe("offlineHref", () => {
  test("links a page to its .html file", () => {
    assert.equal(link("./b"), "./b.html")
    assert.equal(link("../index"), "../index.html")
    assert.equal(link("../tags/x"), "../tags/x.html") // a page without a source file
  })

  test("links a folder to its index.html", () => {
    assert.equal(link("../folder/"), "../folder/index.html")
    assert.equal(link("../folder"), "../folder/index.html") // folder/index is a page
    assert.equal(link("."), "./index.html")
    assert.equal(link(".."), "../index.html")
  })

  test("keeps the query and anchor", () => {
    assert.equal(link("./b#heading"), "./b.html#heading")
    assert.equal(link("../folder/?q=1#x"), "../folder/index.html?q=1#x")
  })

  test("treats a page's slug with a dot as a page, and other dotted names as files", () => {
    assert.equal(link("./v1.2"), "./v1.2.html")
    assert.equal(link("./image.png"), "./image.png")
    assert.equal(link("../static/contentIndex.json"), "../static/contentIndex.json")
  })

  test("decodes the link to find the page", () => {
    assert.equal(link("../%C3%9Cber%20uns"), "../%C3%9Cber%20uns.html")
  })

  test("leaves anchors, URLs, root-relative links and .html links alone", () => {
    for (const href of [
      "",
      "#x",
      "https://example.com/a",
      "mailto:a@b.c",
      "/a",
      "//cdn/x",
      "./b.html",
    ]) {
      assert.equal(link(href), href)
    }
  })
})

test("withOfflineLinks rewrites links while a page renders offline, and only then", () => {
  const page = () => render(h("p", null, h("a", { href: "./b" }, "b"), h("a", { href: "#x" }, "x")))
  assert.equal(
    withOfflineLinks(true, from, slugs, page),
    '<p><a href="./b.html">b</a><a href="#x">x</a></p>',
  )
  assert.equal(
    withOfflineLinks(false, from, slugs, page),
    '<p><a href="./b">b</a><a href="#x">x</a></p>',
  )
  assert.equal(page(), '<p><a href="./b">b</a><a href="#x">x</a></p>')
})

test("isOffline", () => {
  assert.equal(isOffline({ offline: true }), true)
  assert.equal(isOffline({}), false)
  assert.equal(isOffline(undefined), false)
})

test("pageSlugs: source and virtual pages, without reading a virtual page's tree", () => {
  const virtual: [unknown, { data: { slug?: string } }] = [
    undefined,
    { data: { slug: "tags/a/index" } },
  ]
  Object.defineProperty(virtual, 0, {
    get: () => {
      throw new Error("tree read")
    },
  })
  const ctx = { allSlugs: ["index", "notes/a"], virtualPages: [virtual] }
  assert.deepEqual([...pageSlugs(ctx)], ["index", "notes/a", "tags/a/index"])
  assert.equal(offlineHref("../tags/a", from, pageSlugs(ctx)), "../tags/a/index.html")
})
