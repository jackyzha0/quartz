#!/usr/bin/env node
import module from "module"
import workerpool from "workerpool"
// before the dynamic import below, so the worker's modules come from Node's compile cache
module.enableCompileCache?.()
const cacheFile = "./.quartz-cache/transpiled-worker.mjs"
const { parseMarkdown, processHtml } = await import(cacheFile)
workerpool.worker({
  parseMarkdown,
  processHtml,
})
