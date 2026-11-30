---
title: CrawlLinks
description: Built-in link resolution (formerly the crawl-links plugin). Configured under configuration.links.
aliases:
  - links
  - crawl-links
tags:
  - plugin/transformer
  - built-in
image:
enabled: true
required: true
---

Link processing is [[built-in processing|built into Quartz]] (it used to be the `crawl-links` plugin). It rewrites links and embedded resources (images, videos, SVG embeds, …) so they point to the right place from any page, adds the `internal` / `external` / `alias` / `broken` classes, and records each page's outgoing links in `file.data.links` — used by [[features/backlinks|backlinks]], the [[graph view]], the content index and the `has-backlinks` layout condition. See [[Obsidian compatibility]] for more information.

Configure it under `configuration.links` in `quartz.config.yaml`:

```yaml title="quartz.config.yaml"
configuration:
  links:
    markdownLinkResolution: shortest
```

Options:

- `markdownLinkResolution`: how link targets (in wikilinks and Markdown links) are read: `"shortest"` (default; the `crawl-links` plugin defaulted to `"absolute"`), `"absolute"` or `"relative"`.
  - `shortest`: as Obsidian resolves links, whatever its "New link format" setting. A target (`note`, `folder/note`) matches every page whose path ends with it, case-insensitively. With one match, the link goes there. With several, it goes to the page whose path is exactly the target, else to a page in the linking note's folder or below it, else to any other; among those, the page with the shortest path wins (Quartz breaks a tie alphabetically; Obsidian by its own file order). A target starting with `./` or `../` is a path from the linking note's folder, and one starting with `/` a path from the root of the content folder.
  - `absolute`: a target is a path from the root of the content folder, as Obsidian writes links with "Absolute path in vault". A bare name only reaches a note at the root.
  - `relative`: a target is a path from the linking note's folder, as Obsidian writes links with "Relative path to file".

  Obsidian's "New link format" setting only decides how Obsidian _writes_ new links; it reads every link the same way, as `shortest` does. Keep `shortest` unless all links in your notes are full paths (`absolute`) or relative paths (`relative`). Under every setting, a target starting with `./` or `../` is a path from the linking note's folder.

- `prettyLinks`: If `true` (default), simplifies links by removing folder paths, making them more user friendly (e.g. `folder/deeply/nested/note` becomes `note`).
- `openLinksInNewTab`: If `true`, configures external links to open in a new tab. Defaults to `false`.
- `lazyLoad`: If `true`, adds lazy loading to resource elements (`img`, `video`, etc.) to improve page load performance. Defaults to `false`.
- `externalLinkIcon`: Adds an icon next to external links when `true` (default) to visually distinguishing them from internal links.
- `disableBrokenWikilinks`: If `true`, internal links whose resolved slug is not present in the site (i.e. no matching file under `markdownLinkResolution`) gain an additional `broken` CSS class alongside `internal`, so they can be styled distinctly. Defaults to `true`, as Obsidian marks unresolved links. Applies to both wikilinks and regular Markdown links, since both are indistinguishable `<a>` elements by the time links are processed. Only targets Quartz can check are marked: pages, and files of the types a vault holds (images, audio, video, PDFs, canvases, bases) that the content doesn't have. Links to other files, which Quartz or a plugin may emit (`index.xml`, `sitemap.xml`, `robots.txt`, anything under `static/`), are never marked. Links to pages that a filter removes (e.g. [[RemoveDrafts|drafts]] or pages without `publish: true` under [[ExplicitPublish]]) are marked `broken` too, since they 404; they also get `data-filtered="<filter name>"`. A folder link stays unbroken when only the folder's `index.md` is removed, because the folder still gets a generated folder page.
- `enabled`: set to `false` to turn link processing off (not recommended — links break on nested pages and backlinks/graph are empty).
- `order`: position among transformers. Defaults to `60`, after the Markdown flavour plugins (e.g. [[ObsidianFlavoredMarkdown]] at `40`) that turn wikilinks into links.

> [!note]
> An existing `@quartz-community/crawl-links` entry in `quartz.config.yaml` is applied to `configuration.links` automatically. Run `npx quartz plugin doctor --fix` to move it.

## API

- Category: Transformer (built-in)
- Source: [`quartz/plugins/builtins/links.ts`](https://github.com/jackyzha0/quartz/blob/v5/quartz/plugins/builtins/links.ts)
- Can be replaced by a plugin that declares `quartz.capabilities.provides.data: ["links"]` (see [[built-in processing#Replacing a built-in]]).
