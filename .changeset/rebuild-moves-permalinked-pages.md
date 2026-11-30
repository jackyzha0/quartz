---
"@jackyzha0/quartz": patch
---

Under `npx quartz build --serve`, changing, adding or removing a note's `permalink` or `aliases` moves the page on the next rebuild: the page is published at its new address, its old address is removed, and links in other pages point to the new address. Before, the page moved only when its file was saved again, and other pages kept the old address until the server restarted.
