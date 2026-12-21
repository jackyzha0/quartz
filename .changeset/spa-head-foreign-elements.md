---
"@jackyzha0/quartz": patch
---

SPA navigation no longer removes elements that a browser extension or another script added to the page's `<head>`: only the head elements Quartz rendered are replaced (#2770).
