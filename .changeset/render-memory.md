---
"@jackyzha0/quartz": patch
---

Rendering in worker threads uses less memory: without `--concurrency`, Quartz starts at most 8 threads (a 3,000-page site peaked at 4.8 GB instead of 6.3 GB on 16 cores, in the same time), and a thread drops a page's content once the page is written.
