// Imported first by bootstrap-cli.mjs: libuv sizes its thread pool from UV_THREADPOOL_SIZE when the
// pool is first used, so it must be set before anything reads a file asynchronously.
import { availableParallelism } from "os"

/**
 * The libuv thread pool size for a build: the user's UV_THREADPOOL_SIZE, else one thread per CPU
 * core (at least libuv's default of 4). The pool runs file reads and writes, and sharp's image
 * work (social images): with the default 4 threads, a site's images were made 4 at a time.
 * @param {string | undefined} configured
 * @param {number} cpus
 * @returns {string | undefined} the value to set, or undefined to leave it as it is
 */
export function threadpoolSize(configured, cpus) {
  if (configured !== undefined && configured !== "") return undefined
  return String(Math.max(4, cpus))
}

const size = threadpoolSize(process.env.UV_THREADPOOL_SIZE, availableParallelism())
if (size !== undefined) process.env.UV_THREADPOOL_SIZE = size
