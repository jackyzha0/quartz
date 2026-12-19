import type { StorageLike } from "./store"

/** kept in localStorage (not sessionStorage): the notice is shown once, not in every new tab */
export const CONSENT_KEY = "quartz-aichat:consent:v1"

export function hasConsent(storage: Pick<StorageLike, "getItem"> | null): boolean {
  try {
    return storage?.getItem(CONSENT_KEY) === "1"
  } catch {
    return false
  }
}

export function giveConsent(storage: Pick<StorageLike, "setItem"> | null) {
  try {
    storage?.setItem(CONSENT_KEY, "1")
  } catch {
    // storage blocked: the notice is shown again next time
  }
}
