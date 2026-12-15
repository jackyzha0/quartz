import type { Pool } from "workerpool"
import os from "os"
import { BuildCtx } from "./ctx"
import {
  renderThreadCount,
  startWorkerPool,
  takePrestartedPool,
  transpileWorkerScript,
} from "../cli/build-threads.js"

/**
 * Threads that render the pages of a full build (0: the main thread renders them). One per 150
 * pages, up to `--concurrency` (default: the CPU cores, at most 8): a worker first decodes the site
 * and warms the components up, which a small site doesn't win back.
 */
export function renderThreads(
  ctx: BuildCtx,
  pages: number,
  cpus: number = os.availableParallelism(),
): number {
  return renderThreadCount(pages, ctx.argv.concurrency, cpus)
}

let pool: Pool | undefined
let poolSize = 0

/**
 * The build's worker threads, shared by parsing and rendering: each thread loads the config and
 * every plugin and warms them up, which is paid once per build. The CLI starts them while the
 * build loads (cli/build-threads.js); otherwise they start on first use. A later call that needs
 * more threads replaces the pool.
 */
export async function buildPool(threads: number): Promise<Pool> {
  const prestarted = takePrestartedPool()
  if (prestarted) {
    if (!pool && prestarted.threads >= threads) {
      pool = prestarted.pool
      poolSize = prestarted.threads
    } else {
      await prestarted.pool.terminate()
    }
  }
  if (pool && poolSize >= threads) return pool
  await pool?.terminate()
  await transpileWorkerScript()
  const started = startWorkerPool(threads)
  pool = started
  poolSize = threads
  return started
}

/** Stop the build's worker threads (after emitting, or when a rebuild is done). */
export async function closeBuildPool(): Promise<void> {
  const p = pool
  pool = undefined
  poolSize = 0
  // threads the CLI started for a build that didn't need them after all (ignored files)
  await takePrestartedPool()?.pool.terminate()
  await p?.terminate()
}
