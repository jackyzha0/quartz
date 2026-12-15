import type { Pool } from "workerpool"
import type { BuildResult } from "esbuild"

export const DEFAULT_MAX_THREADS: number
export function parseThreadCount(
  fileCount: number,
  requested: number | undefined,
  cpus: number,
): number
export function renderThreadCount(
  pages: number,
  requested: number | undefined,
  cpus: number,
): number
export function buildThreadCount(
  fileCount: number,
  requested: number | undefined,
  cpus: number,
): number
export function transpileWorkerScript(quartzDir?: string): Promise<BuildResult>
export function startWorkerPool(threads: number): Pool
export function countMarkdownFiles(dir: string): Promise<number>
export function prestartWorkerPool(
  directory: string,
  requested: number | undefined,
  cpus: number,
): Promise<void>
export function takePrestartedPool(): { pool: Pool; threads: number } | undefined
