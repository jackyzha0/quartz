---
"@jackyzha0/quartz": patch
---

Faster rebuilds in watch mode: a tag or folder page's body is only rendered for a transclusion when one reads it, instead of every virtual page's body on every rebuild (a 1,000-note site: about 2.3 → 1.8 s per edit).
