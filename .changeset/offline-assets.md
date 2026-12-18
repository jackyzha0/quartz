---
"@jackyzha0/quartz": minor
---

Offline builds (`--offline`) work without a network: Google Fonts are self-hosted, and stylesheets and scripts pages load from a CDN (KaTeX's styles and fonts, the graph's d3 and pixi.js, …), also those scripts insert at runtime, are bundled into `static/offline/`. Offline builds have no analytics, and set `window.quartzOffline` for plugins.
