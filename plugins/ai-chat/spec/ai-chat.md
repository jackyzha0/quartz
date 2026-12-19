# Spec: AI Chat assistant for Quartz (`AIChat`)

Status: **M1–M5 implemented in the local Quartz v5 plugin `plugins/ai-chat/`** (UI shell, server hook and streaming chat, proposals/diffs/apply/reject, versions/history/restore/patch, hardening and docs). User docs: `docs/plugins/AIChat.md`, `docs/features/AI chat.md`, `plugins/ai-chat/README.md`.
Branch: `v5`

## 1. Goal

Add a floating "balloon" button at the bottom-right of every content page. Clicking it opens a chat dialog in which the reader/author can:

1. Discuss the content of the **current document** with an AI model.
2. Ask the AI to **change** the document. Changes are never applied silently – they are shown as **diffs** that the user can **apply** or **reject** (per proposal, i.e. the whole change set of one AI answer).
3. Keep a **session history** of every applied change and **roll back** to any earlier version.
4. **Select text on the page and attach a comment** to it; the annotated passages are sent with the whole document so the AI focuses on them (see §4.6).
5. Start a **new conversation** at any time to clear the AI's context (see §4.5).

Terminology: a **conversation** is one chat thread (messages + proposals) for a page; a **session** is the browser-tab lifetime and owns the version history. A new conversation resets the former, never the latter.

## 2. What the repo looks like today (relevant findings)

| Area                  | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Consequence                                                                                                               |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Output                | Quartz is a **static site generator**. `quartz/build.ts` parses `content/**/*.md` → HAST → emits HTML into `public/`.                                                                                                                                                                                                                                                                                                                                    | The browser has no write access to the markdown source. Applying a change needs either a dev server or an export step.    |
| Dev server            | `quartz/cli/handlers.js` (`handleBuild`, `--serve`) is a plain `http.createServer` + `serve-handler`, plus a `ws` socket that sends `"rebuild"` to clients. File watching/rebuild is via chokidar in `build.ts`.                                                                                                                                                                                                                                         | There is already a Node process we can extend with a few API routes (`/__ai/*`) and that already rebuilds on file change. |
| Plugin model          | Quartz **v5**: everything except the core pipeline is a plugin (transformer / filter / emitter / page type / component), configured in `quartz.config.yaml` (`extends: default`), installed from npm, git or a **local path** (`source: ./plugins/x`, symlinked into `.quartz/plugins/`). A plugin may combine categories. There is **no** dev-server route/middleware hook (`quartz/cli/handlers.js` is a plain `http.createServer` + `serve-handler`). | The feature is a **local component plugin**; a tiny core hook is needed for server routes later (see §5.3).               |
| UI model              | A component is a constructor returning a `QuartzComponent` (Preact SSR) with optional `css`, `beforeDOMLoaded`, `afterDOMLoaded` (types from `@quartz-community/types`). Client code is `*.inline.ts`, styles `.scss`; a plugin's tsup build bundles both. Examples: the `reader-mode` and `darkmode` plugins.                                                                                                                                           | Same pattern, inside `plugins/ai-chat/src/components/`.                                                                   |
| Placement             | The plugin manifest (`package.json` → `quartz.components`) declares `defaultPosition: afterBody`; the user's `layout:` entry in `quartz.config.yaml` can override it. `afterBody` renders on every content page.                                                                                                                                                                                                                                         | A `position: fixed` balloon is unaffected by where in the DOM it sits.                                                    |
| SPA                   | `spa.inline.ts` uses micromorph to swap the page DOM and fires a `nav` event; cleanups are registered with `window.addCleanup`. The DOM of the component is re-created on each navigation.                                                                                                                                                                                                                                                               | Chat/session state must live in **module scope / storage**, not in DOM. The UI re-binds on every `nav`.                   |
| Content for the model | `static/contentIndex.json` contains stripped `content` for each page, but **not** the raw markdown (frontmatter, wikilinks, callouts…).                                                                                                                                                                                                                                                                                                                  | For _editing_ we need the raw source, not the rendered text.                                                              |
| Globals               | `globals.d.ts` declares `CustomEventMap`, `fetchData`, `window.addCleanup`.                                                                                                                                                                                                                                                                                                                                                                              | Extend `CustomEventMap` if the plugin emits events (e.g. `aichat:applied`).                                               |
| Config                | `quartz.config.yaml` (`configuration` + `plugins` list + `layout`), merged over `quartz.config.default.yaml`; local plugins are pinned in `quartz.lock.json`.                                                                                                                                                                                                                                                                                            | The feature is opt-in: one entry in `quartz.config.yaml`, like every other plugin.                                        |
| Repo                  | `spec/` is empty; `content/` is empty in this branch (docs live in `docs/`).                                                                                                                                                                                                                                                                                                                                                                             | This file is the first spec.                                                                                              |

## 3. Key design decision: where do edits get applied?

Because Quartz publishes static HTML, there are two very different environments:

| Mode                      | Where                                              | Can write markdown?                                                                                                                     | Where is the API key?                                            |
| ------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| **Author mode** (primary) | `npx quartz build --serve` on the author's machine | **Yes** – the dev server writes the file; chokidar triggers the normal rebuild and the page live-reloads through the existing websocket | Server side (env var `ANTHROPIC_API_KEY`, never sent to browser) |
| ~~Reader mode~~           | Deployed static site                               | –                                                                                                                                       | **Out of scope (decided).** Author mode only.                    |

**The feature is author mode only (decided).** The component is not rendered/emitted in production builds unless explicitly enabled (see §8, Security). This keeps keys off the client and avoids publishing raw markdown.

## 4. User experience

### 4.1 Balloon

- Fixed circular button, bottom-right (`right: 1.5rem; bottom: 1.5rem`), themed with existing CSS variables (`--secondary`, `--light`, `--lightgray`), works in light/dark mode, `z-index` above the sidebars.
- Badge with the number of pending (unapplied) proposals.
- Hidden when printing and in reader-mode off-state conflicts are avoided (it is a fixed element, independent of the sidebars).

### 4.2 Dialog

```
┌ AI assistant · <page title> ──── [＋ new] [history] [–] [×] ┐
│  (messages)                                                │
│  user:  Shorten the intro and add a TL;DR                  │
│  ai:    Done – here is what I'd change.                    │
│   ┌ Proposed change #3 ─────────────────────────────────┐  │
│   │ @@ intro                                            │  │
│   │ - Quartz is a fast, batteries-included static …     │  │
│   │ + Quartz is a fast static-site generator …          │  │
│   │ [Apply]  [Reject]                                   │  │
│   └─────────────────────────────────────────────────────┘  │
│ ┌───────────────────────────────────────────────┐ [Send]   │
│ └───────────────────────────────────────────────┘          │
└────────────────────────────────────────────────────────────┘
```

- Desktop: 420×600 panel anchored above the balloon. Mobile (≤ `$mobileBreakpoint`): full-screen sheet.
- `Esc` closes; `Ctrl/Cmd+Enter` sends; focus is trapped while open; `aria-live` region for streamed answers; all labels go through `i18n` (`components.aiChat.*` keys in the plugin's own `src/i18n/locales/`; `en-US` required, other locales fall back to it).
- Answers are streamed and rendered as markdown (code blocks highlighted with the already-bundled styles).
- Annotations (selected text + comment) appear as removable chips above the input and are sent with the next message (see §4.6).

### 4.3 Diff review

- Diff shown **against the current on-disk markdown** (not the rendered HTML), unified view, line-level with word-level highlighting inside changed lines.
- A proposal is shown as one diff (it may contain several hunks for readability), with a single **Apply** and a single **Reject** button. Apply is all-or-nothing. Proposal state (pending / applied / rejected / stale) is persisted in the session and shown on the message. To change only part of a proposal the user asks the AI to adjust it in the next message.
- If the file changed since the proposal was generated (hash mismatch) the proposal is marked **stale** and is re-based or must be regenerated – never applied blindly.

### 4.4 History & rollback

- "History" drawer lists versions of the current file: `v0 (original)`, `v1 – "Shorten the intro"`, … with time, size delta, and the originating chat message.
- Selecting a version shows a diff vs. the current one; **Restore** writes that version's content as a **new** version (`v5 = restore of v2`). History is therefore append-only and a rollback can itself be rolled back.
- Session scope: history is kept for the session (browser tab session + server memory), see §6.4. A "Download patch" action exports all session changes as one unified diff for use with `git apply`.

### 4.5 New conversation

A **"New conversation"** action (`＋` button in the dialog header, also reachable via the command `Ctrl/Cmd+Shift+O` while the dialog is focused) clears the AI context and starts fresh for the **current page**.

Behaviour:

- **Clears:** all messages of the page's conversation, the draft text, the **annotations** of the page (§4.6), any conversation summary built from trimming (§5.4), and any proposal that is still `pending` (marked `discarded`, removed from the UI, and dropped on the server so it can no longer be applied).
- **Keeps:** the file **version history** and everything already applied/restored (§4.4), so a new conversation can never lose or un-do work. Applied changes are not reverted. The history drawer still shows them, and "Download patch" still includes them.
- **Does not** touch other pages' conversations.
- **In-flight answer:** if the AI is still streaming, the request is aborted (`AbortController` → SSE closed → server cancels the LLM call) before the reset.
- **Confirmation:** a small inline confirm ("Start a new conversation? N pending change(s) will be discarded. Applied changes are kept.") is shown only when there are pending proposals or an in-flight answer; with an empty or fully-resolved conversation it resets immediately. Nothing is destructive beyond the chat itself, so no modal.
- **Empty state:** after reset the dialog shows the greeting with 2–3 suggested prompts ("Summarise this page", "Fix typos", "Improve the introduction") and the page title as context.
- **Disabled** when the conversation is already empty.
- The next request starts with a fresh prompt: system prompt + the **current on-disk source** of the file (so it reflects applied changes) and no prior turns.

### 4.6 Annotations: select text, add a comment

The user can mark passages of the page and say what they want done with them. The AI receives the **whole document** plus these **annotated passages** and treats them as the focus of the request.

**Creating an annotation**

1. User selects text in the page content (`.center article`, not sidebars, not the chat dialog itself). On `selectionchange`/`mouseup`/`touchend` a small floating **"Comment"** button appears next to the selection (keyboard: `Ctrl/Cmd+Alt+M`; on mobile the same button, since long-press selection menus can't be extended).
2. Clicking it opens a compact popover with a textarea ("What should change here?"). `Enter` / **Add** saves, `Esc` cancels. The comment may be empty (pure "look at this") but the selection is required.
3. The chat dialog opens (if closed) and shows the annotation as a **chip** above the message input: quoted text (truncated), the comment, and ✕ to remove; click to jump to the passage. Several annotations can be collected (limit 10, selection ≤ 2 000 chars, comment ≤ 1 000 chars; limits are validated server-side too).
4. The user can still type a general instruction in the input ("make these consistent", or nothing). **Send** with only annotations is allowed.

**On the page**

- Annotated passages are highlighted with the **CSS Custom Highlight API** (`CSS.highlights`, a `::highlight(aichat-annotation)` rule) so the rendered DOM is never mutated and SPA/micromorph morphing is not disturbed. Fallback when unsupported: the chip list only, no in-page highlight.
- Hovering/clicking a highlight shows its comment in a tooltip with _Edit_ / _Delete_.
- Annotations are numbered `#1…#n`; the same numbers appear on the chips and are used when the AI refers to them in its answer ("For #2 I …").

**Lifecycle**

- Stored in the client session store per page and re-anchored after every `nav`, hard reload or live-reload using the quote selector (§6.1). If the passage no longer exists the chip becomes **orphaned** (kept, shown greyed, still sent as text with a note that it could not be located).
- After a message is sent its annotations are attached to that message (shown under the user bubble) and removed from the "pending chips" list.
- When a proposal produced for that message is **applied**, those annotations are marked **addressed** and their highlight disappears; if it is **rejected**, the annotations can be re-added to the input with one click ("Retry with same comments").
- _New conversation_ (§4.5) clears all annotations of the page.

**How the AI uses them** (details in §5.4)

- It sees the full document **and** each annotation with its comment and the located source range.
- It is instructed to **primarily change the annotated passages according to their comments**, and to also make **related changes elsewhere** in the document when needed for consistency (e.g. renamed term, a summary or table of contents that references the passage, duplicated statements). Unrelated edits are not allowed.
- The proposal summary is grouped per annotation ("#1 → …", "Also changed for consistency: …") so the user can see which edits are direct and which are knock-on effects. Still reviewed and applied per proposal (§4.3).

## 5. Architecture

```
Browser                                   Quartz dev process (Node)
┌──────────────────────────┐             ┌────────────────────────────────┐
│ AIChat component (Preact │  POST       │ AIChatServer  (server hook)    │
│ SSR shell + inline script│ ─────────►  │  /__ai/chat    (SSE stream)    │
│  - UI, diff view         │  /__ai/*    │  /__ai/source  (GET raw md)    │
│  - SessionStore          │ ◄─────────  │  /__ai/apply   (write file)    │
└──────────────────────────┘   JSON/SSE  │  /__ai/versions, /restore      │
                                         │   │                            │
         ▲  ws "rebuild"                 │   ├─ LLM provider adapter ─► Anthropic API
         └───────────────────────────────┤   ├─ VersionStore (in memory + .quartz-cache)
                                         │   └─ fs write → chokidar → rebuild
                                         └────────────────────────────────┘
```

### 5.1 Packaging – one local plugin, three parts

Everything lives in **`plugins/ai-chat/`**, a self-contained package built with tsup (layout and build identical to the official `reader-mode` plugin / plugin template). It is registered with `npx quartz plugin add ./plugins/ai-chat` and enabled in `quartz.config.yaml`.

| Part           | Path (inside `plugins/ai-chat/`)                                                               | Role                                                                                                                                                     | Status |
| -------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| UI component   | `src/components/AIChat.tsx`, `scripts/aichat.inline.ts`, `styles/aichat.scss`                  | Balloon, dialog, annotations UI, later diff view and history. Declared in `package.json` → `quartz.components.AIChat` (`defaultPosition: afterBody`).    | **M1** |
| Client logic   | `src/client/` (`types.ts`, `quote.ts`, `store.ts`, `mock.ts`; later `session`, API client)     | DOM-free, unit-tested logic: quote selectors, per-page conversation store (sessionStorage), mock backend.                                                | **M1** |
| i18n           | `src/i18n/` (`locales/en-US.ts`)                                                               | Strings, passed to the client as JSON in a `data-aichat` attribute.                                                                                      | **M1** |
| Emitter        | `src/emitter.ts`                                                                               | Same plugin has the `emitter` category (`category: [component, emitter]`, exported as `emitter`): registers the `/__ai/*` routes (§5.3). Emits no files. | **M2** |
| Server (later) | `src/server/` (`index.ts`, `provider.ts`, `versions.ts`, `edits.ts`, `anchor.ts`, `prompt.ts`) | Dev-server routes, LLM call, edit application, version store.                                                                                            | M2–M4  |

Configuration (`quartz.config.yaml`):

```yaml
extends: default
plugins:
  - source: ./plugins/ai-chat
    enabled: true
    options: # M2+
      provider: anthropic # adapter interface allows others later
      model: claude-sonnet-5-5
      apiKeyEnv: ANTHROPIC_API_KEY # read from env on the server only
      scope: page # page | page+linked (adds backlinks/outlinks as context)
      maxContextTokens: 60000
    layout:
      position: afterBody
      priority: 90
```

Notes from M2:

- Core hook (§5.3) is in: `ServerRoute` + `serverRoutes` in `quartz/plugins/types.ts`, collected in `quartz/build.ts` (returned on the cleanup function together with `ctx`), consulted in `quartz/cli/handlers.js` for `/__*` paths before `serve-handler`. A route waits for a running rebuild but does not hold the build lock while streaming.
- Implemented routes: `GET /__ai/status`, `GET /__ai/source`, `POST /__ai/chat` (SSE: `located`, `token`, `done`, `error`), `POST /__ai/reset` (aborts the page's in-flight answer; there are no proposals to drop yet). Slug → file goes through `ctx.contentIndex` (never a client path); generated pages are chat-only. Same-origin check, 256 KB body limit, 30 requests/min per address, annotation limits validated server-side.
- The Anthropic adapter is a plain `fetch` + SSE parser (no SDK dependency). It is covered by a parser test and a fake provider; **it has not been run against the real API** (no key in the dev environment).
- The browser calls the real endpoints; `src/client/mock.ts` is no longer used by the UI.
- Server options (`model`, `apiKeyEnv`, `maxContextTokens`, `maxTokens`) are read from the plugin entry's `options` in `quartz.config.yaml`.
- **No API key → the plugin is not wired (decided, replaces the earlier "setup hint in the dialog").** The key is looked up (`src/server/dotenv.ts`) in the process environment, then `.env.local`, then `.env` in the project root (the working directory of `quartz`; both files are in `.gitignore`). If it is missing, the component renders `null` and the emitter's `serverRoutes` returns `[]`, so there is no balloon and no `/__ai/*` route (404); the server logs `[ai-chat] disabled: no <apiKeyEnv> found …`. The check runs at server start and at page build, so adding a key needs a restart. The 503 `no-key` answer in `/__ai/chat` remains as a defensive fallback (key removed while running); `GET /__ai/status` is currently unused by the client.
- The key must be a real API key from the Claude Console; the Claude Code / subscription OAuth token is rejected by the API. Setup is documented in `plugins/ai-chat/README.md`.
- (Consent banner and `scope: page+linked` were done in M5.)

Notes from M5:

- **Not in production builds.** `handleBuild` sets `QUARTZ_SERVE=1` for `--serve` (like `QUARTZ_OFFLINE_BUILD`); the component attaches its script and styles only then, and still renders nothing without `argv.serve`. Verified with a real `quartz build`: no file of the output mentions the chat. (This closes the M1 hardening item.)
- **Host check.** Every route refuses a `Host` that is not `localhost`, `127.0.0.1`, `[::1]`, `*.localhost` or the configured `--remoteDevHost` (403 `host not allowed`). This stops DNS rebinding (a foreign page whose name resolves to 127.0.0.1 sends its own `Host` and `Origin`, which the same-origin check alone accepted) and access by LAN IP. Together with the same-origin check, body limit, rate limit, slug lookup and the per-field limits it covers §8.
- **Markdown answers** (§4.2): `client/markdown.ts` parses a subset (headings, paragraphs, lists, quotes, fenced code, inline code/bold/italic, `http(s)`/`mailto` links, wikilinks as their text) to plain data; the dialog builds DOM with `textContent` only. Raw HTML, `javascript:` links and the like stay literal text (unit-tested and checked in a browser with hostile input). No syntax highlighting in code blocks.
- **Consent banner** (§8): before the first message the dialog shows what is sent to the provider and disables sending until the user presses _I understand_; remembered in `localStorage` (`quartz-aichat:consent:v1`).
- **Errors with Retry** (§9): a failed answer stays in the conversation as an error message (never sent to the model) with a **Retry** button that asks again with the same conversation; a partial answer is dropped so the conversation always ends with the user's turn.
- **`scope: page+linked`**: titles and 200-character summaries of up to 20 pages the page links to, then pages that link to it (`server/linked.ts`), as read-only `<linked-pages>` data after the document. Only pages in the content index, so unpublished ones never appear. (Full text of linked pages is deliberately not sent.)
- **Transcluded text** (§9): a selection inside a `.transclude` block carries `origin` (the source page's slug, when it is not the open page); the prompt tells the model it cannot change that page and to name it.
- **Config schema** in the manifest (`configSchema`, `additionalProperties: false`), so Quartz warns about misspelled options.
- **Docs.** `docs/plugins/AIChat.md` and `docs/features/AI chat.md`.
- **Not done / deliberately left:** syntax highlighting of code blocks in answers; the "rebuilding…" indicator (the page simply reloads on the existing websocket event, which was reliable in every test); `GET /__ai/status` stays as a diagnostic endpoint, the client does not use it; the transclusion `origin` and `scope: page+linked` are covered by unit tests, not exercised in a browser; real Anthropic API still untested.

Notes from M4:

- **Session id.** The browser session (`ChatStore.sessionId()`, kept in `sessionStorage`) owns the history: every chat request and every `/__ai/versions|version|restore|patch` call carries `sid` (`[A-Za-z0-9_-]{8,64}`, validated; `chat` without it → 400). A new tab is a new session with its own history.
- **Version store** (`server/versions.ts`): per session and file (path relative to the content folder), full content per version, append-only. v0 = the file when the session first used it (first chat, first history view or first apply); `sync` runs whenever the file is read, and a hash that differs from the head becomes an `external` version, so a rollback never discards the author's own edits. Apply → `ai-edit` (label = proposal summary, `request` = the user's message), restore → `restore` (`restoredFrom`). Restoring the current content → 409 `current`.
- **Persistence.** Mirrored to `.quartz-cache/aichat/<sid>/<encoded path>.json` (already gitignored), reloaded lazily after a server restart; unreadable files are ignored; sessions untouched for 24 h are deleted when the first session loads after start-up.
- **Deviation from §6.2:** the cap is 200 versions per file and the oldest ones after v0 are _dropped_, not compacted to diffs. Documents are small and this keeps rollback trivial; compaction can follow if it ever matters.
- **Routes:** `GET /__ai/versions`, `GET /__ai/version`, `POST /__ai/restore` (`{slug, sid, n}`: writes version n atomically as a new version; a pending proposal then fails the hash check and is marked stale), `GET /__ai/patch?sid=` (all files of the session, v0 → head, as one `git apply`-ready diff with `--- a/<path relative to the working directory>`; 404 `empty` when nothing changed; CRLF files work).
- **UI.** The ⟲ button in the dialog header opens the history drawer: newest first, `v0 (original)`, `v1 – “summary”` + the request, `v4 – external edit`, `v5 – restore of v2`, time, size change, a _current_ marker. Selecting a row shows the diff that restoring it would make and a **Restore** button (none when it is the current version); _Download patch_ saves `aichat-session.patch`. The drawer lists the versions of the open page only (other files of the session are in the patch).
- Verified in a browser against a fake Anthropic API: apply → history, restore, restore of the restore, server restart with the history intact, patch endpoint. The patch is also checked with a real `git apply --check` in the tests.

Notes from M3:

- **Edit tool.** With a source file the model gets one tool, `propose_edits` (`{summary, edits: [{find, replace} | {insertAfter, text}]}`). The server (`edits.ts`) finds every `find`/`insertAfter` in the **current** file: each must occur exactly once, edits must not overlap, and all-or-nothing applies. CRLF files match LF finds and keep CRLF. Frontmatter changes are flagged (`frontmatter: true` → warning in the card) and must stay valid YAML; removing the block is refused.
- **One automatic retry.** If the edits cannot be applied, the error goes back to the model as a `tool_result` with `is_error` and it may correct once (SSE `retry` makes the client discard the text streamed so far); after that the user gets an error (“I couldn't locate the change …”).
- **Diff.** Computed with jsdiff (`structuredPatch`, 3 lines of context, on LF text) against the file as it is on disk; the client shows it unified with word-level marks inside paired changed lines (`client/diffview.ts`).
- **Proposals live on the server** (`proposals.ts`, in memory, 200 max) with `proposedContent`, the exact bytes Apply writes. SSE event `proposal` carries `{id, baseHash, summary, diff, frontmatter}`.
- **Routes added:** `POST /__ai/apply` (`{slug, proposalId, baseHash}`: unknown/discarded/other page → 404, not pending → 409, hash differs from the file on disk → 409 `stale`; otherwise atomic write: temp file in the same folder + rename), `POST /__ai/reject`. `POST /__ai/reset` now also drops the page's pending proposals.
- **Client.** The proposal card (summary, diff, Apply/Reject) follows its assistant message and is stored in the conversation (`proposals`, status pending/applied/rejected/stale). Applying marks the annotations of the originating message _addressed_ (page highlight disappears); rejecting offers “Retry with same comments”; a stale proposal offers “Regenerate on the latest version”. The model is told what became of earlier proposals (`[proposed change "…": applied]` appended to that assistant turn). The badge counts pending proposals plus draft comments. New conversation asks for confirmation when proposals are pending.
- **No scrollbars on the diff.** In the chat the diff shows in full and wraps long lines; only the conversation scrolls. The full-screen review is the one place the diff scrolls (vertically, when it does not fit).
- **Full-screen review.** The proposal card has an expand button (⤢) that opens the same card (whole diff, no height limit, Apply/Reject sticky at the bottom) as a full-screen overlay (`.aichat-review`, `aria-modal`, focus trapped, `Esc`/× closes it before the dialog). It follows the proposal's state, so applying or rejecting from there updates the chat card too.
- Page reload after Apply comes from the existing websocket `rebuild`; state survives it in `sessionStorage`. If the reload were to beat the HTTP response, the card would show _Out of date_ although the change was written (not observed; the rebuild takes far longer).
- `ANTHROPIC_BASE_URL` (environment or `.env`) redirects the API calls (proxy/gateway, or a fake API for tests).
- `npm run check` also builds and runs `scripts/smoke.mjs`, which imports `dist/` like Quartz does. Unit tests run on the TypeScript sources and cannot see bundling problems (a bundled CommonJS dependency needed `require`; the tsup config now injects `createRequire`).
- Verified in a browser against a fake Anthropic API: propose → diff → apply (file written, page rebuilt, card still “Applied” after reload), retry, stale after an external edit, reject, retry with same comments, new conversation with pending change. Not run against the real Anthropic API.
- Dependencies added: `diff`, `yaml`.

Notes from M1:

- Plugins cannot import core files (e.g. `quartz/styles/variables.scss`), so shared values such as the mobile breakpoint are duplicated in the plugin's scss.
- `npx quartz plugin add` builds the plugin and then prunes its dev dependencies; run `npm install` inside `plugins/ai-chat` again to get `tsup`/`tsx` back for plugin development (`npm run typecheck | test | build`).
- `quartz.lock.json` records the absolute path of a local plugin, so it is machine specific and should not be committed for a local plugin.
- In production builds the component renders nothing (it checks `ctx.argv.serve`), but its JS/CSS are still bundled into the site by Quartz. Keeping them out of production entirely is a hardening item for M5 (e.g. ship the script as a plugin asset loaded only in serve mode).

### 5.2 One plugin, several categories

The template allows a plugin to implement several categories. `ai-chat` starts as a **component** plugin (M1) and adds the **emitter** category in M2 to own the options shared by the component and the server module, to expose server routes, and later to emit the slug→source manifest used by the client. A single package keeps the UI, the protocol and the server types in sync.

### 5.3 Required core change: server extension point

The only change needed in Quartz core (still absent in v5): add an optional hook to the emitter plugin instance type in `quartz/plugins/types.ts`:

```ts
export type QuartzEmitterPluginInstance = {
  ...
  /** dev-server only: handle HTTP requests under a plugin-owned prefix */
  serverRoutes?: (ctx: BuildCtx) => ServerRoute[]
}
type ServerRoute = {
  method: "GET" | "POST"
  path: `/__${string}`
  handler: (req: IncomingMessage, res: ServerResponse, ctx: BuildCtx) => Promise<void>
}
```

`handleBuild` (`quartz/cli/handlers.js`) consults the loaded config's emitters before falling through to `serve-handler`. Routes are registered **only** when `argv.serve` is set, so `quartz build` for production is untouched. This is a small, generic hook that other plugins can reuse.

### 5.4 Document context sent to the model

Per request the server builds the prompt from:

1. System prompt: role, rules for the edit format (§5.5), "never invent frontmatter fields", preserve Obsidian/wikilink/callout syntax, don't touch content outside the requested change.
2. The **raw markdown of the current file** (read from disk by slug → path via `ctx.allSlugs`/`slugifyFilePath` reverse map; path is validated to stay inside `argv.directory`).
3. Optional: titles + descriptions of linked pages from the content index (`scope: "page+linked"`).
4. **Annotations** (§4.6), if any – see "Locating annotations" below.
5. Conversation so far (trimmed to budget; oldest turns summarised). Annotations of earlier messages stay attached to those messages as text, so context is not lost between turns.

**Locating annotations in the source.** The browser can only see _rendered_ text, the AI edits _markdown_, so the server maps each annotation to a source range (`plugins/ai-chat/src/server/anchor.ts`):

1. The client sends, per annotation: `quote` (selected rendered text), `prefix` / `suffix` (≈ 40 chars of rendered text on each side), `headingId` (id of the nearest preceding `h1–h6`, matches the heading slugger already used by Quartz), `comment`, and `blockIndex` (index of the containing block element within the page content).
2. Server tries, in order: (a) exact unique match of `quote` in the source; (b) match of the quote with markdown syntax normalised away (emphasis, links `[[a|b]]`/`[t](u)`, inline code, footnotes, callout markers, HTML entities) using a mapping from normalised offsets back to source offsets, disambiguated with `prefix`/`suffix`; (c) restrict to the section under `headingId` and fuzzy-match there. First confident result wins; `confidence` is recorded.
3. If nothing matches (e.g. text produced by a transclusion, a generated table of contents, rendered math/Mermaid), the annotation is sent as `located: false` with the rendered quote, comment and heading, and the model is told to locate it using that information. Transcluded text carries its origin slug (from the `data-slug` on the transclude block) and the assistant is told it can only edit the open page.

**Prompt shape.** The document is passed unmodified inside `<document>`; annotations follow in `<annotations>` with line numbers, e.g.

```
<annotations>
  <annotation id="1" lines="12-14" located="exact">
    <selected>…rendered quote…</selected>
    <comment>Too long, make it two sentences and mention TL;DR</comment>
  </annotation>
</annotations>
```

Line numbers are computed for the exact bytes sent. No markers are written into the file at any time.

### 5.5 Edit format (how the AI proposes changes)

LLMs are unreliable at producing line-accurate unified diffs. The model is therefore asked to return **structured search/replace edits** via tool use (a single tool `propose_edits`):

```json
{
  "summary": "Shorten intro, add TL;DR",
  "edits": [
    { "find": "exact existing text (unique)", "replace": "new text" },
    { "insertAfter": "exact anchor", "text": "…" }
  ]
}
```

The **server** (not the model) turns these into a real diff (computed with the `diff` / jsdiff package – dependency approved):

1. Verify each `find` occurs **exactly once** in the current source; otherwise return an error to the model for one automatic retry, then surface "couldn't locate change" to the user.
2. Apply edits to an in-memory copy → `proposedContent`.
3. Compute a unified diff with jsdiff for display.
4. Store `proposedContent` with the proposal and return `{ proposalId, baseHash, diff, summary }` to the client.

This guarantees that what the user reviews is byte-exactly what gets written.

## 6. Data model & session handling

### 6.1 Types (shared, `plugins/ai-chat/src/server/types.ts`)

```ts
type ChatMessage = {
  id: string
  role: "user" | "assistant"
  text: string
  proposalId?: string
  annotationIds?: string[]
  ts: number
}
type Annotation = {
  id: string
  n: number
  slug: FullSlug
  quote: string
  prefix: string
  suffix: string
  headingId?: string
  blockIndex?: number
  comment: string
  status: "draft" | "sent" | "addressed" | "orphaned"
  messageId?: string
  sourceRange?: {
    startLine: number
    endLine: number
    confidence: "exact" | "normalised" | "fuzzy" | "none"
  }
}
type Proposal = {
  id: string
  slug: FullSlug
  baseHash: string
  summary: string
  diff: string
  status: "pending" | "applied" | "rejected" | "stale"
}
type Version = {
  n: number
  hash: string
  content: string
  parent: number
  ts: number
  label: string
  proposalId?: string
  kind: "original" | "ai-edit" | "restore" | "external"
}
```

### 6.2 Version store

- Keyed by file path; created lazily the first time a file is opened in a session with `v0 = original content on disk`.
- Every apply / restore appends a `Version` with the full content (docs are small; keeps rollback trivial and O(1)). Storage is capped (e.g. 50 versions / file, oldest non-original compacted to diffs).
- Mirrored to `.quartz-cache/aichat/<session>/<file>.json` (already git-ignored) so a dev-server restart does not lose the session.
- **External edits** (user edits the file in their editor) are detected by comparing the on-disk hash with the head version's hash on every request and recorded as `kind: "external"`, so rollback never silently discards user work.

### 6.3 Applying a change (`POST /__ai/apply`)

`{ slug, proposalId, baseHash }` →

1. Re-read file; if `hash(file) !== baseHash` → `409 stale`.
2. Write the proposal's stored `proposedContent` (valid because the base is unchanged).
3. Write atomically (write temp file + rename).
4. Append `Version`, respond with the new version list.
5. chokidar fires → standard rebuild → websocket `rebuild` → page reloads. Chat state survives the reload (6.4).

### 6.4 Client session store

- Module-scoped singleton in `aichat.inline.ts`, persisted to `sessionStorage` (`quartz-aichat:<sessionId>`): messages, proposals + states, open/closed state, scroll position, draft text.
- Survives SPA navigation (module scope) **and** hard reload / live-reload (sessionStorage). A new tab = new session. Closing the tab ends the session; server-side versions are garbage-collected after N hours idle or on server exit.
- **New conversation** (§4.5) deletes the current page's `messages`, `draft`, and `pending` proposals from this store and calls `POST /__ai/reset`; if the call fails (server restarting) the local reset still happens and stale server proposals are rejected anyway by the hash check. It never touches version history or applied proposals.
- Chat is scoped per page (conversation per slug) but the history drawer can list versions of every file touched in the session.

## 7. API (dev server)

| Route                              | Body → Response                                                                                                                                                                               |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET  /__ai/source?slug=`          | → `{ content, hash, path }`                                                                                                                                                                   |
| `POST /__ai/chat`                  | `{ slug, messages, annotations?: Annotation[] }` → **SSE**: `token` events (assistant text), final `proposal` event (§5.5) or `error`                                                         |
| `POST /__ai/apply`                 | `{ slug, proposalId, baseHash }` → `{ version, versions[] }` / `409`                                                                                                                          |
| `POST /__ai/reject`                | `{ proposalId }` → `{ ok }` (bookkeeping only)                                                                                                                                                |
| `POST /__ai/reset`                 | `{ slug }` → `{ discarded: proposalId[] }` – cancels any in-flight LLM call for the slug and drops its `pending` proposals (new conversation). Versions are untouched.                        |
| `GET  /__ai/versions?slug=&sid=`   | → `{path, head, versions: VersionMeta[]}` (metadata only; creates v0 on first use, records external edits)                                                                                    |
| `GET  /__ai/version?slug=&sid=&n=` | → `{n, label, kind, identical, diff}`; `diff` = what restoring would change in the file as it is now (the route is a query, not `/versions/:n`, because the dev server matches paths exactly) |
| `POST /__ai/restore`               | `{ slug, n }` → new `Version` (`kind: "restore"`)                                                                                                                                             |
| `GET  /__ai/patch?slug=`           | → unified diff v0 → head                                                                                                                                                                      |

All routes: same-origin only, reject requests whose `Origin`/`Host` isn't the dev server, JSON size limit, per-session rate limit.

## 8. Security & privacy

- **API key stays on the server**; the client never sees it. Read from the environment or a gitignored `.env.local` / `.env`. Missing key → the plugin is not wired at all (no balloon, no routes), see the M2 notes in §5.1.
- **Never shipped to production (author-only).** `serverRoutes` only exist under `--serve`. The component renders and the manifest is emitted only when the build runs with `--serve`; in a normal `quartz build` `AIChat` renders `null`, so the deployed site contains no chat code and no raw sources. There is no option to enable it in production.
- Path traversal: slug → file mapping is looked up in a server-side map built from `ctx.allSlugs`; arbitrary paths from the client are never used.
- Only files under the configured content directory (and not matching `ignorePatterns`, e.g. `private/`) can be read or written. Pages with `draft: true` / `private` frontmatter are excluded from "linked page" context unless allowed.
- Document text, selected passages and comments are sent to a third-party LLM: documented clearly in the plugin docs; a first-use consent banner is shown in the dialog.
- LLM output is rendered with the same sanitising pipeline as other content (no raw HTML injection from model answers).
- Prompt-injection: document content is wrapped as data (`<document>` delimiters) and edits are constrained to the single open file; the model has no tools beyond `propose_edits`, so injected text in a page cannot trigger file or network access.

## 9. Edge cases

- **Concurrent edits** (editor + AI): hash check → stale proposal; user is offered "regenerate on latest".
- **Ambiguous/ missing `find`** → automatic retry with the error fed back; then surfaced to the user.
- **Frontmatter edits**: allowed but flagged in the diff ("modifies frontmatter") and validated as parseable YAML (`yaml` package) before apply.
- **Rename/new file requests**: out of scope v1 – the assistant replies that it can only edit the open page.
- **Folder / tag / index pages** (generated, no source file): balloon opens in chat-only mode (discuss, no edits).
- **Transcluded content**: edits target only the page's own source; if the user asks to change transcluded text the assistant is told the origin slug and replies with instructions to open that page.
- **Large docs**: if source exceeds `maxContextTokens`, send heading outline + the sections around the annotations/headings mentioned (annotated passages are always included in full).
- **Annotations**: selection spanning several blocks/lists/table cells is allowed (quote is the concatenated text); selection inside code blocks is allowed and located like text; selecting inside the chat dialog or the sidebars is ignored; overlapping annotations are allowed and each is sent separately; a quote that occurs several times is disambiguated by prefix/suffix/heading, otherwise sent as `located: false` rather than guessing; the page changing underneath (apply, live-reload) triggers re-anchoring, failures become _orphaned_; duplicates of the same quote with different comments are kept as separate annotations.
- **Rebuild latency**: after apply, the dialog shows "rebuilding…" until the websocket `rebuild` event, then re-fetches source and marks the version live.
- **New conversation while rebuilding / after apply:** allowed; the reset is purely about chat context, the rebuild continues.
- **Offline/API errors, rate limits**: inline error message with Retry; no state corruption since nothing is written until Apply.

## 10. Testing plan

Repo uses `tsx --test` (`npm test`) with `*.test.ts` next to sources.

- `edits.test.ts` – find/replace application, uniqueness errors, diff generation, CRLF handling (repo runs on Windows).
- `versions.test.ts` – append-only history, restore-as-new-version, external-edit detection, cap/compaction.
- `routes.test.ts` – API with a fake provider: stale `409`, traversal attempts rejected, origin check.
- `anchor.test.ts` – source-range location: exact, markdown-normalised (wikilinks, emphasis, links, entities, CRLF), repeated quotes disambiguated by prefix/suffix/heading, unlocatable → `located: false`, multi-block selections, offsets/line numbers for exactly the bytes sent.
- `prompt.test.ts` – annotation block rendering and size limits; annotations of earlier turns kept as text.
- Client annotation logic (quote-selector creation and re-anchoring after DOM/content change, lifecycle draft→sent→addressed/orphaned, cleared by new conversation) is extracted into a pure module and tested on plain strings (no DOM), with the Highlight API wrapper kept thin.
- `aichat.session.test.ts` – session store persistence/serialisation (pure logic extracted from the inline script), including new-conversation reset: clears messages/draft/pending proposals, keeps applied proposals and versions, leaves other pages' conversations intact.
- `routes.test.ts` additionally: `/__ai/reset` drops pending proposals (a later apply of a discarded id → `404`), aborts an in-flight stream, leaves versions unchanged.
- Provider adapter tested with recorded fixtures (no network in CI).
- Manual: `npm run docs` flow – open a page, request a change, apply one proposal, reject another, restore, verify file on disk + live reload; light/dark, mobile viewport, keyboard-only navigation.
- `npm run check` (tsc + prettier) must pass.

## 11. Delivery plan (suggested milestones)

1. **M1 – Shell**: component, balloon, dialog (incl. new-conversation action and selection→comment→chip flow with page highlights), styles, i18n keys, layout registration; mocked responses.
2. **M2 – Server hook + read-only chat**: `serverRoutes` hook, `/__ai/source`, `/__ai/chat` streaming, Anthropic adapter, context building, annotation locating (`anchor.ts`).
3. **M3 – Proposals & diffs**: `propose_edits` tool, server-side diff, diff UI, per-proposal apply/reject with hash checks and atomic write.
4. **M4 – Versions**: version store, history drawer, restore, patch export, persistence in `.quartz-cache`.
5. **M5 – Hardening & docs** (done): security checks, edge cases, tests, `docs/plugins/AIChat.md` + `docs/features/AI chat.md`.
6. **Later (not planned)**: multi-file edits, additional providers, per-hunk apply, optional git auto-commit, one-click "rewrite this" quick actions on a selection.

## 12. Decisions

| #   | Question                            | Decision                                                                                    |
| --- | ----------------------------------- | ------------------------------------------------------------------------------------------- |
| 1   | Reader mode on deployed sites?      | **No.** Author mode (`--serve`) only.                                                       |
| 2   | Providers                           | **Anthropic only** in v1, behind a provider adapter interface so others can be added later. |
| 3   | Auto-commit applied changes to git? | **No.** Git is left to the user; the in-session version history is the safety net.          |
| 4   | New dependency `diff` (jsdiff)?     | **Yes**, approved.                                                                          |
| 5   | Granularity of apply/reject         | **Per proposal** (all-or-nothing); no per-hunk controls in v1.                              |
