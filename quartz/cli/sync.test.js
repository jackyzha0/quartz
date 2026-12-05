import test, { describe, beforeEach, afterEach } from "node:test"
import assert from "node:assert"
import { execFileSync, spawnSync } from "child_process"
import fs from "fs"
import os from "os"
import path from "path"

// `npx quartz sync` between two clones of one repository, as when a site is edited on two
// computers (#2754).
const cli = path.resolve(import.meta.dirname, "..", "bootstrap-cli.mjs")

let root
let env

const git = (cwd, ...args) =>
  execFileSync("git", args, { cwd, env, encoding: "utf-8", timeout: 30_000 }).trim()

const sync = (cwd, ...args) => {
  const result = spawnSync(process.execPath, [cli, "sync", ...args], {
    cwd,
    env,
    encoding: "utf-8",
    timeout: 60_000,
  })
  assert.strictEqual(result.status, 0, result.stdout + result.stderr)
}

const status = (cwd) => git(cwd, "status", "--porcelain", "--", "content")
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf-8")

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "quartz-sync-test-")))
  const gitconfig = path.join(root, "gitconfig")
  fs.writeFileSync(
    gitconfig,
    "[user]\n\tname = Test\n\temail = test@example.com\n[commit]\n\tgpgsign = false\n",
  )
  env = { ...process.env, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: "1" }

  const seed = path.join(root, "seed")
  fs.mkdirSync(path.join(seed, "content"), { recursive: true })
  fs.writeFileSync(path.join(seed, "package.json"), `{ "name": "site", "version": "5.0.0" }`)
  fs.writeFileSync(path.join(seed, ".gitignore"), ".quartz-cache\n")
  fs.writeFileSync(path.join(seed, "content", "index.md"), "# Home\n")
  git(seed, "init", "-q", "-b", "v5")
  git(seed, "add", "-A")
  git(seed, "commit", "-q", "-m", "seed")
  git(root, "init", "-q", "--bare", "remote.git")
  git(seed, "push", "-q", path.join(root, "remote.git"), "v5")
  for (const clone of ["a", "b"]) git(root, "clone", "-q", "-b", "v5", "remote.git", clone)
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe("quartz sync", () => {
  test("keeps the notes it pulls in, and the local ones", () => {
    fs.writeFileSync(path.join(root, "a", "content", "from-a.md"), "A\n")
    sync(path.join(root, "a"))
    fs.appendFileSync(path.join(root, "b", "content", "index.md"), "edited on B\n")

    sync(path.join(root, "b"), "--no-push")

    assert.strictEqual(read("b", "content", "from-a.md"), "A\n")
    assert.match(read("b", "content", "index.md"), /edited on B/)
    assert.strictEqual(status(path.join(root, "b")), "")
  })

  test("--no-commit keeps uncommitted changes next to the pulled notes", () => {
    fs.writeFileSync(path.join(root, "a", "content", "from-a.md"), "A\n")
    sync(path.join(root, "a"))
    fs.appendFileSync(path.join(root, "b", "content", "index.md"), "draft on B\n")

    sync(path.join(root, "b"), "--no-commit", "--no-push")

    assert.strictEqual(read("b", "content", "from-a.md"), "A\n")
    assert.match(read("b", "content", "index.md"), /draft on B/)
    assert.strictEqual(status(path.join(root, "b")), "M content/index.md")
  })

  // creating a directory symlink on Windows needs Developer Mode or admin rights
  test(
    "a content folder that links to a vault stays a link, and the pull doesn't write into it",
    { skip: process.platform === "win32" },
    () => {
      const b = path.join(root, "b")
      const vault = path.join(root, "vault")
      fs.cpSync(path.join(b, "content"), vault, { recursive: true })
      fs.rmSync(path.join(b, "content"), { recursive: true })
      fs.symlinkSync(vault, path.join(b, "content"), "dir")
      fs.writeFileSync(path.join(root, "a", "content", "from-a.md"), "A\n")
      sync(path.join(root, "a"))

      sync(b, "--no-push")

      assert.strictEqual(fs.readlinkSync(path.join(b, "content")), vault)
      assert.ok(!fs.existsSync(path.join(vault, "from-a.md")))
    },
  )
})
