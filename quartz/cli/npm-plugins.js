import fs from "fs"
import path from "path"
import { assertNpmSpec, npm, npmAsync } from "./subprocess.js"

/**
 * npm plugins that Quartz's package.json doesn't list are pinned in quartz.lock.json and
 * installed into .quartz/plugins/<@scope>/<name>, like Git plugins, instead of node_modules:
 *
 * - `npm install` / `npm ci` remove packages package.json doesn't list, so a plugin installed
 *   into node_modules without saving would disappear; saving it to Quartz's package.json made
 *   `npx quartz upgrade` conflict on the user's additions.
 * - A site whose repository holds only its content, config and lockfile (the GitHub Action)
 *   pins its npm plugins in a file it owns.
 *
 * A plugin in package.json (Quartz's own default plugins, or one the user `npm install`ed) is
 * versioned there and loaded from node_modules, as before: package.json wins.
 *
 * Lock entry: `{ source, version, integrity, resolved, installedAt }` (no `commit`, which every
 * Git or local entry has).
 */

const NPM_INSTALL_TIMEOUT_MS = 300_000
const NPM_VIEW_TIMEOUT_MS = 60_000

/** `@scope/name` of an npm plugin source (a version suffix, `@scope/name@1.2`, is dropped). */
export function npmPackageName(spec) {
  const at = spec.lastIndexOf("@")
  return at > 0 ? spec.slice(0, at) : spec
}

/** Whether a lock entry pins an npm plugin. */
export function isNpmLockEntry(entry) {
  return (
    !!entry &&
    typeof entry === "object" &&
    entry.commit === undefined &&
    typeof entry.version === "string"
  )
}

/** The npm lock entry for `name` in the lockfile at `lockfilePath`, if there is one. */
export function readNpmLockEntry(name, lockfilePath) {
  try {
    const entry = JSON.parse(fs.readFileSync(lockfilePath, "utf-8"))?.plugins?.[name]
    return isNpmLockEntry(entry) ? entry : undefined
  } catch {
    return undefined
  }
}

/** Whether `name` is a dependency in package.json at `root` (Quartz's directory). */
export function isHostDependency(name, root = process.cwd()) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8"))
    return [
      pkg.dependencies,
      pkg.devDependencies,
      pkg.optionalDependencies,
      pkg.peerDependencies,
    ].some((deps) => deps && Object.hasOwn(deps, name))
  } catch {
    return false
  }
}

/** Where a pinned npm plugin is installed: `<pluginsDir>/@scope/name`. */
export function npmPluginDir(name, pluginsDir = path.join(process.cwd(), ".quartz", "plugins")) {
  return path.join(pluginsDir, ...name.split("/"))
}

/** The version of the pinned npm plugin installed in `pluginsDir`, or null. */
export function installedNpmPluginVersion(name, pluginsDir) {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(npmPluginDir(name, pluginsDir), "package.json"), "utf-8"),
    )
    return pkg.name === name && typeof pkg.version === "string" ? pkg.version : null
  } catch {
    return null
  }
}

/**
 * Whether the npm plugin `name` is pinned in quartz.lock.json and loaded from
 * `<pluginsDir>/@scope/name` (rather than from node_modules): it is not in package.json, and it
 * is installed there.
 */
export function isPinnedNpmPluginInstalled(name, pluginsDir, root = process.cwd()) {
  return !isHostDependency(name, root) && installedNpmPluginVersion(name, pluginsDir) !== null
}

/** The version npm's `latest` tag points at. */
export function latestNpmVersion(name) {
  const out = npm(["view", assertNpmSpec(name), "version", "--json"], {
    timeout: NPM_VIEW_TIMEOUT_MS,
  })
  const version = JSON.parse(out)
  if (typeof version !== "string") throw new Error(`npm view ${name} returned no version`)
  return version
}

/** The version npm's `latest` tag points at, without blocking (for status checks in parallel). */
export async function latestNpmVersionAsync(name) {
  const { stdout } = await npmAsync(["view", assertNpmSpec(name), "version", "--json"], {
    timeout: NPM_VIEW_TIMEOUT_MS,
  })
  const version = JSON.parse(stdout)
  if (typeof version !== "string") throw new Error(`npm view ${name} returned no version`)
  return version
}

/**
 * The directories `pluginsDir` holds plugins in: `name` for Git and local plugins,
 * `@scope/name` for pinned npm plugins.
 */
export function listPluginDirNames(pluginsDir) {
  if (!fs.existsSync(pluginsDir)) return []
  const isDir = (p) => {
    try {
      return fs.statSync(p).isDirectory()
    } catch {
      return false
    }
  }
  const names = []
  for (const entry of fs.readdirSync(pluginsDir)) {
    const full = path.join(pluginsDir, entry)
    if (!isDir(full)) continue
    if (entry.startsWith("@")) {
      for (const child of fs.readdirSync(full)) {
        if (isDir(path.join(full, child))) names.push(`${entry}/${child}`)
      }
    } else if (!entry.startsWith(".")) {
      names.push(entry)
    }
  }
  return names
}

// Packages plugins share with Quartz (gitLoader's getSharedExternals): one copy at runtime.
const SINGLETONS = ["preact", "@jackyzha0/quartz", "vfile", "unified"]
const SHARED_SCOPES = ["@quartz-community/", "@quartz-themes/"]

/**
 * Whether a dependency of a pinned plugin should come from Quartz's node_modules rather than
 * the plugin's own: a shared package (singletons, @quartz-community/*, Quartz's dependencies)
 * that Quartz has installed. Git plugins with a pre-built dist/ install no dependencies at
 * all, and resolve these from Quartz the same way.
 */
function sharedWithHost(dep, hostRoot) {
  let quartzDeps = []
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(hostRoot, "package.json"), "utf-8"))
    quartzDeps = Object.keys(pkg.dependencies ?? {})
  } catch {}
  const shared =
    SINGLETONS.includes(dep) ||
    SHARED_SCOPES.some((scope) => dep.startsWith(scope)) ||
    quartzDeps.includes(dep)
  return shared && fs.existsSync(path.join(hostRoot, "node_modules", ...dep.split("/")))
}

function moveInto(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.rmSync(to, { recursive: true, force: true })
  fs.renameSync(from, to)
}

/**
 * Install `name` at `version` (exact, a range or a tag; default `latest`) into
 * `<pluginsDir>/@scope/name`, with its production dependencies in its own node_modules and
 * without its peer dependencies (they resolve to Quartz's copies). With `integrity`, the
 * package npm downloads must match it. Returns the lock entry fields.
 */
export function installNpmPlugin(
  name,
  { version = "latest", integrity, pluginsDir, verbose = false, run = npm } = {},
) {
  const spec = assertNpmSpec(`${name}@${version}`)
  const quartzDir = path.dirname(pluginsDir)
  fs.mkdirSync(quartzDir, { recursive: true })
  const tmp = fs.mkdtempSync(path.join(quartzDir, ".npm-install-"))
  try {
    fs.writeFileSync(
      path.join(tmp, "package.json"),
      JSON.stringify({ name: "quartz-npm-plugin-install", private: true }) + "\n",
    )
    run(
      [
        "install",
        spec,
        "--save-exact",
        "--omit=dev",
        "--ignore-scripts",
        "--legacy-peer-deps",
        "--no-audit",
        "--no-fund",
      ],
      { cwd: tmp, stdio: verbose ? "inherit" : "pipe", timeout: NPM_INSTALL_TIMEOUT_MS },
    )

    const lock = JSON.parse(fs.readFileSync(path.join(tmp, "package-lock.json"), "utf-8"))
    const locked = lock.packages?.[`node_modules/${name}`]
    if (!locked?.version) throw new Error(`npm did not install ${name}`)
    if (integrity && locked.integrity && locked.integrity !== integrity) {
      throw new Error(
        `${name}@${locked.version} from the registry does not match the integrity in quartz.lock.json ` +
          `(${locked.integrity} instead of ${integrity})`,
      )
    }

    const modules = path.join(tmp, "node_modules")
    const target = npmPluginDir(name, pluginsDir)
    moveInto(path.join(modules, ...name.split("/")), target)

    // what's left in node_modules are the plugin's dependencies: they go into its own
    // node_modules, except the ones it shares with Quartz (see sharedWithHost)
    const hostRoot = path.dirname(quartzDir)
    const deps = path.join(target, "node_modules")
    const keep = (dep, from, to) => {
      if (!sharedWithHost(dep, hostRoot)) moveInto(from, to)
    }
    for (const entry of fs.readdirSync(modules)) {
      if (entry === ".bin" || entry.startsWith(".") || entry === "@types") continue
      const from = path.join(modules, entry)
      if (entry.startsWith("@")) {
        for (const child of fs.readdirSync(from)) {
          keep(`${entry}/${child}`, path.join(from, child), path.join(deps, entry, child))
        }
      } else {
        keep(entry, from, path.join(deps, entry))
      }
    }

    return {
      version: locked.version,
      ...(locked.integrity && { integrity: locked.integrity }),
      ...(locked.resolved && { resolved: locked.resolved }),
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

/** Remove a pinned npm plugin's directory (and its `@scope` directory when that is empty). */
export function removeNpmPlugin(name, pluginsDir) {
  const dir = npmPluginDir(name, pluginsDir)
  fs.rmSync(dir, { recursive: true, force: true })
  const scope = path.dirname(dir)
  if (scope !== pluginsDir) {
    try {
      if (fs.readdirSync(scope).length === 0) fs.rmdirSync(scope)
    } catch {}
  }
}

/**
 * The lock entry for an npm plugin just installed from `source`. Reinstalling the pinned version
 * (a fresh clone, `npm ci`, a CI runner) keeps `lockEntry` as it is, `installedAt` included, so
 * restoring plugins leaves quartz.lock.json unchanged, as it does for Git plugins.
 */
export function nextNpmLockEntry(lockEntry, source, result) {
  if (
    isNpmLockEntry(lockEntry) &&
    lockEntry.source === source &&
    lockEntry.version === result.version &&
    (!lockEntry.integrity || !result.integrity || lockEntry.integrity === result.integrity)
  ) {
    return lockEntry
  }
  return { source, ...result, installedAt: new Date().toISOString() }
}

/**
 * Make sure the pinned npm plugin `name` is installed as `lockEntry` pins it (installed at the
 * locked version, else at `fallbackVersion`). Returns the lock entry fields when it installed
 * something, null when the right version was already there.
 */
export function ensureNpmPlugin(name, { lockEntry, fallbackVersion, pluginsDir, verbose } = {}) {
  const wanted = lockEntry?.version ?? fallbackVersion
  const installed = installedNpmPluginVersion(name, pluginsDir)
  if (installed && (!wanted || wanted === "latest" || installed === wanted)) return null
  return installNpmPlugin(name, {
    version: wanted ?? "latest",
    integrity: lockEntry?.version === wanted ? lockEntry?.integrity : undefined,
    pluginsDir,
    verbose,
  })
}
