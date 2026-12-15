import sourceMapSupport from "source-map-support"
sourceMapSupport.install(options)
import cfg from "../quartz"
import { BuildCtx, WorkerSerializableBuildCtx } from "./util/ctx"
import { FilePath } from "./util/path"
import {
  createFileParser,
  createHtmlProcessor,
  createMarkdownParser,
  createMdProcessor,
} from "./processors/parse"
import { options } from "./util/sourcemap"
import {
  renderPages as renderPagesWithCfg,
  renderVirtualBodies as renderVirtualBodiesWithCfg,
} from "./plugins/pageTypes/parallelRender"
import { MarkdownContent, ProcessedContent } from "./plugins/vfile"

// only called from worker thread
export async function parseMarkdown(
  partialCtx: WorkerSerializableBuildCtx,
  fps: FilePath[],
): Promise<MarkdownContent[]> {
  const ctx: BuildCtx = {
    ...partialCtx,
    cfg,
  }
  return await createFileParser(ctx, fps)(createMdProcessor(ctx))
}

// only called from worker thread
export function processHtml(
  partialCtx: WorkerSerializableBuildCtx,
  mds: MarkdownContent[],
): Promise<ProcessedContent[]> {
  const ctx: BuildCtx = {
    ...partialCtx,
    cfg,
  }
  return createMarkdownParser(ctx, mds)(createHtmlProcessor(ctx))
}

// only called from worker thread
export function renderPages(
  shared: SharedArrayBuffer,
  key: string,
  jobs: Parameters<typeof renderPagesWithCfg>[3],
): Promise<FilePath[]> {
  return renderPagesWithCfg(cfg, shared, key, jobs)
}

// only called from worker thread
export function renderVirtualBodies(shared: SharedArrayBuffer, key: string, indices: number[]) {
  return renderVirtualBodiesWithCfg(cfg, shared, key, indices)
}
