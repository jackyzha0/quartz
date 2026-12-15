---
"@jackyzha0/quartz": patch
---

Smaller sites now parse in worker threads too: without `--concurrency`, Quartz starts one thread per 10 files, up to 8, and parses sites with fewer than 25 files in the main thread. It used one thread per 128 files, up to 4, so a site with fewer than 192 files parsed on one thread. The 122-page docs now build in 5.2 s instead of 6.9 s.
