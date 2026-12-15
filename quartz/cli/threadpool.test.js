import test, { describe } from "node:test"
import assert from "node:assert"
import { threadpoolSize } from "./threadpool.js"

describe("threadpoolSize", () => {
  test("one thread per CPU core", () => {
    assert.strictEqual(threadpoolSize(undefined, 16), "16")
  })

  test("never below libuv's default of 4", () => {
    assert.strictEqual(threadpoolSize(undefined, 2), "4")
  })

  test("keeps the user's UV_THREADPOOL_SIZE", () => {
    assert.strictEqual(threadpoolSize("2", 16), undefined)
    assert.strictEqual(threadpoolSize("", 16), "16")
  })
})
