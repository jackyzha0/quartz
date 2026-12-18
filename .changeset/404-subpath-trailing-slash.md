---
"@jackyzha0/quartz": patch
---

Ensure the 404 page's home link includes a trailing slash on subpath `baseUrl` builds (e.g. `/docs/` instead of `/docs`), matching `--serve --baseDir` and preventing relative URLs on the homepage from resolving against `/`.
