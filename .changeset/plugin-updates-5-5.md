---
"@jackyzha0/quartz": patch
---

Plugin updates:

- og-image 1.3.0: social images are generated several at a time (about 3.5× faster on large sites), and the new `imageFormat: jpeg` option writes JPEG images for sites shared where WebP isn't accepted.
- alias-redirects 1.0.7: an alias too long for a file name is skipped with a warning instead of stopping all redirects. While serving, neither og-image nor alias-redirects writes files for notes your filters don't publish any more.
- explorer 1.2.6: the mobile explorer no longer flashes open on page load, and the folder holding the current page opens also when the page has a `permalink` outside that folder.
- note-properties 1.3.0: long tags wrap inside their pill as in Obsidian instead of widening the page, and the new `maxValueHeight` option (lines, such as `2`, or a CSS length) makes taller property values scroll inside their row.
- tag-page 1.1.0 and folder-page 1.1.6: a note at `content/tags/<tag>.md` gives the page of a nested tag (`tags/project/alpha.md` for `#project/alpha`) its text, also when the tag has child tags; such notes no longer get folder pages.
- obsidian-flavored-markdown 2.5.5: embedded SVG files render as `<img>`, as in Obsidian, so they're no longer drawn on a white box in dark mode.
