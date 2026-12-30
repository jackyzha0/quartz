import test from "node:test"
import assert from "node:assert"
import { spawnSync } from "child_process"
import path from "path"
import yargs from "yargs"
import { BuildArgv } from "./args.js"

const cli = path.resolve(import.meta.dirname, "..", "bootstrap-cli.mjs")
const parse = (args) => yargs(args).options(BuildArgv).strict().parseSync()

test("build leaves the bind address unspecified unless --host is set", () => {
  assert.strictEqual(parse(["--serve"]).host, undefined)
  assert.strictEqual(parse(["--remoteDevHost", "example.org"]).host, undefined)
})

test("--host and --remoteDevHost are independent", () => {
  const argv = parse(["--serve", "--host", "::1", "--remoteDevHost", "example.org"])
  assert.strictEqual(argv.host, "::1")
  assert.strictEqual(argv.remoteDevHost, "example.org")
  assert.strictEqual(parse(["--host", "127.0.0.1"]).remoteDevHost, "")
})

test("an empty or repeated --host cannot fall back to all interfaces", () => {
  for (const args of [["--host"], ["--host="], ["--host", "  "], ["--host", "a", "--host", "b"]]) {
    const result = spawnSync(process.execPath, [cli, "build", "-C", "missing.yaml", ...args], {
      encoding: "utf-8",
      timeout: 30_000,
    })
    assert.strictEqual(result.status, 1, result.stdout + result.stderr)
    assert.match(result.stderr, /--host requires a single hostname or IP address/)
  }
})
