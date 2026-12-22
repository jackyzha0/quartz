---
"@jackyzha0/quartz": minor
---

Code is highlighted several times faster: syntax highlighting 3.0 highlights with [Fire Opal](https://github.com/quartz-community/fire-opal), which runs Shiki's grammars and gives Shiki's theme colours (GitHub light and dark by default; `theme` and `keepBackground` work as before). With an Obsidian theme (Quartz Themes), code takes the theme's `--code-*` colours, as in Obsidian. Shiki `transformers` are ignored, with a warning, and so are the `engine` and `tokens` options of syntax highlighting 2.x.

Also updates Obsidian Flavored Markdown to 2.6.
