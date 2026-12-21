---
title: "SPA Routing"
tags:
  - feature
---

Single-page-app style rendering. This prevents flashes of unstyled content and improves the smoothness of Quartz.

Under the hood, this is done by hijacking page navigations and instead fetching the HTML via a `GET` request and then diffing and selectively replacing parts of the page using [morphdom](https://github.com/patrick-steele-idem/morphdom). This allows us to change the content of the page without fully refreshing the page, reducing the amount of content that the browser needs to load.

## Configuration

- Disable SPA Routing: set the `enableSPA` field of the [[configuration]] in `quartz.config.yaml` to be `false`.
- Exclude a single link: add `data-router-ignore` to it in HTML; it is followed with a normal page load. Links with `target="_blank"` and links to other sites are never handled by the router. `data-router-noscroll` keeps the scroll position when the link is followed.

Pages are fetched ahead of a click by [[prefetching]], which the router uses to show them at once; the fetched pages are also reused by [[popover previews]].

Back and Forward return to where you were on each page: the router keeps each history entry's scroll position and restores it after the page is swapped in, and a reload keeps it too. Links to a heading on the same page add a history entry and only scroll, so Back returns to where you clicked.

Redirects are followed: when a link is redirected (for example `folder` → `folder/` on static hosts, or an alias page to its canonical page), the address bar shows the final URL and relative links on the new page resolve against it.

The `<head>` is swapped too: the elements Quartz rendered for the previous page are replaced with the new page's, except those marked `data-persist`. Elements added to the `<head>` after the page loaded, for example by a browser extension, stay.

## Scripting across navigation

Pages change without a full reload, so run setup on the `nav` event, not `DOMContentLoaded` (which fires once).

- **`nav`** — after each page change, and on first load. `detail.added` lists the new elements, so you set up only those; `detail.url` is the new slug. (`prenav` fires first.)
- **`addCleanup(fn)`** — runs `fn` before the next page change.
- **Listeners** — one on `document` keeps working on its own, so skip `addCleanup`. Bind on an inner element only if you must, then clean it up.
- **`data-persist`** — keeps a node untouched instead of replacing it. Use it for DOM you add that isn't in the page's HTML. **LEGACY** - this is a hold over from `micromorph`, so it's best not to rely on it.
- **`quartzMorph(target, source, { key })`** — updates `target` to match `source` in place instead of wiping and rebuilding, so unchanged nodes keep their scroll, focus, and listeners. `key` identifies matching elements (typically `id`).
