---
"@jackyzha0/quartz": patch
---

A config that uses `extends` and lists a plugin more than once now gets one instance per entry, as a full config does (two Recent Notes lists with different titles and places). Before, the entries were silently merged into one and only the last one showed. The first entry still changes the base entry; across `extends` files nothing changes. The layout docs show how to place several instances, including instances with their own `filter` from `quartz.ts`.
