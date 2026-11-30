import fs from "fs"
import path from "path"

export const LOCKFILE_NAME = "quartz.lock.json"

/**
 * Where quartz.lock.json is: next to the config file Quartz uses (`--config` / `-C`, or
 * QUARTZ_CONFIG_PATH), so a repository that holds only a site's content, config and lockfile
 * (such as one the GitHub Action builds) keeps its pins with its config.
 *
 * With the config in Quartz's own folder (the usual setup) that is Quartz's folder, as before.
 * A config elsewhere whose folder has no lockfile yet keeps using an existing one in Quartz's
 * folder (`cwd`), so setups from before this change still find their pins.
 */
export function resolveLockfilePath(configPath, cwd = process.cwd()) {
  const besideConfig = path.join(path.dirname(path.resolve(configPath)), LOCKFILE_NAME)
  const inQuartz = path.join(cwd, LOCKFILE_NAME)
  if (besideConfig !== inQuartz && !fs.existsSync(besideConfig) && fs.existsSync(inQuartz)) {
    return inQuartz
  }
  return besideConfig
}

/** The lockfile for the config this process uses: QUARTZ_CONFIG_PATH's, else Quartz's folder. */
export function currentLockfilePath(cwd = process.cwd()) {
  return process.env.QUARTZ_CONFIG_PATH
    ? resolveLockfilePath(process.env.QUARTZ_CONFIG_PATH, cwd)
    : path.join(cwd, LOCKFILE_NAME)
}
