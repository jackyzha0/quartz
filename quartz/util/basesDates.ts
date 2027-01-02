import type { Element, Root, RootContent } from "hast"
import { fromHtml } from "hast-util-from-html"

const QUOTED_ISO_TIMESTAMP_RE =
  /^"((\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-](\d{2}):(\d{2})))"$/

const DATA_VALUE_ATTR_RE = /(\sdata-value=)(?:"[^"]*"|'[^']*')/i

const BASES_VALUE_CLASSES: Record<string, true> = {
  "bases-card-value": true,
  "bases-board-card-value": true,
  "bases-rendered-value": true,
}

export interface ParsedBasesTimestamp {
  rawIso: string
  sortValue: string
  displayDate: string
}

/**
 * Parse a JSON-quoted ISO-8601 timestamp string (as emitted by
 * `JSON.stringify(date)` in `@quartz-community/bases-page`) with strict
 * calendar and time validation so JS `Date` rollover values are rejected.
 */
export function parseQuotedIsoTimestamp(value: string): ParsedBasesTimestamp | undefined {
  const match = QUOTED_ISO_TIMESTAMP_RE.exec(value)
  if (!match) return undefined

  const [, rawIso, yearStr, monthStr, dayStr, hourStr, minuteStr, secondStr, tz, offH, offM] = match
  if (!rawIso || !yearStr || !monthStr || !dayStr || !hourStr || !minuteStr || !secondStr || !tz) {
    return undefined
  }

  const year = Number(yearStr)
  const month = Number(monthStr)
  const day = Number(dayStr)
  const hour = Number(hourStr)
  const minute = Number(minuteStr)
  const second = Number(secondStr)

  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined
  if (hour > 23 || minute > 59 || second > 59) return undefined

  if (tz !== "Z") {
    const offsetHour = Number(offH)
    const offsetMinute = Number(offM)
    if (offsetHour > 23 || offsetMinute > 59) return undefined
  }

  const calendar = new Date(0)
  calendar.setUTCFullYear(year, month - 1, day)
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() !== month - 1 ||
    calendar.getUTCDate() !== day
  ) {
    return undefined
  }

  const parsedMs = Date.parse(rawIso)
  if (Number.isNaN(parsedMs)) return undefined

  return {
    rawIso,
    sortValue: new Date(parsedMs).toISOString(),
    displayDate: `${yearStr}-${monthStr}-${dayStr}`,
  }
}

function getClassList(node: Element): string[] {
  const value: unknown = node.properties?.className
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string")
  if (typeof value === "string") return value.split(/\s+/).filter(Boolean)
  return []
}

function findOpenTagEnd(html: string, start: number): number {
  let quote: string | null = null
  for (let i = start; i < html.length; i++) {
    const ch = html[i]
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === ">") return i + 1
  }
  return start
}

function extractSingleTextChild(node: Element): string | undefined {
  if (node.children.length !== 1) return undefined
  const child = node.children[0]
  return child?.type === "text" ? child.value : undefined
}

function isBareCodeElement(node: Element): boolean {
  return node.tagName === "code" && Object.keys(node.properties ?? {}).length === 0
}

function renderTimeHtml(parsed: ParsedBasesTimestamp): string {
  return `<time datetime="${parsed.rawIso}">${parsed.displayDate}</time>`
}

/**
 * Rewrite JSON-quoted ISO timestamp `<code>` cells and `data-value` sort
 * attributes emitted by `@quartz-community/bases-page` into readable
 * `<time datetime="...">YYYY-MM-DD</time>` elements without altering non-date
 * cells, non-date code blocks, or markup outside Bases views.
 */
export function formatBasesDatesInHtml(html: string): string {
  if (
    !html.includes("bases-") ||
    (!html.includes("<code") && !html.includes("bases-table-group-label"))
  ) {
    return html
  }

  const tree = fromHtml(html, { fragment: !/^\s*<!doctype\b/i.test(html) })
  const edits: Array<{ start: number; end: number; replacement: string }> = []

  const walk = (
    node: Root | RootContent,
    inBasesTable: boolean,
    inBasesValue: boolean,
    inBasesGroupHeader: boolean,
  ) => {
    if (node.type === "element") {
      const classes = getClassList(node)
      const nextInBasesTable =
        inBasesTable || (node.tagName === "table" && classes.includes("bases-table"))
      const nextInBasesValue =
        inBasesValue || classes.some((cls) => Object.hasOwn(BASES_VALUE_CLASSES, cls))
      const nextInBasesGroupHeader =
        inBasesGroupHeader ||
        (node.tagName === "tr" && classes.includes("bases-table-group-header"))

      if (inBasesTable && node.tagName === "td") {
        const directCode = node.children.length === 1 ? node.children[0] : undefined
        if (directCode?.type === "element" && isBareCodeElement(directCode)) {
          const text = extractSingleTextChild(directCode)
          const parsed = text ? parseQuotedIsoTimestamp(text) : undefined
          if (parsed) {
            const tdStart = node.position?.start?.offset
            const codeStart = directCode.position?.start?.offset
            const codeEnd = directCode.position?.end?.offset
            if (typeof codeStart === "number" && typeof codeEnd === "number") {
              if (typeof tdStart === "number") {
                const rawDataValue =
                  typeof node.properties?.dataValue === "string"
                    ? node.properties.dataValue
                    : undefined
                const parsedDataValue = rawDataValue
                  ? parseQuotedIsoTimestamp(rawDataValue)
                  : undefined
                if (parsedDataValue) {
                  const openTagEnd = findOpenTagEnd(html, tdStart)
                  const openTag = html.slice(tdStart, openTagEnd)
                  const updatedOpenTag = openTag.replace(
                    DATA_VALUE_ATTR_RE,
                    `$1"${parsedDataValue.sortValue}"`,
                  )
                  if (updatedOpenTag !== openTag) {
                    edits.push({ start: tdStart, end: openTagEnd, replacement: updatedOpenTag })
                  }
                }
              }
              edits.push({ start: codeStart, end: codeEnd, replacement: renderTimeHtml(parsed) })
            }
            return
          }
        }
      }

      if ((inBasesTable || inBasesValue) && isBareCodeElement(node)) {
        const text = extractSingleTextChild(node)
        const parsed = text ? parseQuotedIsoTimestamp(text) : undefined
        if (parsed) {
          const start = node.position?.start?.offset
          const end = node.position?.end?.offset
          if (typeof start === "number" && typeof end === "number") {
            edits.push({ start, end, replacement: renderTimeHtml(parsed) })
            return
          }
        }
      }

      if (inBasesGroupHeader && classes.includes("bases-table-group-label")) {
        const text = extractSingleTextChild(node)
        const parsed = text ? parseQuotedIsoTimestamp(text) : undefined
        const child = node.children[0]
        const start = child?.position?.start?.offset
        const end = child?.position?.end?.offset
        if (parsed && typeof start === "number" && typeof end === "number") {
          edits.push({ start, end, replacement: renderTimeHtml(parsed) })
          return
        }
      }

      for (const child of node.children) {
        walk(child, nextInBasesTable, nextInBasesValue, nextInBasesGroupHeader)
      }
      return
    }

    if (node.type === "root") {
      for (const child of node.children) {
        walk(child, inBasesTable, inBasesValue, inBasesGroupHeader)
      }
    }
  }

  walk(tree, false, false, false)

  if (edits.length === 0) return html

  edits.sort((a, b) => b.start - a.start)
  let output = html
  for (const edit of edits) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end)
  }
  return output
}
