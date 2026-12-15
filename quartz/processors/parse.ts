import esbuild from "esbuild"
import remarkParse from "remark-parse"
import remarkRehype from "remark-rehype"
import { Processor, unified } from "unified"
import { Root as MDRoot } from "mdast"
import { Root as HTMLRoot } from "hast"
import { MarkdownContent, ProcessedContent } from "../plugins/vfile"
import { PerfTimer } from "../util/perf"
import { read } from "to-vfile"
import { FilePath, QUARTZ } from "../util/path"
import { slugForFile } from "../util/permalinks"
import path from "path"
import os from "os"
import workerpool, { Promise as WorkerPromise } from "workerpool"
import { QuartzLogger } from "../util/log"
import { trace } from "../util/trace"
import { BuildCtx, workerCtx } from "../util/ctx"
import { styleText } from "util"
import {
  attributeError,
  attributePluggables,
  originOf,
  unreadableFileError,
} from "../util/pluginErrors"

export type QuartzMdProcessor = Processor<MDRoot, MDRoot, MDRoot>
export type QuartzHtmlProcessor = Processor<undefined, MDRoot, HTMLRoot>

export function createMdProcessor(ctx: BuildCtx): QuartzMdProcessor {
  const transformers = ctx.cfg.plugins.transformers

  return (
    unified()
      // base Markdown -> MD AST
      .use(remarkParse)
      // MD AST -> MD AST transforms
      .use(
        transformers.flatMap((plugin) =>
          attributePluggables(plugin.markdownPlugins?.(ctx) ?? [], originOf(plugin), "markdown"),
        ),
      ) as unknown as QuartzMdProcessor
    //  ^ sadly the typing of `use` is not smart enough to infer the correct type from our plugin list
  )
}

export function createHtmlProcessor(ctx: BuildCtx): QuartzHtmlProcessor {
  const transformers = ctx.cfg.plugins.transformers
  return (
    unified()
      // MD AST -> HTML AST
      .use(remarkRehype, { allowDangerousHtml: true })
      // HTML AST -> HTML AST transforms
      .use(
        transformers.flatMap((plugin) =>
          attributePluggables(plugin.htmlPlugins?.(ctx) ?? [], originOf(plugin), "html"),
        ),
      )
  )
}

function* chunks<T>(arr: T[], n: number) {
  for (let i = 0; i < arr.length; i += n) {
    yield arr.slice(i, i + n)
  }
}

async function transpileWorkerScript() {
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
 * Read a content file. A file that can't be read (no permission, removed during the build, …) is a
 * problem with the content, not a Quartz bug.
 * @internal Exported for testing.
 */
export async function readContentFile(fp: FilePath) {
  try {
    return await read(fp)
  } catch (err) {
    throw unreadableFileError(err, path.basename(fp)) ?? err
  }
}

export function createFileParser(ctx: BuildCtx, fps: FilePath[]) {
  const { argv, cfg } = ctx
  return async (processor: QuartzMdProcessor) => {
    const res: MarkdownContent[] = []
    for (const fp of fps) {
      try {
        const perf = new PerfTimer()
        const file = await readContentFile(fp)

        // strip leading and trailing whitespace
        file.value = file.value.toString().trim()

        // Text -> Text transforms
        for (const plugin of cfg.plugins.transformers.filter((p) => p.textTransform)) {
          try {
            file.value = plugin.textTransform!(ctx, file.value.toString())
          } catch (err) {
            throw attributeError(err, {
              origin: originOf(plugin),
              stage: "textTransform",
              file: fp,
            })
          }
        }

        // base data properties that plugins may use
        file.data.filePath = file.path as FilePath
        file.data.relativePath = path.posix.relative(argv.directory, file.path) as FilePath
        // a frontmatter permalink is the page's address (util/permalinks.ts)
        file.data.slug = slugForFile(file.data.relativePath, ctx.permalinks)

        const ast = processor.parse(file)
        const newAst = await processor.run(ast, file)
        res.push([newAst, file])

        if (argv.verbose) {
          console.log(`[markdown] ${fp} -> ${file.data.slug} (${perf.timeSince()})`)
        }
      } catch (err) {
        trace(`\nFailed to process markdown \`${fp}\``, err as Error)
      }
    }

    return res
  }
}

export function createMarkdownParser(ctx: BuildCtx, mdContent: MarkdownContent[]) {
  return async (processor: QuartzHtmlProcessor) => {
    const res: ProcessedContent[] = []
    for (const [ast, file] of mdContent) {
      try {
        const perf = new PerfTimer()

        const newAst = await processor.run(ast as MDRoot, file)
        res.push([newAst, file])

        if (ctx.argv.verbose) {
          console.log(`[html] ${file.data.slug} (${perf.timeSince()})`)
        }
      } catch (err) {
        trace(`\nFailed to process html \`${file.data.filePath}\``, err as Error)
      }
    }

    return res
  }
}

const clamp = (num: number, min: number, max: number) =>
  Math.min(Math.max(Math.round(num), min), max)

/**
 * How many worker threads parse the content, and how many files each task gets.
 *
 * Without `--concurrency`, a thread per 128 files (at most 4): a worker has to load the config and
 * every plugin and warm them up before it pays off. The files are then shared out over the threads
 * in several chunks each, so a worker that drew heavy pages doesn't hold up the others (fixed
 * 128-file chunks left all but one of the requested threads idle on a smaller site). There are
 * never more threads than files or CPU cores.
 * @internal Exported for testing.
 */
export function parsePlan(
  fileCount: number,
  requested: number | undefined,
  cpus: number = os.availableParallelism(),
): { threads: number; chunkSize: number } {
  const wanted = requested ?? clamp(fileCount / 128, 1, 4)
  const threads = Math.max(1, Math.min(wanted, cpus, fileCount))
  const chunkSize = Math.max(1, Math.ceil(fileCount / (threads * 4)))
  return { threads, chunkSize }
}

export async function parseMarkdown(ctx: BuildCtx, fps: FilePath[]): Promise<ProcessedContent[]> {
  const { argv } = ctx
  const perf = new PerfTimer()
  const log = new QuartzLogger(argv.verbose)

  const { threads: concurrency, chunkSize } = parsePlan(fps.length, ctx.argv.concurrency)

  let res: ProcessedContent[] = []
  log.start(`Parsing input files using ${concurrency} threads`)
  if (concurrency === 1) {
    try {
      const mdRes = await createFileParser(ctx, fps)(createMdProcessor(ctx))
      res = await createMarkdownParser(ctx, mdRes)(createHtmlProcessor(ctx))
    } catch (error) {
      log.end()
      throw error
    }
  } else {
    await transpileWorkerScript()
    const pool = workerpool.pool("./quartz/bootstrap-worker.mjs", {
      minWorkers: "max",
      maxWorkers: concurrency,
      workerType: "thread",
    })
    const serializableCtx = workerCtx(ctx)

    try {
      const textToMarkdownPromises: WorkerPromise<MarkdownContent[]>[] = []
      let processedFiles = 0
      for (const chunk of chunks(fps, chunkSize)) {
        textToMarkdownPromises.push(pool.exec("parseMarkdown", [serializableCtx, chunk]))
      }

      const mdResults: Array<MarkdownContent[]> = await Promise.all(
        textToMarkdownPromises.map(async (promise) => {
          const result = await promise
          processedFiles += result.length
          log.updateText(`text->markdown ${styleText("gray", `${processedFiles}/${fps.length}`)}`)
          return result
        }),
      )

      const markdownToHtmlPromises: WorkerPromise<ProcessedContent[]>[] = []
      processedFiles = 0
      for (const mdChunk of mdResults) {
        markdownToHtmlPromises.push(pool.exec("processHtml", [serializableCtx, mdChunk]))
      }
      const results: ProcessedContent[][] = await Promise.all(
        markdownToHtmlPromises.map(async (promise) => {
          const result = await promise
          processedFiles += result.length
          log.updateText(`markdown->html ${styleText("gray", `${processedFiles}/${fps.length}`)}`)
          return result
        }),
      )

      res = results.flat()
    } finally {
      await pool.terminate()
    }
  }

  log.end(`Parsed ${res.length} Markdown files in ${perf.timeSince()}`)
  return res
}
