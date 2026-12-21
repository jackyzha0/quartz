#!/usr/bin/env node
import module from "module"
import workerpool from "workerpool"
// before the dynamic import below, so the worker's modules come from Node's compile cache (the
// folder bootstrap-cli.mjs uses)
module.enableCompileCache?.(
  process.env.NODE_COMPILE_CACHE
    ? undefined
    : `${import.meta.dirname}/.quartz-cache/node-compile-cache`,
)
const cacheFile = "./.quartz-cache/transpiled-worker.mjs"
const { parseMarkdown, processHtml, renderPages, renderVirtualBodies } = await import(cacheFile)
workerpool.worker({
  parseMarkdown,
  processHtml,
  renderPages,
  renderVirtualBodies,
})
