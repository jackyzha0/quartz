---
"@jackyzha0/quartz": patch
---

Builds of the same content give the same pages again: the content folder's files were read in a different order on each build (globby reads folders concurrently), so backlinks came out in a different order, and a base view with a `limit` and no sort could list different notes, which also changed whose backlinks showed the base. Quartz now sorts the files it finds.
