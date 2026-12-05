---
"@jackyzha0/quartz": patch
---

More plugin updates:

- canvas-page 1.2.0: `enableInteraction` applies to embedded canvases and popover previews, and a word after `|` sets it for one embed (`![[board.canvas|static]]`, `|interactive`); a canvas page can always be panned and zoomed. Opening the canvas page's sidebar narrows the canvas instead of pushing it off the screen. Text nodes no longer show a blank line between paragraphs. (obsidian-plugin-excalidraw 1.2.0, used by the obsidian and ttrpg templates, works the same way for drawings, and `enableInteraction: false` now works.)
- obsidian-flavored-markdown 2.5.6: `.avif` images embed as images, and folded callouts open in the search preview and in popovers.
- graph 1.0.11: the graph keeps its colours in browsers that block reading canvas data (hardened Firefox).
- comments 1.1.0: the new `optIn` option shows comments only on pages with `comments: true`, and `property` reads another frontmatter key.
- description 1.0.4: words in raw HTML tables and around `<br>` no longer run together in search and descriptions.
