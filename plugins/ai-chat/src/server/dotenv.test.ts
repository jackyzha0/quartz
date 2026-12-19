import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { lookupSetting, parseDotEnv } from "./dotenv"

test("parses quotes, comments and export", () => {
  assert.deepEqual(parseDotEnv("# c\nA=1\nexport B=\"two words\" # x\nC='q'\nD=v # note\n"), {
    A: "1",
    B: "two words",
    C: "q",
    D: "v",
  })
})

test("environment wins, then .env.local, then .env", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aichat-env-"))
  fs.writeFileSync(path.join(dir, ".env"), "K=from-env-file\nONLY=a\n")
  fs.writeFileSync(path.join(dir, ".env.local"), "K=from-local\n")
  assert.equal(lookupSetting("K", { K: "proc" }, dir), "proc")
  assert.equal(lookupSetting("K", {}, dir), "from-local")
  assert.equal(lookupSetting("ONLY", {}, dir), "a")
  assert.equal(lookupSetting("NOPE", {}, dir), undefined)
  fs.rmSync(dir, { recursive: true })
})
