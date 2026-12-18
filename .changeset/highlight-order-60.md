---
"@jackyzha0/quartz": patch
---

Syntax highlighting runs at order 60 in the default configuration and the templates (was 20), after Obsidian Flavored Markdown, Bases and the table of contents, so they no longer process every highlighted token: a code-heavy site builds with about 12% less CPU. Sites that keep `order: 20` build as before.
