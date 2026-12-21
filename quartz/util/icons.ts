import { Fragment, h, options, type VNode } from "preact"
import { render } from "preact-render-to-string"
import type { QuartzComponent } from "../components/types"
import type { BuildCtx } from "./ctx"
import { recordDiagnostic } from "./diagnostics"
import { FullSlug, joinSegments, pathToRoot } from "./path"

/**
 * Icons served from one shared file. A component declares the drawings of its icons
 * (`Component.icons = { "<plugin>-<icon>": <path … /> }`) and renders each icon inline as
 * `<svg data-icon="<name>" …><title>…</title>{drawing}</svg>`. ComponentResources writes every
 * declared drawing as a `<symbol>` into `static/icons-<hash>.svg`; while a page renders, the
 * drawing of each `<svg data-icon>` is replaced with a `<use>` of its symbol. The `<svg>` keeps its
 * attributes (class, viewBox, fill, aria-label) and its `<title>`, so CSS that styles the `<svg>`
 * — inherited properties like `color`, `fill` and `stroke` reach the drawing — keeps working.
 *
 * The symbols have no viewBox: the drawing stays in the coordinates of the `<svg>` that uses it,
 * whose viewBox may not start at 0 0 (a symbol with its own viewBox would sit at the origin).
 * `overflow="visible"` keeps the symbol's viewport from clipping the drawing.
 */
export interface IconSprite {
  /** The sprite's path from the site root, e.g. `static/icons-1a2b3c4d.svg`. */
  file: string
  /** The names of the icons in the sprite. */
  names: string[]
}

const NAME = /^[A-Za-z][\w-]*$/

/** The markup of a declared drawing: a string as is, or JSX rendered inside an `<svg>`. */
function drawingMarkup(drawing: unknown): string | undefined {
  if (typeof drawing === "string") return drawing.trim() || undefined
  if (drawing === null || drawing === undefined || typeof drawing !== "object") return undefined
  // rendered inside an <svg>, so attributes are written as in SVG
  const markup = render(h("svg", null, h(Fragment, null, drawing as VNode)))
  const inner = markup.replace(/^<svg>/, "").replace(/<\/svg>$/, "")
  return inner.trim() || undefined
}

/**
 * Every component's icons, by name → drawing markup. A name declared again with another drawing
 * keeps the first one and records a warning; a name that isn't a valid id is skipped.
 */
export function collectIcons(components: Iterable<QuartzComponent>): Map<string, string> {
  const icons = new Map<string, string>()
  const owners = new Map<string, string>()
  for (const component of components) {
    const owner = component.displayName ?? component.name ?? "a component"
    for (const [name, drawing] of Object.entries(component.icons ?? {})) {
      if (!NAME.test(name)) {
        recordDiagnostic({
          severity: "warning",
          area: "icons",
          message: `${owner} declares an icon named "${name}"; icon names start with a letter and hold only letters, digits, "_" and "-". It stays inline.`,
        })
        continue
      }
      const markup = drawingMarkup(drawing)
      if (!markup) continue
      const known = icons.get(name)
      if (known === undefined) {
        icons.set(name, markup)
        owners.set(name, owner)
      } else if (known !== markup) {
        recordDiagnostic({
          severity: "warning",
          area: "icons",
          message: `The icon "${name}" is declared by ${owners.get(name)} and, with another drawing, by ${owner}; the first is used. Prefix icon names with the plugin's name.`,
        })
      }
    }
  }
  return icons
}

/** The sprite file: one `<symbol>` per icon, in name order (so the content hash is stable). */
export function iconSpriteSvg(icons: Map<string, string>): string {
  const symbols = [...icons.keys()]
    .sort()
    .map((name) => `<symbol id="${name}" overflow="visible">${icons.get(name)}</symbol>`)
  return `<svg xmlns="http://www.w3.org/2000/svg">${symbols.join("")}</svg>`
}

/**
 * The sprite's URL from a page: relative to the page, except on the 404 page, which hosts serve
 * at any path (as Head does for the other resources).
 */
export function iconSpriteHref(ctx: BuildCtx, slug: FullSlug): string | undefined {
  const sprite = ctx.iconSprite
  if (!sprite) return undefined
  const baseDir =
    slug === "404"
      ? (new URL(`https://${ctx.cfg.configuration.baseUrl ?? "example.com"}`).pathname as FullSlug)
      : pathToRoot(slug)
  return joinSegments(baseDir, sprite.file)
}

/** Marks Head's preload link of the sprite, which renderPage removes from a page without icons. */
export const ICON_SPRITE_PRELOAD_ATTR = "data-icon-sprite"
const preloadLink = new RegExp(`<link [^>]*${ICON_SPRITE_PRELOAD_ATTR}[^>]*>`)

/**
 * A page rendered with the sprite: Head's preload link of the sprite is kept only when an icon on
 * the page uses it (Chrome warns about a preload a page doesn't use, e.g. on a 404 page without
 * the components that draw icons).
 */
export function renderWithIconSprite(
  sprite: IconSprite | undefined,
  href: string | undefined,
  render: () => string,
): string {
  const { value: html, used } = withIconSprite(sprite, href, render)
  return used ? html : html.replace(preloadLink, "")
}

// The page being rendered: its sprite URL and the names the sprite holds. Rendering is
// synchronous, so this is set only for the duration of one render.
let active: { href: string; names: Set<string>; used: boolean } | undefined
const namesCache = new WeakMap<IconSprite, Set<string>>()

const previousVnodeHook = options.vnode
options.vnode = (vnode: VNode) => {
  if (active && vnode.type === "svg") {
    const props = vnode.props as Record<string, unknown> & { children?: unknown }
    const name = props["data-icon"]
    if (typeof name === "string" && active.names.has(name)) {
      const children = Array.isArray(props.children)
        ? props.children.flat(Infinity)
        : [props.children]
      const titles = children.filter(
        (child): child is VNode =>
          typeof child === "object" && child !== null && (child as VNode).type === "title",
      )
      props.children = [...titles, h("use", { href: `${active.href}#${name}` })]
      active.used = true
    }
  }
  previousVnodeHook?.(vnode)
}

/**
 * Runs `fn` (a synchronous render) with the drawings of the sprite's icons replaced by `<use>`
 * of the sprite at `href`, and says whether any icon was. Without a sprite, `fn` runs as is and
 * the icons stay inline.
 */
export function withIconSprite<T>(
  sprite: IconSprite | undefined,
  href: string | undefined,
  fn: () => T,
): { value: T; used: boolean } {
  if (!sprite || !href) return { value: fn(), used: false }
  let names = namesCache.get(sprite)
  if (!names) {
    names = new Set(sprite.names)
    namesCache.set(sprite, names)
  }
  const outer = active
  const current = { href, names, used: false }
  active = current
  try {
    const value = fn()
    return { value, used: current.used }
  } finally {
    active = outer
  }
}
