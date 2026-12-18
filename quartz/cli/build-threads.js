// The build's worker threads: how many a build uses, the worker script, and starting the threads
// early. Shared by the CLI (handlers.js starts the threads while the build is still loading) and the
// bundled build (util/workerPool.ts, processors/parse.ts).
import { promises as fs } from "fs"
import path from "path"
import esbuild from "esbuild"
import workerpool from "workerpool"

/**
 * Threads without `--concurrency`: each holds its own copy of the plugins and a heap of several
 * hundred MB, and past 8 (on 16 logical cores) a build got no faster but used 1.7 GB more memory.
 */
export const DEFAULT_MAX_THREADS = 8

/** Parsing: a thread per this many files without `--concurrency`. */
const FILES_PER_PARSE_THREAD = 10
/** Parsing: fewer threads than this parse in the main thread (a worker's start doesn't pay off). */
const MIN_DEFAULT_PARSE_THREADS = 3
/** Rendering: a thread per this many pages. */
const PAGES_PER_RENDER_THREAD = 150

const clamp = (num, min, max) => Math.min(Math.max(Math.round(num), min), max)

/**
 * How many threads parse the content (1: the main thread).
 *
 * Without `--concurrency`, a thread per 10 files, up to 8 (as for rendering). Starting a worker
 * costs about as much as parsing a few files, so a site gets no workers until it would get 3: with
 * 16 files 2 threads parsed slower than one, with 32 files 3 threads cut parsing by a fifth, and
 * the 122-file docs parsed in 1.9-2.1s on 6-8 threads (4.0s on one). Never more threads than
 * files or CPU cores.
 * @param {number} fileCount
 * @param {number | undefined} requested `--concurrency`
 * @param {number} cpus
 * @returns {number}
 */
export function parseThreadCount(fileCount, requested, cpus) {
  let wanted = requested ?? clamp(fileCount / FILES_PER_PARSE_THREAD, 1, DEFAULT_MAX_THREADS)
  if (requested === undefined && wanted < MIN_DEFAULT_PARSE_THREADS) wanted = 1
  return Math.max(1, Math.min(wanted, cpus, fileCount))
}

/**
 * Threads that render the pages of a full build (0: the main thread renders them). One per 150
 * pages, up to `--concurrency` (default: the CPU cores, at most 8): a worker first decodes the
 * site and warms the components up, which a small site doesn't win back.
 * @param {number} pages
 * @param {number | undefined} requested `--concurrency`
 * @param {number} cpus
 * @returns {number}
 */
export function renderThreadCount(pages, requested, cpus) {
  const threads = Math.min(
    requested ?? Math.min(cpus, DEFAULT_MAX_THREADS),
    cpus,
    Math.floor(pages / PAGES_PER_RENDER_THREAD),
  )
  return threads > 1 ? threads : 0
}

/**
 * The worker threads a full build of this many Markdown files starts (0: none): parsing and
 * rendering share them.
 * @param {number} fileCount
 * @param {number | undefined} requested `--concurrency`
 * @param {number} cpus
 * @returns {number}
 */
export function buildThreadCount(fileCount, requested, cpus) {
  const parse = parseThreadCount(fileCount, requested, cpus)
  const threads = Math.max(parse > 1 ? parse : 0, renderThreadCount(fileCount, requested, cpus))
  return threads > 1 ? threads : 0
}

/**
 * Bundle quartz/worker.ts for the worker threads (bootstrap-worker.mjs imports it).
 * @param {string} quartzDir the `quartz` folder
 */
export async function transpileWorkerScript(quartzDir = "quartz") {
  return esbuild.build({
    entryPoints: [path.join(quartzDir, "worker.ts")],
    outfile: path.join(quartzDir, ".quartz-cache", "transpiled-worker.mjs"),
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
 * Start a pool of worker threads (the worker script must be transpiled).
 * @param {number} threads
 * @returns {import("workerpool").Pool}
 */
export function startWorkerPool(threads) {
  return workerpool.pool("./quartz/bootstrap-worker.mjs", {
    minWorkers: "max",
    maxWorkers: threads,
    workerType: "thread",
    // a larger young generation: rendering allocates heavily, and V8's default made the worker
    // spend much of its time in scavenges
    workerThreadOpts: { resourceLimits: { maxYoungGenerationSizeMb: 64 } },
  })
}

// The CLI and the bundled build each have their own copy of this module: the started pool is
// handed over through a global.
const PRESTARTED = Symbol.for("quartz.prestartedWorkerPool")

/**
 * How many Markdown files are in the content folder: a quick count before the build has loaded
 * its config (so it doesn't know the ignore patterns), skipping dot-folders and node_modules.
 * @param {string} dir
 * @returns {Promise<number>}
 */
export async function countMarkdownFiles(dir) {
  let count = 0
  const walk = async (d) => {
    let entries
    try {
      entries = await fs.readdir(d, { withFileTypes: true })
    } catch {
      return
    }
    await Promise.all(
      entries.map(async (e) => {
        if (e.name.startsWith(".") || e.name === "node_modules") return
        if (e.isDirectory()) await walk(path.join(d, e.name))
        else if (e.name.endsWith(".md")) count++
      }),
    )
  }
  await walk(dir)
  return count
}

/**
 * Start the worker threads of a full build early, while the main thread still loads the build:
 * each worker needs about 0.6 s to load the config and the plugins, which otherwise only began
 * once the main thread had loaded them too and found the files (docs: 4.3 s -> 3.8 s). The build
 * claims them with {@link takePrestartedPool}.
 * @param {string} directory the content folder
 * @param {number | undefined} requested `--concurrency`
 * @param {number} cpus
 * @returns {Promise<void>}
 */
export async function prestartWorkerPool(directory, requested, cpus) {
  const threads = buildThreadCount(await countMarkdownFiles(directory), requested, cpus)
  if (threads === 0) return
  await transpileWorkerScript()
  globalThis[PRESTARTED] = { pool: startWorkerPool(threads), threads }
}

/**
 * The pool {@link prestartWorkerPool} started, if any (only once).
 * @returns {{ pool: import("workerpool").Pool, threads: number } | undefined}
 */
export function takePrestartedPool() {
  const started = globalThis[PRESTARTED]
  globalThis[PRESTARTED] = undefined
  return started
}
