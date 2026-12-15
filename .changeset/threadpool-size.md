---
"@jackyzha0/quartz": patch
---

Social images are made faster: Quartz sizes Node's thread pool, which runs sharp's image work, to the number of CPU cores (at least 4, libuv's default) instead of 4. Set `UV_THREADPOOL_SIZE` yourself to choose another size.
