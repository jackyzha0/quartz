import { describe, test } from "node:test"
import assert from "node:assert"
import { siteBasePath } from "./basePath"

describe("siteBasePath", () => {
  test("is baseUrl's path in a build", () => {
    assert.strictEqual(siteBasePath({ serve: false }, "example.com"), "")
    assert.strictEqual(siteBasePath({ serve: false }, "example.com/sub/"), "/sub")
    assert.strictEqual(siteBasePath({ serve: false }), "")
  })

  test("is --baseDir under --serve, where the dev server serves the site (#2742)", () => {
    assert.strictEqual(siteBasePath({ serve: true, baseDir: "/docs" }, "example.com/sub"), "/docs")
    assert.strictEqual(siteBasePath({ serve: true, baseDir: "docs/" }), "/docs")
    assert.strictEqual(siteBasePath({ serve: true, baseDir: "" }, "example.com/sub"), "")
    assert.strictEqual(siteBasePath({ serve: true }, "example.com/sub"), "")
  })
})
