---
"@jackyzha0/quartz": patch
---

Builds are a little faster: Quartz keeps the compiled code of the build, its plugins and its worker threads in Node's compile cache, so later builds don't compile them again. Set `NODE_DISABLE_COMPILE_CACHE=1` to turn it off, or `NODE_COMPILE_CACHE` to choose where it is kept.
