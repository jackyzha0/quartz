import { computePosition, flip, inline, shift } from "@floating-ui/dom"
import { normalizeRelativeURLs } from "../../util/path"
import { fetchCanonical } from "./util"
import { popoverChain, popoverPlacement, scrollTopFor } from "./popover-layout"

const p = new DOMParser()
let activeAnchor: HTMLAnchorElement | null = null

async function mouseEnterHandler(
  this: HTMLAnchorElement,
  { clientX, clientY }: { clientX: number; clientY: number },
) {
  const link = (activeAnchor = this)
  if (link.dataset.noPopover === "true") {
    return
  }

  async function setPosition(popoverElement: HTMLElement) {
    const { x, y } = await computePosition(link, popoverElement, {
      strategy: "fixed",
      middleware: [inline({ x: clientX, y: clientY }), shift(), flip()],
    })
    Object.assign(popoverElement.style, popoverPlacement(x, y))
  }

  function showPopover(popoverElement: HTMLElement) {
    // a link inside a preview opens a nested preview, and the one it is in stays open
    const parent = link.closest<HTMLElement>("body > .popover")
    if (parent && parent !== popoverElement) {
      popoverElement.dataset.parentPopover = parent.id
      // drawn above its parent: a reused preview may come earlier in <body>
      if (parent.compareDocumentPosition(popoverElement) & Node.DOCUMENT_POSITION_PRECEDING) {
        document.body.appendChild(popoverElement)
      }
    } else if (!parent) {
      delete popoverElement.dataset.parentPopover
    }
    keepOpen(popoverElement)
    setPosition(popoverElement as HTMLElement)

    if (hash !== "") {
      const inner = popoverElement.querySelector(".popover-inner") as HTMLElement | null
      if (inner) {
        // ids are not CSS identifiers: block ids start with `^`, headings may start with a digit
        const targetAnchor = `#${CSS.escape(`popover-internal-${hash.slice(1)}`)}`
        const heading = inner.querySelector(targetAnchor) as HTMLElement | null
        if (heading) {
          // leave ~12px of buffer when scrolling to a heading
          inner.scroll({ top: scrollTopFor(inner, heading), behavior: "instant" })
        }
      }
    }
  }

  const targetUrl = new URL(link.href)
  const hash = decodeURIComponent(targetUrl.hash)
  targetUrl.hash = ""
  targetUrl.search = ""
  const popoverId = `popover-${link.pathname}`
  const prevPopoverElement = document.getElementById(popoverId)

  // dont refetch if there's already a popover
  if (!!document.getElementById(popoverId)) {
    showPopover(prevPopoverElement as HTMLElement)
    return
  }

  // A page fetched ahead (prefetch.inline.ts) is used as is, instead of fetching it again.
  const prefetched = await window.quartzPrefetch?.load(targetUrl)
  const response = prefetched
    ? undefined
    : await fetchCanonical(targetUrl).catch((err) => {
        console.error(err)
      })

  if (!prefetched && !response) return
  const rawContentType = prefetched?.contentType ?? response?.headers.get("Content-Type")
  if (!rawContentType) return
  const [contentType] = rawContentType.split(";")
  const [contentTypeCategory, typeInfo] = contentType.split("/")

  const popoverElement = document.createElement("div")
  popoverElement.id = popoverId
  // `hover-popover` / `markdown-embed` mirror Obsidian's popover markup so Obsidian themes apply.
  popoverElement.classList.add("popover", "hover-popover")
  const popoverInner = document.createElement("div")
  popoverInner.classList.add("popover-inner", "markdown-embed")
  popoverInner.dataset.contentType = contentType ?? undefined
  popoverElement.appendChild(popoverInner)

  switch (contentTypeCategory) {
    case "image":
      const img = document.createElement("img")
      img.src = targetUrl.toString()
      img.alt = targetUrl.pathname

      popoverInner.appendChild(img)
      break
    case "application":
      switch (typeInfo) {
        case "pdf":
          const pdf = document.createElement("iframe")
          pdf.src = targetUrl.toString()
          popoverInner.appendChild(pdf)
          break
        default:
          break
      }
      break
    default:
      const contents = prefetched ? (prefetched.text ?? "") : await response!.text()
      const html = p.parseFromString(contents, "text/html")
      normalizeRelativeURLs(html, targetUrl)
      // prepend all IDs inside popovers to prevent duplicates
      html.querySelectorAll("[id]").forEach((el) => {
        const targetID = `popover-internal-${el.id}`
        el.id = targetID
      })
      const elts = [...html.getElementsByClassName("popover-hint")]
      if (elts.length === 0) return

      elts.forEach((elt) => popoverInner.appendChild(elt))
  }

  if (!!document.getElementById(popoverId)) {
    return
  }

  document.body.appendChild(popoverElement)
  setupPreview(popoverElement)
  document.dispatchEvent(new CustomEvent("popover", { detail: { element: popoverElement } }))
  if (activeAnchor !== this) {
    return
  }

  showPopover(popoverElement)
}

/**
 * Shows `popover` and the previews it was opened from, and hides every other preview (one the
 * pointer is still over stays visible through `.popover:hover`). `null` hides them all.
 */
function keepOpen(popover: HTMLElement | null) {
  const chain = popoverChain(popover, (id) => document.getElementById(id))
  document.querySelectorAll<HTMLElement>(".popover").forEach((element) => {
    element.classList.toggle("active-popover", chain.includes(element))
  })
}

/** The preview the pointer moved into, if any: it and its parents stay open. */
function previewAt(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>("body > .popover") : null
}

function linkLeave(event: MouseEvent) {
  activeAnchor = null
  keepOpen(previewAt(event.relatedTarget))
}

/**
 * Hovering a link inside a preview opens that page's preview (nested popovers, as in Obsidian
 * Publish). A preview stays in the page and is shown again from its links, so its listeners are not
 * cleaned up on navigation; they go with the element.
 */
function setupPreview(popover: HTMLElement) {
  popover.addEventListener("mouseleave", (event) => keepOpen(previewAt(event.relatedTarget)))
  for (const link of popover.querySelectorAll<HTMLAnchorElement>("a.internal")) {
    link.addEventListener("mouseenter", mouseEnterHandler)
    link.addEventListener("mouseleave", linkLeave)
  }
}

function setupPopovers() {
  const links = [...document.querySelectorAll("a.internal")] as HTMLAnchorElement[]
  for (const link of links) {
    if (link.closest("body > .popover")) continue // set up with its preview
    link.addEventListener("mouseenter", mouseEnterHandler)
    link.addEventListener("mouseleave", linkLeave)
    window.addCleanup(() => {
      link.removeEventListener("mouseenter", mouseEnterHandler)
      link.removeEventListener("mouseleave", linkLeave)
    })
  }
}

document.addEventListener("nav", setupPopovers)
document.addEventListener("render", setupPopovers)
window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return
  activeAnchor = null
  document.querySelectorAll(".popover").forEach((popover) => popover.remove())
})
