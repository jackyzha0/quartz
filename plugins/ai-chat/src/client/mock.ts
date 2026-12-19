import type { Annotation } from "./types"

export type MockRequest = {
  title: string
  text: string
  annotations: Annotation[]
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s)

export function mockAnswer({ title, text, annotations }: MockRequest): string {
  const lines = [`(Mock reply – the AI backend is not connected yet.) I'm looking at “${title}”.`]
  if (text) lines.push(`You said: ${clip(text, 200)}`)
  for (const a of annotations) {
    lines.push(
      `#${a.n} “${clip(a.quote, 80)}”` +
        (a.comment ? ` – ${clip(a.comment, 200)}` : " – (no comment)"),
    )
  }
  if (annotations.length > 0) {
    lines.push(
      "Once connected I will focus on these passages and propose a diff you can apply or reject.",
    )
  }
  return lines.join("\n")
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"))
    const t = setTimeout(resolve, ms)
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t)
        reject(new DOMException("Aborted", "AbortError"))
      },
      { once: true },
    )
  })

/** Streams the mock answer word by word; rejects with AbortError when the signal fires. */
export async function* streamMockAnswer(
  req: MockRequest,
  signal?: AbortSignal,
  delayMs = 25,
): AsyncGenerator<string> {
  const words = mockAnswer(req).split(/(\s+)/)
  for (const w of words) {
    await sleep(delayMs, signal)
    yield w
  }
}
