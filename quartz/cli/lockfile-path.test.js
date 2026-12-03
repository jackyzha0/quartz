import test, { describe, afterEach } from "node:test"
import assert from "node:assert"
import fs from "fs"
import os from "os"
import path from "path"
import { currentLockfilePath, resolveLockfilePath } from "./lockfile-path.js"

describe("resolveLockfilePath", () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "quartz-lockfile-path-"))

  test("the lockfile is next to the config", () => {
    const quartz = tmp()
    const site = tmp()
    assert.strictEqual(
      resolveLockfilePath(path.join(site, "quartz.config.yaml"), quartz),
      path.join(site, "quartz.lock.json"),
    )
    // the usual setup: the config in Quartz's folder
    assert.strictEqual(
      resolveLockfilePath(path.join(quartz, "quartz.config.yaml"), quartz),
      path.join(quartz, "quartz.lock.json"),
    )
  })

  test("an existing lockfile in Quartz's folder is kept until the config's folder has one", () => {
    const quartz = tmp()
    const site = tmp()
    fs.writeFileSync(path.join(quartz, "quartz.lock.json"), "{}")
    const config = path.join(site, "quartz.config.yaml")
    assert.strictEqual(resolveLockfilePath(config, quartz), path.join(quartz, "quartz.lock.json"))
    fs.writeFileSync(path.join(site, "quartz.lock.json"), "{}")
    assert.strictEqual(resolveLockfilePath(config, quartz), path.join(site, "quartz.lock.json"))
  })
})

describe("currentLockfilePath", () => {
  const saved = process.env.QUARTZ_CONFIG_PATH
  afterEach(() => {
    if (saved === undefined) delete process.env.QUARTZ_CONFIG_PATH
    else process.env.QUARTZ_CONFIG_PATH = saved
  })

  test("follows QUARTZ_CONFIG_PATH, else Quartz's folder", () => {
    const site = fs.mkdtempSync(path.join(os.tmpdir(), "quartz-lockfile-current-"))
    delete process.env.QUARTZ_CONFIG_PATH
    assert.strictEqual(currentLockfilePath("/q"), path.join("/q", "quartz.lock.json"))
    process.env.QUARTZ_CONFIG_PATH = path.join(site, "quartz.config.yaml")
    assert.strictEqual(currentLockfilePath("/q"), path.join(site, "quartz.lock.json"))
  })
})
