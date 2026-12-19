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
