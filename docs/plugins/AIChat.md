---
title: AIChat
description: Chat balloon to discuss and edit the current page with an AI model while you write (dev server only).
tags:
  - plugin/component
  - plugin/emitter
enabled: false
required: false
---

A floating chat balloon on every page. Ask the AI about the page you are looking at, select text and attach comments to it, and review the changes it proposes as diffs before anything is written to your notes.

It is an **author tool**: it only exists while you run `npx quartz build --serve`. A normal `quartz build` neither renders the chat nor bundles its scripts and styles, so a deployed site contains no chat code and no raw markdown.

> [!note]
> For information on how to add, remove or configure plugins, see the [[configuration#Plugins|Configuration]] page.

See [[AI chat]] for how to use it, what it sends to the provider and how history and rollback work.

## Setup

1. Add the plugin (a local plugin in this repository):

   ```bash
   npx quartz plugin add ./plugins/ai-chat
   ```

2. Create an API key in the [Claude Console](https://platform.claude.com) (a Claude subscription or the Claude Code login token is **not** an API key) and put it in a gitignored `.env` file in the project root:

   ```text title=".env"
   ANTHROPIC_API_KEY=sk-ant-api...
   ```

3. Run `npx quartz build --serve` and open the site.

Without a key the plugin does nothing: no balloon, no routes. The server log says why. The key is read when the server starts, so restart after adding it.

## Configuration

```yaml title="quartz.config.yaml"
plugins:
  - source: ./plugins/ai-chat
    enabled: true
    options:
      model: claude-sonnet-5-5
      apiKeyEnv: ANTHROPIC_API_KEY
      scope: page
      maxContextTokens: 60000
      maxTokens: 4096
    layout:
      position: afterBody
      priority: 90
```

| Option             | Default             | Description                                                                                                                                                                   |
| ------------------ | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider`         | `anthropic`         | The AI provider. Only Anthropic is supported.                                                                                                                                 |
| `model`            | `claude-sonnet-5-5` | The model that answers.                                                                                                                                                       |
| `apiKeyEnv`        | `ANTHROPIC_API_KEY` | Name of the environment variable (or `.env` entry) that holds the key. The key never reaches the browser.                                                                     |
| `scope`            | `page`              | `page`: the model sees the open page. `page+linked`: also titles and short summaries of pages it links to or is linked from (never their full text, never unpublished pages). |
| `maxContextTokens` | `60000`             | Above this size a long page is cut to its headings plus the passages you annotated.                                                                                           |
| `maxTokens`        | `4096`              | Maximum length of one answer.                                                                                                                                                 |

The key is looked up in the process environment, then in `.env.local` and `.env` in the folder you run `quartz` from. `ANTHROPIC_BASE_URL` (same places) points the calls at a proxy or gateway.

## Security

- The API key stays on the server.
- The routes (`/__ai/*`) exist only under `--serve`, answer only requests from the page's own origin, and only for `localhost` (or your `--remoteDevHost`), so another website or a device on your network cannot use your session or key.
- The browser never sends a file path. A page is looked up in the server's own list of published pages, and only files inside the content folder can be read or written.
- Nothing is written until you press **Apply**, and only if the file is unchanged since the proposal was made.
- The model has one tool (`propose_edits`) and can only edit the open page. Text in your pages is passed as data, so instructions hidden in a page cannot make it read or write anything else.

## API

- Category: Component and Emitter (the emitter registers the dev-server routes and emits no files)
- Component name: `AIChat`
- Layout default: `afterBody`, priority 90
- Source: `plugins/ai-chat/` in this repository (see its `README.md` and `spec/ai-chat.md`)
