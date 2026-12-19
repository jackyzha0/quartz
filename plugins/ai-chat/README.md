# AI Chat (Quartz plugin)

A floating chat balloon on every page. Discuss the current page with an AI model, select text and attach comments to it, and (in later milestones) review AI-proposed edits as diffs.

**Author mode only:** the chat exists only while you run `npx quartz build --serve`. A normal `quartz build` renders nothing and ships no chat code.

Status and design: see [`spec/ai-chat.md`](spec/ai-chat.md).

## 1. Get an API key

The chat calls the Anthropic API, which needs an **API key**. A Claude subscription (Pro/Max) or the login token stored by Claude Code (`claudeAiOauth.accessToken`) is **not** an API key and is rejected.

1. Sign in to the Claude Console: <https://platform.claude.com>
2. Add credits under **Billing** (a new account cannot make requests until it has some). API usage is billed separately from any Claude subscription.
3. Go to **Settings → API keys** and choose **Create key**.
4. Copy the key right away. It is shown only once and starts with `sk-ant-api…`.

## 2. Store the key in a gitignored `.env`

Create a file named `.env` in the **project root**, the folder that contains `quartz.config.yaml` and `package.json`, and from which you run `npx quartz`:

```
C:\dev\quartz\
├── .env              ← create this
├── quartz.config.yaml
├── package.json
└── plugins\ai-chat\
```

Content:

```
ANTHROPIC_API_KEY=sk-ant-api...
```

- `.env` and `.env.local` are listed in the repository's `.gitignore`, so they are not committed. Check with `git check-ignore -v .env`.
- Lookup order: a real environment variable, then `.env.local`, then `.env`.
- The key is looked up when the server starts and when pages are built. After adding or changing it, restart `quartz build --serve`.
- A Claude subscription token is not an API key (see above).
- The key stays on the server. It is never sent to the browser.
- Quoted values and `#` comments are supported: `ANTHROPIC_API_KEY="sk-ant-..."`.

Alternatively, set it for one shell session only:

```powershell
$env:ANTHROPIC_API_KEY = "sk-ant-api..."   # PowerShell
```

```bash
export ANTHROPIC_API_KEY=sk-ant-api...      # Git Bash
```

## 3. Run it

```bash
npx quartz build --serve
```

Open <http://localhost:8080> and click the balloon at the bottom-right. `content/` must contain at least one `.md` file (or pass `--directory path/to/notes`). If port 8080 is busy: `--port 8099 --wsPort 3099`.

Without a key the plugin is **not wired at all**: no balloon is rendered and no `/__ai/*` routes exist. The server log says `[ai-chat] disabled: no ANTHROPIC_API_KEY found …`. The key is checked when the server starts and when pages are built, so after adding it restart `quartz build --serve`.

## Options

Set them under the plugin entry in `quartz.config.yaml`:

```yaml
plugins:
  - source: ./plugins/ai-chat
    enabled: true
    options:
      model: claude-sonnet-5-5 # model used for answers
      apiKeyEnv: ANTHROPIC_API_KEY # name of the variable holding the key
      maxContextTokens: 60000 # long pages are cut to headings + annotated passages
      maxTokens: 4096 # maximum length of one answer
      scope: page # page | page+linked (also titles and summaries of linked pages)
    layout:
      position: afterBody
      priority: 90
```

## Changing the page

Ask for a change ("shorten the intro", or select text and comment on it). The assistant replies with a **proposed change**: a diff against the file on disk, with the changed words highlighted. Nothing is written until you press **Apply**. **Reject** discards it, and "Retry with same comments" puts your comments back in the input.

- The expand button (⤢) on a proposal opens it in a full-screen review with the whole diff and the same Apply / Reject buttons. `Esc` or × closes it.
- Apply writes the markdown file in your content folder; Quartz rebuilds and the page reloads.
- If the file changed after the proposal was made (for example you edited it in your editor), the proposal is marked **Out of date** and is not applied; use "Regenerate on the latest version".
- Every applied change is a version. See "History and rollback" below; git remains the long-term safety net.
- Generated pages (tag, folder pages) can be discussed but not changed.

## History and rollback

The ⟲ button in the dialog header opens the **version history** of the page for this browser session:

- `v0 (original)` is the page as it was when you first used the chat on it. Each applied change is a new version (with what you asked for), and so is each restore. An edit you make yourself in your editor is recorded as an **external edit**, so a rollback never throws your own work away.
- Select a version to see what restoring it would change, then **Restore this version**. A restore is a new version too (`v5 – restore of v2`), so you can undo it the same way. Nothing is ever deleted from the history, except that only the latest 200 versions of a file are kept.
- **Download patch** saves everything changed in this session as one unified diff. Apply it from the project root with `git apply aichat-session.patch` (paths are relative to the folder where you run `quartz`).
- The history is kept per browser tab and stored in `.quartz-cache/aichat/` (gitignored), so it survives restarting the server. It is removed after 24 hours without use. A new tab starts a new history.

## Privacy and security

The text of the current page, the passages you select and your comments are sent to the Anthropic API (with `scope: page+linked`, also titles and short summaries of linked pages). The chat shows this once and waits for you to accept before the first message. Do not use it on pages that must not leave your machine.

- The chat only exists under `quartz build --serve`: a production build contains no chat code at all.
- The API key stays on the server. The routes answer only to requests from the page's own origin and only for `localhost` (or your `--remoteDevHost`), so other websites and other devices on your network cannot use your key.
- Only the open page can be read and changed, and only inside the content folder. Nothing is written without your **Apply**.
- Answers are shown as formatted text built without HTML: markup in an answer (or in a page) is displayed, never executed.

## Developing the plugin

```bash
cd plugins/ai-chat
npm install          # restores tsup/tsx (quartz plugin add prunes dev dependencies)
npm run typecheck
npm test
npm run build        # Quartz loads dist/: rebuild, then restart the server
npm run check        # typecheck + tests + build + smoke test of the built bundle
```

## Troubleshooting

| Symptom                                      | Cause / fix                                                                                                                  |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Balloon missing, log says "ai-chat disabled" | No key found. Check the file name (`.env`, not `.env.txt`), its location (project root) and the variable name, then restart. |
| `401` / "invalid x-api-key"                  | Not an API key (for example the Claude Code login token), or the key was revoked. Create a new one in the Console.           |
| Billing / credit balance error               | Add credits in the Console under **Billing**.                                                                                |
| Balloon missing                              | Run with `--serve` (a normal build never shows it) and make sure the plugin is `enabled: true`.                              |
| "host not allowed" (403)                     | You opened the site by an IP address or another name. Use `localhost`, or start Quartz with `--remoteDevHost <name>`.        |
| The chat will not let me type                | Accept the notice at the bottom of the dialog first.                                                                         |
| Plugin changes have no effect                | Run `npm run build` in `plugins/ai-chat` and restart the server.                                                             |
| "ai-chat was skipped: failed to initialise"  | The built `dist/` does not load. Run `npm run check` in `plugins/ai-chat`; its smoke test shows the error.                   |
