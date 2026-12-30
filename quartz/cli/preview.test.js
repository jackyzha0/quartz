import test, { after } from "node:test"
import assert from "node:assert"
import { registerHooks } from "node:module"
import { once } from "events"
import http from "http"
import yargs from "yargs"
import { BuildArgv } from "./args.js"

// Skip the site build and file watchers, but let both servers listen.
const stub = (code) => ({ url: `data:text/javascript,export default ${code}`, shortCircuit: true })
const hooks = registerHooks({
  resolve(id, context, next) {
    if (!context.parentURL?.endsWith("/cli/handlers.js")) return next(id, context)
    if (id === "esbuild") return stub("{ context: () => ({ rebuild: async () => {} }) }")
    if (id.includes("transpiled-build.mjs")) return stub("argv => { argv.watch = false }")
    return next(id, context)
  },
})
after(() => hooks.deregister())

const { handleBuild } = await import("./handlers.js")
const parse = (...args) => yargs(args).options(BuildArgv).strict().parseSync()

test("--host binds both preview servers independently of --remoteDevHost", async (t) => {
  const createServer = t.mock.method(http, "createServer")
  const argv = parse("--serve", "--host", "127.0.0.1", "--remoteDevHost", "example.org")
  await handleBuild({ ...argv, port: 0, wsPort: 0, concurrency: 1 })

  const addresses = {}
  for (const { result: server } of createServer.mock.calls) {
    t.after(() => server.close())
    if (!server.listening) await once(server, "listening")
    addresses[server.listenerCount("upgrade") ? "ws" : "http"] = server.address().address
  }
  assert.deepStrictEqual(addresses, { http: "127.0.0.1", ws: "127.0.0.1" })
})

test("--host may be omitted but cannot be empty or repeated", async (t) => {
  assert.strictEqual(parse("--serve", "--remoteDevHost", "example.org").host, undefined)
  assert.strictEqual(parse("--host", "::1").remoteDevHost, "")

  const error = t.mock.method(console, "error", () => {})
  t.mock.method(process, "exit", (code) => {
    throw new Error(`exit ${code}`)
  })
  for (const args of [["--host"], ["--host="], ["--host", "  "], ["--host", "a", "--host", "b"]]) {
    error.mock.resetCalls()
    await assert.rejects(handleBuild(parse(...args)), /exit 1/)
    assert.match(error.mock.calls[0].arguments[0], /--host requires/)
  }
})
