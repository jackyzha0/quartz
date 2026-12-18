---
"@jackyzha0/quartz": minor
---

Larger sites build much faster: the HTML pages (and the bodies of virtual pages such as bases and canvases) are rendered in worker threads, the same threads that parsed the content. Each thread gets the parsed site in shared memory and decodes a page only when it needs it. On a 1,220-page test site, rendering took 14.6 s instead of 23.6 s, and parsing gets faster too (smaller batches, and Node's compile cache now kept in `quartz/.quartz-cache/`, where it survives between builds). Sites under about 300 pages, and builds with `--concurrency 1`, render in the main thread as before.
