import test, { describe } from "node:test"
import assert from "node:assert"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createRequire } from "node:module"
import YAML from "yaml"
import { validatePluginOptions } from "./plugin-validation.js"

const root = path.resolve(import.meta.dirname, "..", "..")
const templatesDir = path.join(import.meta.dirname, "templates")
const configs = [
  path.join(root, "quartz.config.default.yaml"),
  ...fs
    .readdirSync(templatesDir)
    .filter((f) => f.endsWith(".yaml"))
    .map((f) => path.join(templatesDir, f)),
]
const require = createRequire(path.join(root, "package.json"))

function manifestOf(source) {
  try {
    return JSON.parse(fs.readFileSync(require.resolve(`${source}/package.json`), "utf8")).quartz
  } catch {
    return undefined
  }
}

for (const file of configs) {
  const name = path.relative(root, file)
  const plugins = YAML.parse(fs.readFileSync(file, "utf8")).plugins ?? []
  const bySource = new Map(plugins.map((entry) => [entry.source, entry]))

  describe(name, () => {
    test("runs GitHubFlavoredMarkdown before ObsidianFlavoredMarkdown", () => {
      const gfm = bySource.get("@quartz-community/github-flavored-markdown")
      const ofm = bySource.get("@quartz-community/obsidian-flavored-markdown")
      if (!gfm || !ofm) return
      assert.ok(gfm.order < ofm.order, `GFM order ${gfm.order} must be below OFM ${ofm.order}`)
    })

    test("sets only options the plugins have", () => {
      const problems = []
      for (const entry of plugins) {
        if (typeof entry.source !== "string" || !entry.options) continue
        const manifest = manifestOf(entry.source)
        if (!manifest) continue
        for (const issue of validatePluginOptions(entry.options, manifest)) {
          problems.push(`${entry.source}: ${issue.message}`)
        }
      }
      assert.deepStrictEqual(problems, [])
    })
  })
}

describe("shipped template themes", () => {
  const registryUrl =
    "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/HEAD/community-css-themes.json"
  const repoUrl = "https://raw.githubusercontent.com/themes/its/HEAD/"
  const css = ":root { --background-primary: white; }"
  const responses = new Map([
    [registryUrl, JSON.stringify([{ name: "ITS Theme", repo: "themes/its" }])],
    [`${repoUrl}manifest.json`, "{}"],
    [`${repoUrl}theme.css`, css],
  ])

  for (const file of configs) {
    const name = path.basename(file)
    const config = YAML.parse(fs.readFileSync(file, "utf8"))
    const themes = config.plugins?.find((entry) => entry.source === "@quartz-themes/core")
    if (!themes?.enabled && name !== "obsidian.yaml" && name !== "ttrpg.yaml") continue

    test(`resolves the enabled theme in ${path.relative(root, file)}`, async (t) => {
      assert.ok(themes?.enabled, `${name} must enable Themes Core`)
      const { resolveTheme } = await import("@quartz-themes/core")
      const { theme, variation } = themes.options ?? {}
      assert.ok(typeof theme === "string" && theme.length > 0, `${name} must select a theme`)

      const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "quartz-template-themes-"))
      t.after(() => fs.rmSync(cacheDir, { recursive: true, force: true }))
      const requests = []
      const resolved = await resolveTheme(variation ? `${theme}.${variation}` : theme, {
        cacheDir,
        fetch: async (url) => {
          const address = String(url)
          requests.push(address)
          const response = responses.get(address)
          return response === undefined
            ? new Response(null, { status: 404 })
            : new Response(response)
        },
      })

      if (name === "obsidian.yaml") {
        assert.strictEqual(resolved.source, "built-in")
        assert.deepStrictEqual(requests, [])
      } else if (name === "ttrpg.yaml") {
        assert.strictEqual(resolved.css, css)
        assert.deepStrictEqual(resolved.styleSettings, { "ITS@@select": "dnd" })
      }
    })
  }
})
