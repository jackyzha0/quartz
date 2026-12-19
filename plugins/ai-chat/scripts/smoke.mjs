// Loads the built plugin the way Quartz does (plain node, ESM). Unit tests run on the TypeScript
// sources, so only this catches a bundling problem such as an unsupported dynamic require.
const mod = await import(new URL("../dist/index.js", import.meta.url))
for (const name of ["AIChat", "emitter", "AIChatServer"]) {
  if (typeof mod[name] !== "function") throw new Error(`dist/index.js does not export ${name}`)
}
const routes = (() => {
  process.env.AICHAT_SMOKE_KEY = "x"
  return mod.emitter({ apiKeyEnv: "AICHAT_SMOKE_KEY" }).serverRoutes()
})()
const paths = routes.map((r) => r.path).sort()
for (const p of [
  "/__ai/apply",
  "/__ai/chat",
  "/__ai/reject",
  "/__ai/reset",
  "/__ai/source",
  "/__ai/status",
]) {
  if (!paths.includes(p)) throw new Error(`missing route ${p}`)
}
console.log("smoke ok:", paths.join(" "))

// Production builds must not bundle the chat: scripts and styles are only attached while serving.
const comps = await import(new URL("../dist/components/index.js", import.meta.url))
delete process.env.QUARTZ_SERVE
const prod = comps.AIChat()
if (prod.afterDOMLoaded || prod.css)
  throw new Error("AIChat attaches its script/styles outside --serve")
process.env.QUARTZ_SERVE = "1"
const dev = comps.AIChat()
if (!dev.afterDOMLoaded || !dev.css) throw new Error("AIChat has no script/styles under --serve")
console.log("smoke ok: production gating")
