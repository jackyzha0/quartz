import workerpool, { Pool } from "workerpool"
import esbuild from "esbuild"
import os from "os"
import path from "path"
import { BuildCtx } from "./ctx"
import { QUARTZ } from "./path"

/** Bundle quartz/worker.ts for the worker threads (bootstrap-worker.mjs imports it). */
export async function transpileWorkerScript() {
  // transpile worker script
  const cacheFile = "./.quartz-cache/transpiled-worker.mjs"
  const fp = "./quartz/worker.ts"
  return esbuild.build({
    entryPoints: [fp],
    outfile: path.join(QUARTZ, cacheFile),
    bundle: true,
    keepNames: true,
    platform: "node",
    format: "esm",
    packages: "external",
    sourcemap: true,
    sourcesContent: false,
    plugins: [
      {
        name: "css-and-scripts-as-text",
        setup(build) {
          build.onLoad({ filter: /\.scss$/ }, (_) => ({
            contents: "",
            loader: "text",
          }))
          build.onLoad({ filter: /\.inline\.(ts|js)$/ }, (_) => ({
            contents: "",
            loader: "text",
          }))
        },
      },
    ],
  })
}

/**
 * Threads without `--concurrency`: each holds its own copy of the plugins and a heap of several
 * hundred MB, and past 8 (on 16 logical cores) a build got no faster but used 1.7 GB more memory.
 */
export const DEFAULT_MAX_THREADS = 8

/**
 * Threads that render the pages of a full build (0: the main thread renders them). One per 150
 * pages, up to `--concurrency` (default: the CPU cores, at most 8): a worker first decodes the site and warms
 * the components up, which a small site doesn't win back.
 */
export function renderThreads(
  ctx: BuildCtx,
  pages: number,
  cpus: number = os.availableParallelism(),
): number {
  const threads = Math.min(
    ctx.argv.concurrency ?? Math.min(cpus, DEFAULT_MAX_THREADS),
    cpus,
    Math.floor(pages / 150),
  )
  return threads > 1 ? threads : 0
}

let pool: Pool | undefined
let poolSize = 0

/**
 * The build's worker threads, started on first use and shared by parsing and rendering: each
 * thread loads the config and every plugin and warms them up, which is paid once per build.
 * A later call that needs more threads replaces the pool.
 */
export async function buildPool(threads: number): Promise<Pool> {
  if (pool && poolSize >= threads) return pool
  await pool?.terminate()
  await transpileWorkerScript()
  pool = workerpool.pool("./quartz/bootstrap-worker.mjs", {
    minWorkers: "max",
    maxWorkers: threads,
    workerType: "thread",
    // a larger young generation: rendering allocates heavily, and V8's default made the worker
    // spend much of its time in scavenges
    workerThreadOpts: { resourceLimits: { maxYoungGenerationSizeMb: 64 } },
  })
  poolSize = threads
  return pool
}

/** Stop the build's worker threads (after emitting, or when a rebuild is done). */
export async function closeBuildPool(): Promise<void> {
  const p = pool
  pool = undefined
  poolSize = 0
  await p?.terminate()
}
