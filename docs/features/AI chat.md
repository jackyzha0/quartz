---
title: AI chat
tags:
  - feature/component
---

While you run `npx quartz build --serve`, every page has a chat balloon at the bottom right. It lets you discuss the page with an AI model and change it with reviewable edits. It is provided by the [[AIChat]] plugin; setup (an API key in a `.env` file) is described there.

> [!warning]
> When you send a message, the text of the page, the passages you selected and your comments are sent to the Anthropic API. The chat asks you to confirm this the first time. Do not use it on pages that must not leave your machine.

## Talk about the page

Open the balloon and ask a question ("What is the weakest section?") or request a change ("Shorten the introduction"). Answers stream in and are shown as formatted text. **New conversation** (＋) clears the chat and its comments for this page. Applied changes and the history are kept.

If a request fails (rate limit, network), the error stays in the conversation with a **Retry** button.

## Comment on selected text

Select text on the page and press **Comment**, type what should change and add it. The passage is highlighted on the page and appears as a chip above the message box. The AI receives the whole page plus your comments and concentrates on the passages you marked. It may also change related places for consistency (a summary, a repeated statement), and says so.

Text that a page transcludes from another page can be commented on, but it can only be changed on the page it comes from. The AI tells you which page to open.

## Review a change

A change is never applied silently. The AI answers with a **proposed change**: a diff against the markdown file on disk, with the changed words highlighted.

- **Apply** writes the file, Quartz rebuilds and the page reloads. Apply is all or nothing; to change only part of a proposal, ask the AI to adjust it.
- **Reject** discards it. **Retry with same comments** puts your comments back in the message box.
- The expand button (⤢) opens the diff full-screen.
- If the file changed after the proposal was made, for example because you edited it in your editor, the proposal is marked **Out of date** and is never applied. **Regenerate on the latest version** asks the AI to redo it.
- A change to the frontmatter is flagged and must stay valid YAML.

## History and rollback

The ⟲ button opens the version history of the page for this browser session:

- `v0 (original)` is the page as it was when you first used the chat on it.
- Every applied change and every restore is a new version, with what you asked for. An edit you made yourself is recorded as an **external edit**, so rolling back never discards your own work.
- Select a version to see what restoring it would change, then **Restore this version**. A restore is a new version too, so it can be undone the same way.
- **Download patch** saves all changes of the session as one unified diff. From the folder where you run `quartz`: `git apply aichat-session.patch`.

The history belongs to the browser tab and is stored in `.quartz-cache/aichat/` (gitignored). It survives restarting the server and is removed after 24 hours without use. Git remains your long-term safety net: the chat never commits anything.

## Limits

- Only the open page can be changed: no renaming, no new files, no changes to other pages.
- Generated pages (tag and folder listings) can be discussed but not changed.
- Pages are read and written as markdown. The assistant keeps Obsidian syntax (wikilinks, callouts, embeds) as it is.

## Keyboard

| Keys               | Action                                                      |
| ------------------ | ----------------------------------------------------------- |
| `Esc`              | Close the full-screen review, history, popover, or the chat |
| `Ctrl/Cmd+Enter`   | Send the message                                            |
| `Ctrl/Cmd+Shift+O` | New conversation                                            |
| `Ctrl/Cmd+Alt+M`   | Comment on the selected text                                |
