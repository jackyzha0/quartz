import type { RouteCtx } from "./types"

export type LinkedPage = {
  slug: string
  title: string
  summary: string
  relation: "links-to" | "linked-from"
}

export const MAX_LINKED = 20

/** `folder/index`, `folder/` and `folder#section` all name the same page */
const norm = (s: string) =>
  s
    .replace(/#.*$/, "")
    .replace(/\/index$/, "")
    .replace(/\/$/, "")
    .replace(/^index$/, "")

const summarize = (description?: string, content?: string) =>
  (description || content || "").replace(/\s+/g, " ").trim().slice(0, 200)

/**
 * Pages this page links to, then pages that link to it (title + a short summary each), for
 * `scope: page+linked`. Only published pages are in the content index, so drafts and filtered
 * pages never appear here.
 */
export function linkedPages(ctx: RouteCtx, slug: string, limit = MAX_LINKED): LinkedPage[] {
  const index = ctx.contentIndex
  const self = index?.get(slug)
  if (!index || !self) return []

  const byNorm = new Map<string, string>()
  for (const key of index.keys()) byNorm.set(norm(key), key)
  const selfNorm = norm(slug)

  const out = new Map<string, LinkedPage>()
  const add = (key: string | undefined, relation: LinkedPage["relation"]) => {
    if (!key || key === slug || out.has(key) || out.size >= limit) return
    const e = index.get(key)
    if (e)
      out.set(key, {
        slug: key,
        title: e.title,
        summary: summarize(e.description, e.content),
        relation,
      })
  }

  for (const l of self.links ?? []) add(byNorm.get(norm(l)), "links-to")
  for (const [key, e] of index) {
    if (key !== slug && (e.links ?? []).some((l) => norm(l) === selfNorm)) add(key, "linked-from")
  }
  return [...out.values()]
}
