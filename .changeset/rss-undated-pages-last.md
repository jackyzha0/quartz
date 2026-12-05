---
"@jackyzha0/quartz": patch
---

The RSS feed lists your most recent notes again on sites with folder or tag pages. Pages without a date, such as generated folder and tag pages, used to count as published at build time and could take every one of the feed's `rssLimit` places (10 by default). They now come after dated pages.
