---
"@jackyzha0/quartz": minor
---

A `popover` event fires on `document` when a popover preview is added to the page, with the preview in `detail.element`, so plugins can set up their scripts inside previews. The capability check knows that it, `prenav` and `window.quartzPrefetch` only exist with popovers, SPA navigation and prefetching on, and not in an offline build.
