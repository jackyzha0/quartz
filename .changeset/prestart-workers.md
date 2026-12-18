---
"@jackyzha0/quartz": patch
---

Builds start their worker threads earlier: the CLI starts them while the main thread is still loading the configuration and plugins, instead of after. Each worker needs about 0.6 s to load them, so builds that use worker threads finish 0.3–0.6 s sooner (the docs: 4.2 s → 3.9 s).
