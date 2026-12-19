---
"@jackyzha0/quartz": patch
---

Popovers nest again, as in Obsidian Publish: hovering an internal link inside a preview opens that page's preview, and the preview it is in stays open while the pointer is in either. Moving back into the parent closes the nested one; leaving all of them closes them all. Nested previews fire the `popover` event too.
