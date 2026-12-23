import { JSX } from "preact"
import { QuartzComponent, QuartzComponentProps } from "../types"
import type { SidebarMode } from "../../cfg"

/**
 * Props passed to a PageFrame's render function.
 * Contains the resolved layout components and the shared component data.
 */
export interface PageFrameProps {
  /** Component data shared across all components on the page */
  componentData: QuartzComponentProps
  /** The Head component (rendered in <head>) — NOT used by frames, included for completeness */
  head: QuartzComponent
  /** Header slot components (rendered inside <header>) */
  header: QuartzComponent[]
  /** Components rendered before the page body */
  beforeBody: QuartzComponent[]
  /** The page body component (Content) */
  pageBody: QuartzComponent
  /** Components rendered after the page body */
  afterBody: QuartzComponent[]
  /**
   * Sidebar modes from `layout.sidebars` (default "fit"). Frames with sidebars put them on the
   * sidebar element as `data-sidebar-mode`; the core stylesheet does the rest.
   */
  sidebars?: { left: SidebarMode; right: SidebarMode }
  /** Left sidebar components */
  left: QuartzComponent[]
  /** Right sidebar components */
  right: QuartzComponent[]
  /** Footer components */
  footer: QuartzComponent[]
}

/**
 * A PageFrame defines the inner HTML structure of a page inside the
 * `<div id="quartz-root">` shell. Different frames can produce completely
 * different layouts (e.g. with/without sidebars, horizontal scroll, etc.)
 * while the outer shell (html, head, body, quartz-root) remains stable
 * for SPA navigation.
 */
export interface PageFrame {
  /** Unique name for this frame (e.g. "default", "full-width", "minimal") */
  name: string
  /** Render the inner page structure. Returns a JSX tree to be placed inside Body > #quartz-body. */
  render: (props: PageFrameProps) => JSX.Element
  /** Optional CSS string to include when this frame is active */
  css?: string
  /**
   * The layout slots this frame renders (the page body always is). The layout report
   * (`quartz build --verbose`) lists the others as not rendered on the page types using the
   * frame, with the components placed there. It doesn't change how the frame renders.
   */
  slots?: readonly PageFrameSlot[]
  /**
   * Whether pages using this frame load Quartz's stylesheets: `index.css` (theme variables, base and
   * popover styles, the site's `custom.scss`) and every component's CSS. Defaults to `true`; set it to
   * `false` when the frame brings its own theme. Plugin CSS loads either way.
   */
  quartzStyles?: boolean
}

/** The layout slots a page frame can render. */
export type PageFrameSlot = "header" | "beforeBody" | "left" | "right" | "afterBody" | "footer"
