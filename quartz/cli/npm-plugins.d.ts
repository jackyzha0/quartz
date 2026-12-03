/** A quartz.lock.json entry pinning an npm plugin (see npm-plugins.js). */
export interface NpmLockEntry {
  source: unknown
  version: string
  integrity?: string
  resolved?: string
  installedAt?: string
}
/** What installing an npm plugin returns: the fields its lock entry pins. */
export interface NpmInstallResult {
  version: string
  integrity?: string
  resolved?: string
}
export function npmPackageName(spec: string): string
export function isNpmLockEntry(entry: unknown): entry is NpmLockEntry
export function readNpmLockEntry(name: string, lockfilePath: string): NpmLockEntry | undefined
export function isHostDependency(name: string, root?: string): boolean
export function npmPluginDir(name: string, pluginsDir?: string): string
export function installedNpmPluginVersion(name: string, pluginsDir: string): string | null
export function isPinnedNpmPluginInstalled(name: string, pluginsDir: string, root?: string): boolean
export function latestNpmVersion(name: string): string
export function latestNpmVersionAsync(name: string): Promise<string>
export function listPluginDirNames(pluginsDir: string): string[]
export function installNpmPlugin(
  name: string,
  options: {
    version?: string
    integrity?: string
    pluginsDir: string
    verbose?: boolean
    /** Runs npm (tests pass a fake). */
    run?: (args: string[], options: { cwd: string; stdio?: string; timeout?: number }) => unknown
  },
): NpmInstallResult
export function removeNpmPlugin(name: string, pluginsDir: string): void
export function nextNpmLockEntry(
  lockEntry: unknown,
  source: unknown,
  result: NpmInstallResult,
): NpmLockEntry
export function ensureNpmPlugin(
  name: string,
  options: {
    lockEntry?: NpmLockEntry
    fallbackVersion?: string
    pluginsDir: string
    verbose?: boolean
  },
): NpmInstallResult | null
