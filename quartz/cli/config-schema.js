// quartz-plugins.schema.json describes a config twice: as a whole config (no `extends`) and as
// changes on top of another config (`extends`), where nothing is required and `null` removes a
// key so the base or built-in value applies (see plugins/loader/config-extends.ts).
//
// The whole-config definitions in its `$defs` (`configuration`, `layout`, `plugin`) are written
// by hand. Their `extends` versions (`configurationPatch`, `layoutPatch`, `pluginPatch`) are
// generated from them by this module; config-schema.test.js fails when they are out of date.
// Regenerate them with:
//
//   node quartz/cli/config-schema.js

import fs from "fs"
import path from "path"
import { fileURLToPath } from "url"

export const SCHEMA_FILE = fileURLToPath(
  new URL("../plugins/quartz-plugins.schema.json", import.meta.url),
)

/** Generated definition → the whole-config definition it is made from. */
export const PATCH_DEFS = {
  configurationPatch: "configuration",
  layoutPatch: "layout",
  pluginPatch: "plugin",
}

/**
 * Per definition: keys that stay as they are (`null` doesn't remove them), and keys that stay
 * required (a plugin entry names its plugin).
 */
const KEEP = { plugin: { keys: ["source", "enabled"], required: ["source"] } }

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value)

/** `node` as a value inside changes: its own keys optional and nullable, `null` itself allowed. */
export function nullable(node) {
  const alternatives = node.oneOf ? "oneOf" : node.anyOf ? "anyOf" : undefined
  if (alternatives) {
    const options = node[alternatives]
    if (options.some((option) => option.type === "null")) return node
    return {
      ...node,
      [alternatives]: [...options.map((option) => partial(option)), { type: "null" }],
    }
  }
  if (node.$ref) {
    // a shared definition (a font) stays whole: only `null` is added
    const { $ref, ...rest } = node
    return { ...rest, anyOf: [{ $ref }, { type: "null" }] }
  }
  if (typeof node.type !== "string") return node
  const result = partial(node)
  result.type = [node.type, "null"]
  if (Array.isArray(node.enum) && !node.enum.includes(null)) result.enum = [...node.enum, null]
  return result
}

/**
 * An object `node` as changes: no required keys, and each key nullable, except the keys a whole
 * config requires (Quartz has no default for them, so `null` would leave the config without
 * one). Arrays replace the base value as a whole, so their items keep every rule.
 */
export function partial(node, keep = {}) {
  if (node.type !== "object") return { ...node }
  const { required, ...result } = node
  const kept = (required ?? []).filter((key) => keep.required?.includes(key))
  if (kept.length > 0) result.required = kept
  if (isObject(node.properties)) {
    result.properties = Object.fromEntries(
      Object.entries(node.properties).map(([key, value]) => [
        key,
        keep.keys?.includes(key)
          ? value
          : required?.includes(key)
            ? partial(value)
            : nullable(value),
      ]),
    )
  }
  if (isObject(node.additionalProperties)) {
    result.additionalProperties = nullable(node.additionalProperties)
  }
  return result
}

/** `schema` with its generated definitions brought up to date. */
export function withPatchDefs(schema) {
  const defs = { ...schema.$defs }
  for (const [patch, whole] of Object.entries(PATCH_DEFS)) {
    if (!defs[whole]) throw new Error(`quartz-plugins.schema.json has no $defs.${whole}`)
    defs[patch] = {
      $comment: `Generated from $defs.${whole} by quartz/cli/config-schema.js; don't edit.`,
      ...partial(defs[whole], KEEP[whole]),
    }
  }
  return { ...schema, $defs: defs }
}

async function main() {
  const schema = JSON.parse(fs.readFileSync(SCHEMA_FILE, "utf-8"))
  let text = JSON.stringify(withPatchDefs(schema), null, 2) + "\n"
  try {
    const prettier = await import("prettier")
    text = await prettier.format(text, {
      ...(await prettier.resolveConfig(SCHEMA_FILE)),
      filepath: SCHEMA_FILE,
    })
  } catch {
    // without prettier, `npm run format` tidies it up
  }
  fs.writeFileSync(SCHEMA_FILE, text)
  console.log(`Updated ${path.relative(process.cwd(), SCHEMA_FILE)}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
