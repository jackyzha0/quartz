import { randomUUID } from "node:crypto"

export type ProposalStatus = "pending" | "applied" | "rejected" | "stale"

export type StoredProposal = {
  id: string
  slug: string
  /** the browser session (owner of the version history) */
  sid: string
  /** what the user asked for, shown in the history */
  request: string
  path: string
  /** hash of the file this proposal was computed from */
  baseHash: string
  /** byte-exactly what Apply writes */
  proposedContent: string
  summary: string
  diff: string
  frontmatter: boolean
  status: ProposalStatus
}

const MAX_PROPOSALS = 200

/** In-memory proposals of the dev-server session. */
export class ProposalStore {
  private items = new Map<string, StoredProposal>()

  create(p: Omit<StoredProposal, "id" | "status">): StoredProposal {
    const proposal: StoredProposal = { ...p, id: randomUUID(), status: "pending" }
    this.items.set(proposal.id, proposal)
    while (this.items.size > MAX_PROPOSALS) {
      this.items.delete(this.items.keys().next().value as string)
    }
    return proposal
  }

  get(id: string): StoredProposal | undefined {
    return this.items.get(id)
  }

  /** New conversation: pending proposals of the page can no longer be applied (apply → 404). */
  dropPending(slug: string): string[] {
    const dropped: string[] = []
    for (const [id, p] of this.items) {
      if (p.slug === slug && p.status === "pending") {
        this.items.delete(id)
        dropped.push(id)
      }
    }
    return dropped
  }
}
