---
"@jackyzha0/quartz": patch
---

Pages without a description (pages made from a `.base` or `.canvas` file, tag pages without a note) no longer get the placeholder "No description provided" as their meta, Open Graph and Twitter description: the tags are left out, so search engines write a snippet from the page, and `og:image:alt` uses the title.
