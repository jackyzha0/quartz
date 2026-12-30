---
"@jackyzha0/quartz": patch
---

Watch mode no longer loses changes that arrive while Quartz is rebuilding. Before, a page whose file changed during a rebuild could stay out of date, or a new page missing, until the file changed again or Quartz was restarted.
