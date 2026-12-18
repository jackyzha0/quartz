---
"@jackyzha0/quartz": minor
---

Code is highlighted the way Obsidian highlights it: syntax highlighting 2.0 uses [Opal](https://github.com/quartz-community/opal) by default, with Obsidian's tokens and code colours, so an Obsidian theme colours code as it does in Obsidian, and highlighting is several times faster. Titles, line numbers and highlighted lines and words work as before. The default configuration and the templates set `engine: opal`; to keep Shiki and its themes, set `engine: shiki` in the plugin's options (with `theme` and `keepBackground` as before).

Also updates Obsidian Flavored Markdown, built with remark-obsidian 2.3.0 and rehype-obsidian 1.6.2.
