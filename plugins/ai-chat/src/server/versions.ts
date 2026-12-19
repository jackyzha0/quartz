import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"

export type VersionKind = "original" | "ai-edit" | "restore" | "external"

export type Version = {
  n: number
  hash: string
  content: string
  /** the version this one was made from */
  parent: number
  ts: number
  label: string
  kind: VersionKind
  proposalId?: string
  /** what the user asked for (the chat message behind an AI edit) */
  request?: string
  /** for a restore: the version whose content was written back */
  restoredFrom?: number
}

/** a version without its content, for lists */
export type VersionMeta = Omit<Version, "content"> & { size: number; delta: number }

/** at most this many versions per file; the oldest ones after v0 are dropped (docs are small) */
export const MAX_VERSIONS = 200
/** sessions untouched for this long are removed from the cache */
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex")
const bytes = (s: string) => Buffer.byteLength(s, "utf8")

export const SID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

export type VersionStoreOptions = {
  /** where sessions are mirrored: `<dir>/<sid>/<file>.json` (normally `.quartz-cache/aichat`) */
  dir: string | null
  now?: () => number
}

/**
 * Append-only history of the files the chat touches, per session. v0 is the file as it was when
 * the session first used it; every apply / restore / external edit appends a full copy, so a
 * rollback is just "write version n as a new version" and can itself be rolled back.
 */
export class VersionStore {
  private sessions = new Map<string, Promise<Map<string, Version[]>>>()
  private now: () => number
  private swept = false

  constructor(private opts: VersionStoreOptions) {
    this.now = opts.now ?? Date.now
  }

  private fileOf(sid: string, file: string) {
    return path.join(this.opts.dir ?? "", sid, `${encodeURIComponent(file)}.json`)
  }

  private load(sid: string): Promise<Map<string, Version[]>> {
    let loading = this.sessions.get(sid)
    if (!loading) {
      loading = this.readSession(sid)
      this.sessions.set(sid, loading)
    }
    return loading
  }

  private async readSession(sid: string): Promise<Map<string, Version[]>> {
    const session = new Map<string, Version[]>()
    if (!this.opts.dir) return session
    await this.sweep()
    try {
      for (const name of await fs.readdir(path.join(this.opts.dir, sid))) {
        if (!name.endsWith(".json")) continue
        try {
          const raw = JSON.parse(
            await fs.readFile(path.join(this.opts.dir, sid, name), "utf8"),
          ) as Version[]
          if (Array.isArray(raw) && raw.length > 0) {
            session.set(decodeURIComponent(name.slice(0, -5)), raw)
          }
        } catch {
          // an unreadable cache file is dropped: the history restarts from the file on disk
        }
      }
    } catch {
      // no cache for this session yet
    }
    return session
  }

  private async persist(sid: string, file: string, versions: Version[]) {
    if (!this.opts.dir) return
    try {
      const target = this.fileOf(sid, file)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, JSON.stringify(versions), "utf8")
    } catch {
      // the cache is best effort: the in-memory history keeps working
    }
  }

  /** removes cached sessions that have not been written for a day (once per process) */
  private async sweep() {
    if (this.swept || !this.opts.dir) return
    this.swept = true
    try {
      for (const name of await fs.readdir(this.opts.dir)) {
        const dir = path.join(this.opts.dir, name)
        const st = await fs.stat(dir)
        if (this.now() - st.mtimeMs > SESSION_TTL_MS)
          await fs.rm(dir, { recursive: true, force: true })
      }
    } catch {
      // nothing cached yet
    }
  }

  /**
   * Call with the file's current content whenever it is read. Creates v0 on first use, and
   * records a change that did not come through the chat as an `external` version, so a rollback
   * never silently discards the user's own edits. Returns the versions.
   */
  async sync(sid: string, file: string, content: string): Promise<Version[]> {
    const session = await this.load(sid)
    let versions = session.get(file)
    const hash = sha256(content)
    if (!versions) {
      versions = [
        { n: 0, hash, content, parent: -1, ts: this.now(), label: "Original", kind: "original" },
      ]
      session.set(file, versions)
      await this.persist(sid, file, versions)
    } else if (versions[versions.length - 1].hash !== hash) {
      this.push(versions, { content, label: "External edit", kind: "external" })
      await this.persist(sid, file, versions)
    }
    return versions
  }

  private push(
    versions: Version[],
    v: {
      content: string
      label: string
      kind: VersionKind
      proposalId?: string
      request?: string
      restoredFrom?: number
    },
  ): Version {
    const head = versions[versions.length - 1]
    const next: Version = {
      n: head.n + 1,
      hash: sha256(v.content),
      content: v.content,
      parent: head.n,
      ts: this.now(),
      label: v.label,
      kind: v.kind,
      ...(v.proposalId ? { proposalId: v.proposalId } : {}),
      ...(v.request ? { request: v.request } : {}),
      ...(v.restoredFrom !== undefined ? { restoredFrom: v.restoredFrom } : {}),
    }
    versions.push(next)
    while (versions.length > MAX_VERSIONS) versions.splice(1, 1)
    return next
  }

  /** the file was written (apply / restore): record the new content as the next version */
  async append(
    sid: string,
    file: string,
    v: {
      content: string
      label: string
      kind: VersionKind
      proposalId?: string
      request?: string
      restoredFrom?: number
    },
  ): Promise<Version> {
    const session = await this.load(sid)
    const versions = session.get(file)
    if (!versions) throw new Error("append before sync")
    const next = this.push(versions, v)
    await this.persist(sid, file, versions)
    return next
  }

  async get(sid: string, file: string, n: number): Promise<Version | undefined> {
    return (await this.load(sid)).get(file)?.find((v) => v.n === n)
  }

  async list(sid: string, file: string): Promise<VersionMeta[]> {
    return toMeta((await this.load(sid)).get(file) ?? [])
  }

  /** every file the session has a history for */
  async files(sid: string): Promise<string[]> {
    return [...(await this.load(sid)).keys()]
  }

  async head(sid: string, file: string): Promise<Version | undefined> {
    const v = (await this.load(sid)).get(file)
    return v?.[v.length - 1]
  }

  async original(sid: string, file: string): Promise<Version | undefined> {
    return (await this.load(sid)).get(file)?.[0]
  }
}

export function toMeta(versions: Version[]): VersionMeta[] {
  return versions.map((v, i) => {
    const { content, ...rest } = v
    const prev = versions[i - 1]
    return { ...rest, size: bytes(content), delta: prev ? bytes(content) - bytes(prev.content) : 0 }
  })
}
