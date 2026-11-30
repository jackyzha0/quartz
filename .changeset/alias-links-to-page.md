---
"@jackyzha0/quartz": patch
---

Links resolve against pages before aliases, as in Obsidian, where aliases aren't link targets: `[[upgrading]]` reaches the note `getting-started/upgrading.md` even when another address `upgrading` is an alias, and a note named like an alias wins over it. A link that only an alias matches now goes straight to the page with the alias, so its `#anchor` works (the alias's redirect page dropped it), and backlinks and the graph count it as a link to that page. Aliases are read before the build, like permalinks, so large sites built with worker threads resolve every alias. Redirect pages Quartz writes for `slugs.stripDiacritics` keep the `#anchor` of the address they redirect from.
