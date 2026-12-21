import test, { describe } from "node:test"
import assert from "node:assert"
import type { Pool } from "workerpool"
import { buildPool, closeBuildPool } from "./workerPool"

const PRESTARTED = Symbol.for("quartz.prestartedWorkerPool")

function fakePool() {
  const state = { terminated: false }
  const pool = {
    terminate: async () => {
      state.terminated = true
    },
  } as unknown as Pool
  return { pool, state }
}

describe("buildPool with threads the CLI started", () => {
  test("takes them when there are enough", async () => {
    const { pool, state } = fakePool()
    ;(globalThis as Record<symbol, unknown>)[PRESTARTED] = { pool, threads: 8 }
    assert.strictEqual(await buildPool(6), pool)
    assert.strictEqual(await buildPool(8), pool, "and keeps them")
    await closeBuildPool()
    assert.ok(state.terminated)
  })

  test("closeBuildPool stops them when the build didn't need them", async () => {
    const { pool, state } = fakePool()
    ;(globalThis as Record<symbol, unknown>)[PRESTARTED] = { pool, threads: 8 }
    await closeBuildPool()
    assert.ok(state.terminated)
    assert.strictEqual((globalThis as Record<symbol, unknown>)[PRESTARTED], undefined)
  })
})
