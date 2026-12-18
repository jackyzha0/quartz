---
"@jackyzha0/quartz": minor
---

The layout report (`quartz build --verbose`) knows which slots each page frame renders, also a plugin's (`PageFrame.slots`): for each page type it lists the slots its frame doesn't render and the components placed there, which those pages don't show (e.g. canvas pages show only the left sidebar). A plugin frame that doesn't declare its slots is reported as such, instead of as rendering every slot.
