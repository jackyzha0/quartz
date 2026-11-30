---
"@jackyzha0/quartz": patch
---

`npx quartz build --serve --baseDir <path>` gives pages the base path `<path>`, so links that the explorer, graph and search build in the browser stay under it instead of pointing at the server root, which returned 404. The 404 page's styles and home link are served under it too.
