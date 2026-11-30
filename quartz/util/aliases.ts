import { FilePath, FullSlug, slugifyFilePath } from "./path"
import { Permalinks, slugForFile } from "./permalinks"

/**
 * Frontmatter `aliases`: alias slug → the slug of the page that has the alias.
 *
 * An alias is an extra address of a note: the alias-redirects plugin writes a redirect page
 * there. Links resolve against real pages first (as in Obsidian, where aliases are not link
 * targets), and a link that only an alias matches goes straight to the page, so an `#anchor`
 * survives (a redirect page drops it). Like permalinks, aliases are collected up front, so every
 * worker thread knows all of them, not only those of the files it parsed.
 */
export type Aliases = Record<string, FullSlug>

export interface CollectAliasesOptions {
  /** All content files, relative to the content directory. */
  files: string[]
  /** Alias slugs of a Markdown file (from its frontmatter); empty when it has none. */
  aliasesOf: (file: string) => readonly FullSlug[]
  permalinks?: Permalinks
}

/**
 * Aliases of `files`. An alias that is a page's address (a file path or a permalink) is left
 * out: the page wins, as the redirect pages never replace a page either. Of two notes with the
 * same alias, the first keeps it.
 */
export function collectAliases({ files, aliasesOf, permalinks }: CollectAliasesOptions): Aliases {
  const pages = new Set<string>(files.map((f) => slugifyFilePath(f as FilePath)))
  for (const slug of Object.values(permalinks ?? {})) pages.add(slug)
  const aliases: Aliases = {}
  for (const file of files) {
    if (!file.endsWith(".md")) continue
    const page = slugForFile(file, permalinks)
    for (const alias of aliasesOf(file)) {
      if (alias === page || pages.has(alias) || Object.hasOwn(aliases, alias)) continue
      aliases[alias] = page
    }
  }
  return aliases
}
