import { test } from "node:test"
import assert from "node:assert/strict"
import { CONSENT_KEY, giveConsent, hasConsent } from "./consent"

test("consent is remembered once given", () => {
  const data = new Map<string, string>()
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  }
  assert.equal(hasConsent(storage), false)
  giveConsent(storage)
  assert.equal(data.get(CONSENT_KEY), "1")
  assert.equal(hasConsent(storage), true)
})

test("blocked or missing storage never throws, and means no consent", () => {
  const blocked = {
    getItem: () => {
      throw new Error("denied")
    },
    setItem: () => {
      throw new Error("denied")
    },
  }
  assert.equal(hasConsent(blocked), false)
  assert.doesNotThrow(() => giveConsent(blocked))
  assert.equal(hasConsent(null), false)
  assert.doesNotThrow(() => giveConsent(null))
})
