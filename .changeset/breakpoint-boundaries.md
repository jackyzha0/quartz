---
"@jackyzha0/quartz": patch
---

At exactly 1200px wide, the page no longer mixes the tablet and desktop layouts (the tablet grid with the right sidebar as a desktop column), and at exactly 800px only the mobile layout applies (#2766). The layout queries shared their boundary widths: now mobile is up to 800px, tablet from 801px up to 1200px, and desktop from 1201px.
