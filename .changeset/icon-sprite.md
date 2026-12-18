---
"@jackyzha0/quartz": minor
---

Components can serve their icons from one shared, cached file instead of inlining them in every page: a component declares the drawings in `Component.icons` and marks each `<svg>` with `data-icon`. With Darkmode, Reader Mode and Graph doing so, a note page is about 22% smaller gzipped.
