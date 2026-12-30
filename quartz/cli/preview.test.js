import test from "node:test"
import assert from "node:assert"
import { spawnSync } from "child_process"
import { once } from "events"
import http from "http"
import path from "path"
import yargs from "yargs"
import { BuildArgv } from "./args.js"
import { listenForPreview } from "./handlers.js"

const cli = path.resolve(import.meta.dirname, "..", "bootstrap-cli.mjs")
const parse = (args) => yargs(args).options(BuildArgv).parseSync()

test("build leaves the bind address unspecified unless --host is set", () => {
  assert.strictEqual(parse(["--serve"]).host, undefined)
  assert.strictEqual(parse(["--remoteDevHost", "example.org"]).host, undefined)
  assert.strictEqual(parse(["--host", "::1"]).host, "::1")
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

test("--host binds both preview servers independently of --remoteDevHost", async (t) => {
  const argv = parse(["--host", "127.0.0.1", "--remoteDevHost", "example.org"])
  const server = http.createServer()
  t.after(() => server.close())
  const wss = listenForPreview(server, { ...argv, port: 0, wsPort: 0 })
  t.after(() => wss.close())
  await Promise.all([once(server, "listening"), once(wss, "listening")])
  assert.strictEqual(server.address().address, "127.0.0.1")
  assert.strictEqual(wss.address().address, "127.0.0.1")
})
