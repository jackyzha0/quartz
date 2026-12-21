/**
 * Where a popover goes, and how far its content scrolls to show a heading. Kept out of
 * popover.inline.ts so tests can import them.
 */

/**
 * The popover's inline style for a position from floating-ui's `fixed` strategy. The
 * position is set here, not left to stylesheets: Obsidian's app.css, which quartz-themes-core
 * bundles for Obsidian themes, makes `.popover` `position: absolute`, and the viewport
 * coordinates then landed the popover a page's scroll above its link.
 */
export function popoverPlacement(x: number, y: number) {
  return {
    position: "fixed",
    top: "0",
    left: "0",
    transform: `translate(${x.toFixed()}px, ${y.toFixed()}px)`,
  }
}

interface Box {
  getBoundingClientRect(): { top: number }
}

/**
 * The scrollTop that shows `target` `buffer` px below the top of `inner`, measured on screen:
 * `offsetTop` is relative to the nearest positioned ancestor, which a theme can put inside the
 * popover (Obsidian themes position `.markdown-preview-view`).
 */
export function scrollTopFor(inner: Box & { scrollTop: number }, target: Box, buffer = 12) {
  return (
    target.getBoundingClientRect().top -
    inner.getBoundingClientRect().top +
    inner.scrollTop -
    buffer
  )
}

interface ChainLink {
  id: string
  dataset: { parentPopover?: string }
}

/**
 * A popover and the popovers it was opened from (a preview opened by a link inside another
 * preview), innermost first. They stay open together: the pointer moves from a link in one into
 * the next, and leaving them all closes them all. `byId` finds a popover; a chain that loops back
 * (alpha → beta → alpha reuses alpha's preview) stops at the first repeat.
 */
export function popoverChain<T extends ChainLink>(
  popover: T | null,
  byId: (id: string) => T | null,
): T[] {
  const chain: T[] = []
  const seen = new Set<string>()
  for (let current = popover; current && !seen.has(current.id);) {
    seen.add(current.id)
    chain.push(current)
    const parent = current.dataset.parentPopover
    current = parent ? byId(parent) : null
  }
  return chain
}
