import { spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdtempSync, renameSync, rmSync } from "node:fs"
import { join } from "node:path"
import { degradeUnresolvedLinks } from "./degrade-unresolved-links.mjs"
import { checkSource } from "./prepublish-guard.mjs"

// Keep the Syncer export untouched. Netlify, Pages and local builds need the
// same homepage mapping, and a failed build must not leave a renamed source.
const verified = checkSource("content", { requireAllAllowlisted: true })
console.log(
  `Verified ${verified.notes} notes and ${verified.canvases} allowlisted canvases before build`,
)
// Quartz honors parent .gitignore rules even when the input is a subdirectory.
const stage = mkdtempSync("garden-stage-")
try {
  cpSync("content", stage, { recursive: true, preserveTimestamps: true })
  if (existsSync(join(stage, "index.md"))) throw new Error("Conflicting garden homepage")
  renameSync(join(stage, "AboutTheGarden.md"), join(stage, "index.md"))
  checkSource(stage, { requireAllAllowlisted: true })
  const { status } = spawnSync(
    process.execPath,
    ["--no-deprecation", "quartz/bootstrap-cli.mjs", "build", "-d", stage],
    { stdio: "inherit" },
  )
  if (status !== 0) {
    process.exitCode = status ?? 1
  } else {
    const degraded = degradeUnresolvedLinks("public")
    console.log(
      `Degraded ${degraded.degradedLinks} unresolved internal links across ${degraded.filesModified} HTML files, restored ${degraded.fixedValidBrokenLinks} valid links, cleaned ${degraded.deadIndexLinksRemoved} dead contentIndex links`,
    )
    process.exitCode = 0
  }
} finally {
  rmSync(stage, { recursive: true, force: true })
}
