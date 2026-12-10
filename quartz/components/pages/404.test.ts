import test, { describe } from "node:test"
import assert from "node:assert"
import { h } from "preact"
import { render } from "preact-render-to-string"
import NotFoundConstructor from "./404"
import type { QuartzComponentProps } from "../types"

const NotFound = NotFoundConstructor()

function renderNotFound(
  baseUrl: string | undefined,
  argv: { serve: boolean; baseDir?: string },
): string {
  const props = {
    cfg: {
      pageTitle: "Site",
      baseUrl,
      locale: "en-US",
    },
    ctx: { argv },
  } as unknown as QuartzComponentProps
  return render(h(NotFound, props))
}

const homeHref = (html: string) => /<a href="([^"]*)">/.exec(html)?.[1]

describe("NotFound (404)", () => {
  test("home link includes trailing slash for subpath baseUrl builds", () => {
    assert.strictEqual(homeHref(renderNotFound("example.com", { serve: false })), "/")
    assert.strictEqual(homeHref(renderNotFound("example.com/", { serve: false })), "/")
    assert.strictEqual(homeHref(renderNotFound("example.com/docs", { serve: false })), "/docs/")
    assert.strictEqual(homeHref(renderNotFound("example.com/docs/", { serve: false })), "/docs/")
    assert.strictEqual(homeHref(renderNotFound("example.com/a/b", { serve: false })), "/a/b/")
    assert.strictEqual(homeHref(renderNotFound(undefined, { serve: false })), "/")
  })

  test("home link uses --baseDir with trailing slash under --serve", () => {
    assert.strictEqual(homeHref(renderNotFound("example.com/sub", { serve: true })), "/")
    assert.strictEqual(
      homeHref(renderNotFound("example.com/sub", { serve: true, baseDir: "docs" })),
      "/docs/",
    )
    assert.strictEqual(
      homeHref(renderNotFound("example.com/sub", { serve: true, baseDir: "/docs/" })),
      "/docs/",
    )
  })
})
