import test, { describe, beforeEach } from "node:test"
import assert from "node:assert"
import fs from "fs"
import os from "os"
import path from "path"
import {
  ensureNpmPlugin,
  installedNpmPluginVersion,
  installNpmPlugin,
  isHostDependency,
  isNpmLockEntry,
  isPinnedNpmPluginInstalled,
  listPluginDirNames,
  nextNpmLockEntry,
  npmPackageName,
  npmPluginDir,
  readNpmLockEntry,
  removeNpmPlugin,
} from "./npm-plugins.js"

const write = (file, content) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content))
}

let root
let pluginsDir
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "quartz-npm-plugins-"))
  pluginsDir = path.join(root, ".quartz", "plugins")
  write(path.join(root, "package.json"), {
    name: "@jackyzha0/quartz",
    dependencies: { "@quartz-community/explorer": "^1", unified: "^11", "shared-dep": "^1" },
    devDependencies: { "@quartz-community/dev-only": "^1" },
  })
  // what Quartz has installed
  for (const dep of ["unified", "shared-dep", "@quartz-community/utils"]) {
    write(path.join(root, "node_modules", ...dep.split("/"), "package.json"), { name: dep })
  }
})

describe("names and lock entries", () => {
  test("npmPackageName drops a version", () => {
    assert.strictEqual(npmPackageName("@me/plugin"), "@me/plugin")
    assert.strictEqual(npmPackageName("@me/plugin@1.2.3"), "@me/plugin")
    assert.strictEqual(npmPackageName("@me/plugin@^1"), "@me/plugin")
  })

  test("an npm lock entry has a version and no commit", () => {
    assert.ok(isNpmLockEntry({ source: "@me/p", version: "1.0.0" }))
    assert.ok(!isNpmLockEntry({ source: "github:me/p", commit: "abc", version: "1.0.0" }))
    assert.ok(!isNpmLockEntry({ source: "./p", commit: "local" }))
    assert.ok(!isNpmLockEntry(undefined))
  })

  test("readNpmLockEntry returns npm entries only", () => {
    const lockfile = path.join(root, "quartz.lock.json")
    write(lockfile, {
      version: "1.0.0",
      plugins: {
        "@me/p": { source: "@me/p", version: "2.0.0" },
        graph: { source: "github:me/graph", commit: "abc" },
      },
    })
    assert.strictEqual(readNpmLockEntry("@me/p", lockfile)?.version, "2.0.0")
    assert.strictEqual(readNpmLockEntry("graph", lockfile), undefined)
    assert.strictEqual(readNpmLockEntry("@me/p", path.join(root, "missing.json")), undefined)
  })

  test("isHostDependency reads Quartz's package.json", () => {
    assert.ok(isHostDependency("@quartz-community/explorer", root))
    assert.ok(isHostDependency("@quartz-community/dev-only", root))
    assert.ok(!isHostDependency("@me/plugin", root))
    assert.ok(!isHostDependency("@me/plugin", path.join(root, "nowhere")))
  })
})

describe("plugin directories", () => {
  test("pinned npm plugins live in @scope/name; listings include them", () => {
    write(path.join(pluginsDir, "graph", "package.json"), { name: "graph" })
    write(path.join(npmPluginDir("@me/plugin", pluginsDir), "package.json"), {
      name: "@me/plugin",
      version: "1.4.2",
    })
    fs.mkdirSync(path.join(pluginsDir, ".npm-install-x"), { recursive: true })
    write(path.join(pluginsDir, "index.ts"), "")
    assert.deepStrictEqual(listPluginDirNames(pluginsDir).sort(), ["@me/plugin", "graph"])
    assert.strictEqual(installedNpmPluginVersion("@me/plugin", pluginsDir), "1.4.2")
    assert.strictEqual(installedNpmPluginVersion("@me/other", pluginsDir), null)
  })

  test("a package with another name in the directory is not the plugin", () => {
    write(path.join(npmPluginDir("@me/plugin", pluginsDir), "package.json"), {
      name: "@someone/else",
      version: "1.0.0",
    })
    assert.strictEqual(installedNpmPluginVersion("@me/plugin", pluginsDir), null)
  })

  test("package.json wins over a pinned copy", () => {
    write(path.join(npmPluginDir("@quartz-community/explorer", pluginsDir), "package.json"), {
      name: "@quartz-community/explorer",
      version: "1.0.0",
    })
    assert.ok(!isPinnedNpmPluginInstalled("@quartz-community/explorer", pluginsDir, root))
  })

  test("removeNpmPlugin removes the scope directory once it is empty", () => {
    for (const name of ["@me/a", "@me/b"]) {
      write(path.join(npmPluginDir(name, pluginsDir), "package.json"), { name, version: "1.0.0" })
    }
    removeNpmPlugin("@me/a", pluginsDir)
    assert.ok(fs.existsSync(path.join(pluginsDir, "@me")))
    removeNpmPlugin("@me/b", pluginsDir)
    assert.ok(!fs.existsSync(path.join(pluginsDir, "@me")))
    removeNpmPlugin("@me/never-installed", pluginsDir)
  })
})

/**
 * A stand-in for `npm install <spec>` in the temporary project: writes node_modules and
 * package-lock.json as npm would for @me/plugin with two dependencies, one of which Quartz has.
 */
function fakeNpm({ version = "1.4.2", integrity = "sha512-good" } = {}) {
  const calls = []
  const run = (args, { cwd }) => {
    calls.push({ args, cwd })
    const modules = path.join(cwd, "node_modules")
    write(path.join(modules, "@me", "plugin", "package.json"), { name: "@me/plugin", version })
    write(path.join(modules, "@me", "plugin", "dist", "index.js"), "export {}")
    write(path.join(modules, "own-dep", "package.json"), { name: "own-dep" })
    write(path.join(modules, "shared-dep", "package.json"), { name: "shared-dep" })
    write(path.join(modules, "@quartz-community", "utils", "package.json"), {
      name: "@quartz-community/utils",
    })
    write(path.join(modules, "@types", "node", "package.json"), { name: "@types/node" })
    write(path.join(modules, ".bin", "tool"), "")
    write(path.join(cwd, "package-lock.json"), {
      packages: {
        "node_modules/@me/plugin": {
          version,
          integrity,
          resolved: `https://registry.npmjs.org/@me/plugin/-/plugin-${version}.tgz`,
        },
      },
    })
  }
  return { run, calls }
}

describe("installNpmPlugin", () => {
  test("installs into .quartz/plugins/@scope/name with its own dependencies", () => {
    const npm = fakeNpm()
    const result = installNpmPlugin("@me/plugin", { version: "1.4.2", pluginsDir, run: npm.run })
    assert.deepStrictEqual(result, {
      version: "1.4.2",
      integrity: "sha512-good",
      resolved: "https://registry.npmjs.org/@me/plugin/-/plugin-1.4.2.tgz",
    })
    const dir = npmPluginDir("@me/plugin", pluginsDir)
    assert.ok(fs.existsSync(path.join(dir, "dist", "index.js")))
    assert.ok(fs.existsSync(path.join(dir, "node_modules", "own-dep", "package.json")))
    // shared with Quartz: resolved from Quartz's node_modules, not a second copy
    assert.ok(!fs.existsSync(path.join(dir, "node_modules", "shared-dep")))
    assert.ok(!fs.existsSync(path.join(dir, "node_modules", "@quartz-community", "utils")))
    assert.ok(!fs.existsSync(path.join(dir, "node_modules", "@types")))
    assert.ok(!fs.existsSync(path.join(dir, "node_modules", ".bin")))
    // the temporary project is gone, and nothing touched Quartz's package.json
    assert.deepStrictEqual(
      fs.readdirSync(path.join(root, ".quartz")).filter((n) => n.startsWith(".npm-install-")),
      [],
    )
    assert.ok(
      !JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8")).dependencies[
        "@me/plugin"
      ],
    )

    const [{ args }] = npm.calls
    assert.strictEqual(args[0], "install")
    assert.strictEqual(args[1], "@me/plugin@1.4.2")
    for (const flag of ["--omit=dev", "--ignore-scripts", "--legacy-peer-deps", "--save-exact"]) {
      assert.ok(args.includes(flag), flag)
    }
  })

  test("a package that doesn't match the pinned integrity is refused and not installed", () => {
    const npm = fakeNpm({ integrity: "sha512-other" })
    assert.throws(
      () =>
        installNpmPlugin("@me/plugin", {
          version: "1.4.2",
          integrity: "sha512-good",
          pluginsDir,
          run: npm.run,
        }),
      /does not match the integrity in quartz\.lock\.json/,
    )
    assert.strictEqual(installedNpmPluginVersion("@me/plugin", pluginsDir), null)
  })

  test("reinstalling replaces the previous version", () => {
    installNpmPlugin("@me/plugin", { version: "1.4.2", pluginsDir, run: fakeNpm().run })
    installNpmPlugin("@me/plugin", {
      version: "2.0.0",
      pluginsDir,
      run: fakeNpm({ version: "2.0.0" }).run,
    })
    assert.strictEqual(installedNpmPluginVersion("@me/plugin", pluginsDir), "2.0.0")
  })

  test("an invalid name or version never reaches npm", () => {
    const npm = fakeNpm()
    assert.throws(() =>
      installNpmPlugin("@me/plugin", { version: "1$(id)", pluginsDir, run: npm.run }),
    )
    assert.throws(() => installNpmPlugin("--global", { pluginsDir, run: npm.run }))
    assert.strictEqual(npm.calls.length, 0)
  })
})

describe("ensureNpmPlugin", () => {
  test("does nothing when the pinned version is installed", () => {
    write(path.join(npmPluginDir("@me/plugin", pluginsDir), "package.json"), {
      name: "@me/plugin",
      version: "1.4.2",
    })
    assert.strictEqual(
      ensureNpmPlugin("@me/plugin", {
        lockEntry: { source: "@me/plugin", version: "1.4.2" },
        pluginsDir,
      }),
      null,
    )
  })

  test("an installed plugin without a pin is left as it is", () => {
    write(path.join(npmPluginDir("@me/plugin", pluginsDir), "package.json"), {
      name: "@me/plugin",
      version: "1.0.0",
    })
    assert.strictEqual(ensureNpmPlugin("@me/plugin", { pluginsDir }), null)
  })
})

describe("nextNpmLockEntry", () => {
  const pinned = {
    source: "@me/plugin",
    version: "1.4.2",
    integrity: "sha512-good",
    resolved: "https://registry.npmjs.org/@me/plugin/-/plugin-1.4.2.tgz",
    installedAt: "2026-01-01T00:00:00.000Z",
  }
  const result = { version: "1.4.2", integrity: "sha512-good", resolved: pinned.resolved }

  test("reinstalling the pinned version keeps the lock entry, installedAt included", () => {
    assert.strictEqual(nextNpmLockEntry(pinned, "@me/plugin", result), pinned)
  })

  test("a new version, source or package is a new entry", () => {
    const updated = nextNpmLockEntry(pinned, "@me/plugin", { ...result, version: "2.0.0" })
    assert.strictEqual(updated.version, "2.0.0")
    assert.notStrictEqual(updated.installedAt, pinned.installedAt)
    assert.notStrictEqual(nextNpmLockEntry(pinned, "@me/plugin@^1", result), pinned)
    assert.notStrictEqual(
      nextNpmLockEntry(pinned, "@me/plugin", { ...result, integrity: "sha512-other" }),
      pinned,
    )
    const added = nextNpmLockEntry(undefined, "@me/plugin", result)
    assert.deepStrictEqual(
      { ...added, installedAt: undefined },
      {
        source: "@me/plugin",
        ...result,
        installedAt: undefined,
      },
    )
  })
})
