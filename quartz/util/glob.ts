import path from "path"
import { FilePath } from "./path"
import { globby } from "globby"

export function toPosixPath(fp: string): string {
  return fp.split(path.sep).join("/")
}

export async function glob(
  pattern: string,
  cwd: string,
  ignorePatterns: string[],
): Promise<FilePath[]> {
  const fps = (
    await globby(pattern, {
      cwd,
      ignore: ignorePatterns,
      gitignore: true,
    })
  ).map(toPosixPath)
  // globby reads folders concurrently, so the order changed from one build to the next: pages,
  // and everything that keeps their order (backlinks, a base view with a limit and no sort,
  // virtual pages), came out differently on each build of the same content
  return sortPaths(fps) as FilePath[]
}

/** Paths in a fixed order (by UTF-16 code unit, the same everywhere: no locale). */
export function sortPaths(paths: string[]): string[] {
  return paths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}
