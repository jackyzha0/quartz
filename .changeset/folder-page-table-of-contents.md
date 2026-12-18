---
"@jackyzha0/quartz": patch
---

Folder and tag pages show the table of contents of their index note (`folder/index.md`): the default layout now leaves out only graph and backlinks on these pages instead of clearing the right sidebar. Existing sites get it by replacing `positions: { right: [] }` under `layout.byPageType.folder` (and `tag`) with `graph` and `backlinks` in that page type's `exclude` list.
