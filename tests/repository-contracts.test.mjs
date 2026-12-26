import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

test("build-and-test CI job is not restricted to the upstream Quartz repository", () => {
  const workflow = readFileSync(new URL("../.github/workflows/ci.yaml", import.meta.url), "utf8")
  const buildJob = workflow.split("  publish-tag:")[0]

  assert.doesNotMatch(buildJob, /github\.repository\s*==\s*['"]jackyzha0\/quartz['"]/)
  assert.match(
    buildJob,
    /npm ci --prefix local-plugins\/theme-switcher/,
    "CI must install the local plugin's locked test dependencies",
  )
  assert.match(buildJob, /timeout-minutes:\s*\d+/, "CI build job must declare timeout-minutes")
  assert.match(buildJob, /ubuntu-latest/, "CI matrix must keep ubuntu-latest")
  assert.match(buildJob, /windows-latest/, "CI matrix must keep windows-latest")
  assert.doesNotMatch(
    buildJob,
    /macos-latest/,
    "CI push/PR matrix should not stall on macos-latest runner capacity",
  )
})

test("format checks exclude authored content and generated plugin bundles", () => {
  const ignores = readFileSync(new URL("../.prettierignore", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter(Boolean)

  assert.ok(ignores.includes("content"), "content should not be rewritten by the code formatter")
  assert.ok(ignores.includes("**/dist"), "generated plugin bundles should be excluded")
  assert.ok(
    ignores.includes("external-plugins"),
    "vendored external plugins should retain their own formatting contract",
  )
})

test("preview builds run in this repository", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/build-preview.yaml", import.meta.url),
    "utf8",
  )

  assert.doesNotMatch(workflow, /github\.repository\s*==\s*['"]jackyzha0\/quartz['"]/)
})

test("validation jobs use read-only repository contents permission", () => {
  const workflow = readFileSync(new URL("../.github/workflows/ci.yaml", import.meta.url), "utf8")
  const buildJob = workflow.split("  publish-tag:")[0]

  assert.match(buildJob, /permissions:\s*\n\s+contents: read/)
  assert.doesNotMatch(buildJob, /contents: write/)
})

function parseLeadingMajor(versionSpec, label) {
  const match = String(versionSpec).trim().match(/(\d+)/)
  assert.ok(match, `${label} must include a numeric major version: ${versionSpec}`)
  return Number(match[1])
}

test("Netlify Node and npm runtime versions satisfy package.json engines and packageManager", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
  const nodeVersionFile = readFileSync(new URL("../.node-version", import.meta.url), "utf8").trim()
  const netlifyToml = readFileSync(new URL("../netlify.toml", import.meta.url), "utf8")

  const requiredNodeMajor = parseLeadingMajor(pkg.engines.node, "package.json engines.node")
  const requiredNpmMajor = parseLeadingMajor(pkg.engines.npm, "package.json engines.npm")

  const dotNodeVersion = nodeVersionFile.replace(/^v/, "")
  assert.ok(
    parseLeadingMajor(dotNodeVersion, ".node-version") >= requiredNodeMajor,
    `.node-version (${nodeVersionFile}) must satisfy engines.node (${pkg.engines.node})`,
  )

  const netlifyNodeMatch = netlifyToml.match(/^\s*NODE_VERSION\s*=\s*"([^"]+)"/m)
  assert.ok(netlifyNodeMatch, "netlify.toml must declare NODE_VERSION")
  const netlifyNodeVersion = netlifyNodeMatch[1].replace(/^v/, "")
  assert.ok(
    parseLeadingMajor(netlifyNodeVersion, "netlify.toml NODE_VERSION") >= requiredNodeMajor,
    `netlify.toml NODE_VERSION (${netlifyNodeMatch[1]}) must satisfy engines.node (${pkg.engines.node})`,
  )
  assert.strictEqual(
    netlifyNodeVersion,
    dotNodeVersion,
    "netlify.toml NODE_VERSION must stay aligned with .node-version",
  )

  const netlifyNpmMatch = netlifyToml.match(/^\s*NPM_VERSION\s*=\s*"([^"]+)"/m)
  assert.ok(netlifyNpmMatch, "netlify.toml must declare NPM_VERSION")
  const netlifyNpmVersion = netlifyNpmMatch[1]
  assert.ok(
    parseLeadingMajor(netlifyNpmVersion, "netlify.toml NPM_VERSION") >= requiredNpmMajor,
    `netlify.toml NPM_VERSION (${netlifyNpmVersion}) must satisfy engines.npm (${pkg.engines.npm})`,
  )

  const pkgManagerMatch = String(pkg.packageManager ?? "").match(/^npm@(.+)$/)
  if (pkgManagerMatch) {
    assert.strictEqual(
      netlifyNpmVersion,
      pkgManagerMatch[1],
      "netlify.toml NPM_VERSION must match package.json packageManager",
    )
  }

  const netlifyCommandMatch = netlifyToml.match(/^\s*command\s*=\s*"([^"]+)"/m)
  assert.ok(netlifyCommandMatch, "netlify.toml must declare build.command")
  assert.ok(
    netlifyCommandMatch[1].includes(`npm install --global npm@${netlifyNpmVersion}`),
    `netlify.toml build.command must install npm@${netlifyNpmVersion} globally before invoking npx`,
  )
})
