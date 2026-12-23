---
"@jackyzha0/quartz": patch
---

Stop `quartz build --serve` from watching `node_modules`, which made the dev server crash with EMFILE on a small site.
