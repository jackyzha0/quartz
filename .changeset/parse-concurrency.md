---
"@jackyzha0/quartz": patch
---

`quartz build --concurrency` now shares the files out over all its threads. Files went to workers in fixed batches of 128, so on a site with fewer files than that one worker parsed everything while the others only started up, and a higher `--concurrency` made the build slower. Quartz also no longer starts more threads than there are CPU cores or files.
