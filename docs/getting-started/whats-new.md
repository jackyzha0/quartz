---
title: "What's New in Quartz 5"
aliases:
  - "changelog"
  - "v5"
---

Quartz 5 is a ground-up rearchitecture of Quartz focused on extensibility, performance, and Obsidian compatibility. If you're coming from v4, see [[migrating|Migrating to Quartz 5]] for the upgrade path.

## New in 5.6

Upgrading from 5.5? See [[getting-started/upgrading#Upgrading from 5.5 to 5.6|Upgrading from 5.5 to 5.6]].

- **Faster code highlighting, in Obsidian's colours with an Obsidian theme** — [[SyntaxHighlighting]] 3.0 highlights with [Fire Opal](https://github.com/quartz-community/fire-opal): Shiki's grammars and theme colours, several times faster. With an Obsidian theme, code takes the theme's code colours, as in Obsidian, and code blocks and inline code read Obsidian's code variables (`--code-background`, `--code-border-color`, `--code-border-width`, `--code-radius`, `--code-size`), so a CSS snippet that sets them restyles code as in Obsidian.
- **Fonts no longer shift the page** — each web font gets a metric-adjusted local fallback font (Arial, Times New Roman or Courier New, sized to the web font), so text no longer reflows when the web font finishes loading; with an Obsidian theme, so do the theme's embedded fonts ([[ThemesCore]] 3.4). `fontOrigin: local` is unchanged.
- **Faster builds** — pages are rendered in the same worker threads that parse the content (a 1,220-page site: rendering 23.6 s → 14.6 s), smaller sites parse in worker threads too, the threads start while the configuration loads, Node's compile cache is kept between builds, and social images use every CPU core. Highlighting now runs after the other Markdown plugins (order 60), about 12% less CPU on code-heavy sites. In watch mode, a rebuild no longer renders every tag and folder page's body (about 20% faster). Large sites also use less memory: at most 8 threads without `--concurrency`.
- **Sites that work opened from disk** — `npx quartz build --offline` builds a site that works from `file://`, without a server or a network: links point to `.html` files, the search index loads without `fetch()`, and fonts, KaTeX, the graph's libraries and Mermaid's renderer are bundled. SPA navigation, popovers, prefetching and analytics are off. See [[cli/build#Offline sites|Offline sites]].
- **Smaller pages** — the [[Darkmode]], [[ReaderMode]] and [[Graph]] icons are minified and served from one shared, cached file (`static/icons-<hash>.svg`) instead of being repeated in every page: a note page is about a third smaller gzipped. Plugins can do the same for their icons: see [[creating components#Icons|Icons]].
- **Table of contents on folder and tag pages** — a folder's `index.md` or a tag's `tags/<tag>/index.md` shows its [[TableOfContents|table of contents]] on the folder or tag page. Sites with their own layout configuration need a small edit: see [[getting-started/upgrading#Upgrading from 5.5 to 5.6|Upgrading from 5.5 to 5.6]].
- **Graph** — switching between light and dark mode recolours the graph instead of drawing it again, so it keeps its zoom and layout; the canvas follows the window's size; labels honour `opacityScale` from the start; tag pages stay out of the graph with `showTags: false`; and self-hosted copies of d3 and PixiJS are used when present. See [[Graph]].
- **Popover previews** — previews nest, as in Obsidian Publish: a link inside a preview opens a preview of its own. Content inside a preview is now set up as on the page: Mermaid diagrams, foldable callouts, headings and lists, task states, canvases and Excalidraw drawings, Leaflet and TTRPG maps, code copy buttons, Bases tabs and sorting, and the properties view. A preview of a `.base` page shows the base. Plugin authors: Quartz fires a `"popover"` event for each preview ([[creating components#Scripts and Interactivity|Scripts and Interactivity]]).
- **Layout report** — `npx quartz build --verbose` lists, per page type, the slots its page frame doesn't render and the components placed there (canvas pages show only the left sidebar). Plugin frames declare their slots with `PageFrame.slots`.
- **Security fix: encrypted page passwords** — with [[NoteProperties]]' `includeAll: true`, or a Bases view with a `password` column, an [[EncryptedPages|encrypted page]]'s password was published in the page's HTML in the clear. [[EncryptedPages]] 1.3.2 takes the password out of the page's properties once the page is encrypted. Sites that used either should update and change those passwords.
- **Fixes** — a click on a Bases column header sorts one step again (it went straight to descending), and a `render` (after unlocking an encrypted page) no longer resets the selected view; at exactly 800 and 1200 pixels wide the page no longer mixes two layouts; the same content builds the same pages every time (backlinks and limited base views no longer vary); SPA navigation keeps elements a browser extension added to the page's `<head>`; Matomo no longer counts the first page twice and Tinylytics uses its current script; a build without Google Fonts no longer fails on macOS ([[CustomOgImages]]); a configuration with `extends` that lists a plugin more than once gets one instance per entry, as a full configuration does (they were merged into one); pages without a description (`.base` and `.canvas` pages, tag pages without a note) no longer get "No description provided" as their description.

## New in 5.5

Upgrading from 5.4? See [[getting-started/upgrading#Upgrading from 5.4 to 5.5|Upgrading from 5.4 to 5.5]].

- **Short links** — the [[ShortPermalinks]] plugin gives a note a short address (`/s/k3x9a2bq`) and a "Copy short link" button. An ID can be set in the frontmatter, for example to keep a note's short link after it moved. It's in the default configuration in opt-in mode: only notes with `shortlink: true` in their frontmatter get one, so existing sites don't change. The `blog` template gives every post one.
- **Notes for nested tags** — a note at `content/tags/<tag>.md` gives the page of `#<tag>` its text, title and `cssclasses`, also for nested tags (`tags/project/alpha.md` for `#project/alpha`) and tags with child tags. See [[TagPage]].
- **Static or interactive embeds** — `enableInteraction` of [[CanvasPage]] and [[ObsidianPluginExcalidraw]] applies to embedded canvases and drawings, and one embed can differ with a word after `|`: `![[board.canvas|static]]` or `![[board.canvas|interactive]]`. Canvas and drawing pages can always be panned and zoomed, and their sidebar no longer pushes part of the canvas off the screen.
- **Social images** — [[CustomOgImages]] generates several images at a time (about 3.5× faster on large sites), and `imageFormat: jpeg` writes JPEG images for sites shared where WebP isn't accepted.
- **Properties panel** — long tags wrap inside their pill as in Obsidian, and `maxValueHeight` makes tall property values scroll inside their row. See [[Frontmatter#Properties panel plugin (note-properties)|NoteProperties]].
- **Comments on chosen pages** — [[Comments]]: with `optIn: true`, only pages with `comments: true` get a comment section.
- **Closer to Obsidian** — embedded SVG files render as images (no white box in dark mode), `.avif` images embed, and folded callouts open in the search preview and in popovers ([[ObsidianFlavoredMarkdown]]).
- **RSS feed** — lists your most recent notes again on sites with folder or tag pages; pages without a date come after dated ones. See [[RSS Feed]].
- **Fixes** — `npx quartz sync` keeps the notes it pulls in; sized images (`![[image.png|200]]`) keep their size with an Obsidian theme ([[ThemesCore]] 3.3); a folded callout is only as tall as its title when `custom.scss` sets margins; the graph keeps its colours in browsers that block reading canvas data; the mobile explorer no longer flashes open on page load; an alias too long for a file name no longer stops all redirects; words in raw HTML tables no longer run together in search.

## New in 5.4

Upgrading from 5.3? See [[getting-started/upgrading#Upgrading from 5.3 to 5.4|Upgrading from 5.3 to 5.4]].

- **[[github-action|GitHub Action]]** — `quartz-community/action` builds and deploys a site from a repository that holds only your notes: no copy of Quartz, and an optional `quartz.config.yaml` and `quartz.lock.json`. The configuration can also be set in the workflow.
- **Stable `extends`** — `extends: default` and local paths are stable: keep only your changes to the default configuration, and Quartz's updated defaults reach your site. See [[configuration#Extending the default configuration]].
- **npm plugins in the lockfile** — npm plugins you add are pinned in `quartz.lock.json` (version and integrity) like Git plugins, instead of being written into Quartz's `package.json`, so upgrades don't conflict with them. See [[cli/plugin]].
- **Config and lockfile together** — `quartz.lock.json` is read and written next to the config, and every `npx quartz plugin` command takes `--config` / `-C`, so a site's repository can hold its content, config and lockfile while Quartz is checked out elsewhere. See [[cli/build#Custom config file]].
- **5.4.1** — links resolve as in Obsidian in more cases (`./` links, several notes with the same name), and popovers are placed correctly with Obsidian themes. See [[getting-started/upgrading#Upgrading from 5.4.0 to 5.4.1|Upgrading from 5.4.0 to 5.4.1]].
- **5.4.2** — links resolve by file path before permalinks, as in Obsidian; `configuration.fonts.fontOrigin: local` loads no fonts; and under `npx quartz build --serve`, changing a note's `permalink` or `aliases` moves the page on the next rebuild, and `--baseDir` keeps links under the base path.

## New in 5.3

Upgrading from 5.2? See [[getting-started/upgrading#Upgrading from 5.2 to 5.3|Upgrading from 5.2 to 5.3]] for the changes you may notice.

- **Accessibility** — the templates' colours meet WCAG AA contrast, and so does text in the table of contents, footer, folder and tag listings, search button and Bases group headings. The centre column is a `<main>` and the sidebars are `<aside>` elements, page listings no longer skip heading levels, and ARIA attributes and ids are valid in the table of contents, explorer, backlinks, heading anchors and Bases views.
- **Faster pages** — component styles are one stylesheet (about 20 fewer render-blocking requests per page), the [[graph view]] loads d3 and PixiJS only when it is shown and opens five times faster on large sites, and KaTeX's stylesheet no longer blocks pages without math.
- **Back and Forward** — with [[SPA Routing]], Back and Forward return to where you were on each page, and moving between headings of the same page only scrolls.
- **Markup as in Obsidian** — [[ObsidianFlavoredMarkdown]] wraps each top-level block in Obsidian's `div.el-*` wrappers, renders [[Mermaid diagrams]] with Pele by default, and can fold headings and lists (`foldHeadings`, `foldLists`; on in the `obsidian` template). Transclusions use Obsidian's embed markup, a missing attachment reads "could not be found", and notes embedded with a Markdown link (`![](note.md#Section)`) are transcluded. Obsidian themes ([[ThemesCore]] 3.2) style all of these.
- **Unresolved links** — links to pages that don't exist, or that a filter removed (drafts, [[ExplicitPublish]]), get the `broken` class, as Obsidian marks unresolved links (`links.disableBrokenWikilinks` is on by default). See [[CrawlLinks]].
- **Extending a configuration** (experimental; stable since 5.4) — `extends: default` in `quartz.config.yaml` keeps only your changes to the default configuration; it also takes a path or an `https://` URL. Several presets can be listed and stack. Plugin entries can declare `before:` / `after:` other plugins. See [[configuration#Extending the default configuration]].
- **Slugs without accents** — `configuration.slugs.stripDiacritics` publishes `české/čeština.md` at `/ceske/cestina` and `Łódź.md` at `/lodz`, so URLs in Latin-script languages need no percent-encoding; other scripts are left as written. See [[configuration#General Configuration]].
- **Layout conditions** — `is-index` (home page), `is-folder-index`, and `not-<condition>` for any condition (`not-has-tags`). See [[layout#Conditional Rendering]].
- **Explorer** 1.2 — sort from YAML with rules applied in sequence (`sort: [folder, { by: date, direction: desc }]`), several explorers on a page (`rootFolder`), and `order` in YAML. See [[plugins/Explorer|Explorer]].
- **Plugin options** — [[GitHubFlavoredMarkdown]]: `singleTilde` and `replacements` (for example Quartz 4's arrows); [[ObsidianFlavoredMarkdown]]: `math`; [[CanvasPage]]: the wheel and trackpad pan the canvas as in Obsidian, and text nodes render with the site's Markdown plugins (Mermaid, callouts, math).
- **Link previews and search engines** — each page has a canonical link, and `og:url`, `og:type` and the article times are set as Open Graph readers expect.
- **Content index** — `contentIndex.json` entries carry the page's `date`, for client-side components such as the explorer.
- **Releases** — release tags are verified on GitHub, and each release publishes a versioned Docker image.

## New in 5.2

Upgrading from 5.1? See [[getting-started/upgrading#Upgrading from 5.1 to 5.2|Upgrading from 5.1 to 5.2]].

- **Obsidian themes** — [[ThemesCore]] 3.1 converts any Obsidian community theme at build time: name it as Obsidian lists it (`Minimal`, `AnuPpuccin`), or give a GitHub repository, a URL or a local `theme.css`. Style Settings exports and CSS snippets apply as in Obsidian.
- **Fonts built in** — font loading is part of Quartz as `configuration.fonts` (formerly the Fonts plugin), including the interface font and per-heading fonts. See [[configuration#Fonts]].
- **`quartz build --config <path>`** — read the configuration from another file, so it can live with your content and one Quartz install can build several sites.
- **Bases** closer to Obsidian ([[BasesPage]] 1.5) — custom summaries, `html()`, `image()`, `icon()`, regular expressions and `file.backlinks` in formulas, `kanban` views, `groupOrder`, grouped lists and cards, and columns labelled with the property's name. Bases inside a transcluded note render, and links in bases follow `configuration.links`.
- **Transclusions** — headings and footnotes inside a transclusion get ids unique on the page, and a heading transclusion holds only the footnotes it references.
- **Permalinks on large sites** — notes with a `permalink` are published at it on sites of any size.
- **Plugins** can be async and declare `renderTransforms`, so encrypted notes show their bases and transclusions once unlocked ([[EncryptedPages]]).

## New in 5.1

Upgrading from 5.0? See [[getting-started/upgrading#Upgrading from 5.0 to 5.1|Upgrading from 5.0 to 5.1]] for the steps and the changes you may notice.

- **[[prefetching|Prefetching]]** — pages are fetched before their links are followed, so they open at once (`configuration.prefetch`, default `viewport`). Works with and without SPA routing.
- **[[built-in processing|Built-in processing]]** — frontmatter, link resolution, drafts and the content index are built into Quartz (`configuration.frontmatter`, `links`, `drafts`, `contentIndex`) instead of plugins that broke the site when disabled.
- **`publishAssets: referenced`** — only copy the images and files that published pages use.
- **Permalinks as addresses** — `permalink: page` publishes a note at `/page`, as in Obsidian Publish.
- **Sidebar modes** — [[layout#Sidebar modes|`layout.sidebars`]] (`fit`, `scroll`, `static`) and a new `docs` template (`npx quartz create --template docs`).
- **Markdown as in Obsidian** — [[ObsidianFlavoredMarkdown]] 2.0 parses with Obsidian's own parser: single line breaks render as `<br>`, inline footnotes (`text^[note]`), image sizes on Markdown images (`![alt|300](image.png)`), themed Mermaid diagrams. [[GitHubFlavoredMarkdown]] now runs first, and headings get the same ids as on GitHub.
- **Bases as in Obsidian 1.15** — [[BasesPage]] 1.2: durations, nested tags, `file.name`/`file.fullname`, Obsidian's card layout. Pages rendered from `.base`, `.canvas` and Excalidraw files follow your publish filters.
- **`npx quartz info`** — prints your Quartz version, environment and plugins for bug reports.
- **`npx quartz plugin doctor`** — checks your config, lockfile and installed plugins, and `--fix` migrates entries of plugins that are now built in. `npx quartz upgrade` shows the release notes and runs these checks.
- **Clearer errors** — plugin errors name the plugin, what it was doing and the file; problems in content say so; broken or incompatible plugins fail CI builds. `--verbose` prints a layout report.
- **Plugin compatibility** — a plugin's required Quartz version is checked (a warning locally, an error in CI), and deprecated plugins are flagged.
- **Fixes** — Windows (npm plugins in `.quartz/plugins/index.ts`, local plugin paths, aliases, git dates), no sideways scrolling on phones, SPA navigation across redirects, and JavaScript frontmatter (`---js`) is no longer executed.

## Plugin Ecosystem

The biggest change in v5 is the move to a **community plugin ecosystem**. Plugins are now standalone packages maintained in the [quartz-community](https://github.com/quartz-community) GitHub organization. The default plugins are npm packages (`@quartz-community/explorer`) that ship with Quartz; others can be added from npm, git or a local folder:

```bash
npx quartz plugin add github:quartz-community/explorer
```

This means:

- **Independent versioning**: Plugins can be updated without upgrading Quartz itself
- **Community contributions**: Anyone can publish a Quartz plugin
- **Smaller core**: Quartz core is leaner; features live in plugins
- **Plugin registry**: Discover plugins via `npx quartz tui` or the [plugin registry](https://github.com/quartz-community/registry)

Over 40 official plugins ship with Quartz, covering everything from search and graph view to encrypted pages and canvas rendering.

## YAML Configuration

Configuration moved from TypeScript (`quartz.config.ts`) to **YAML** (`quartz.config.yaml`):

```yaml title="quartz.config.yaml"
configuration:
  pageTitle: My Digital Garden
  enableSPA: true
  enablePopovers: true
  locale: en-US
  baseUrl: mysite.github.io
  theme:
    typography:
      header: Schibsted Grotesk
      body: Source Sans Pro
      code: IBM Plex Mono
plugins:
  - source: "@quartz-community/github-flavored-markdown"
    enabled: true
    order: 30
  - source: "@quartz-community/obsidian-flavored-markdown"
    enabled: true
    order: 40
  - source: "@quartz-community/explorer"
    enabled: true
    layout:
      position: left
      priority: 50
```

Benefits:

- **No TypeScript knowledge required** for basic customization
- **JSON Schema validation** — editors with YAML support show errors inline
- **Layout defined per-plugin** — each plugin declares its own position and priority
- **Templates** — `npx quartz create` offers preconfigured templates (default, obsidian, ttrpg, blog, docs)

For advanced options that need JavaScript (callbacks, custom components), the `quartz.ts` override system provides full programmatic control.

## Improved Obsidian Compatibility

Quartz 5 aims for full compatibility with Obsidian's core features:

- **Wikilinks** — all variations including aliases, headings, block references, and pipe escaping in tables
- **Callouts** — all built-in types, collapsible variants, and nested callouts
- **Highlights** — `==highlighted text==` syntax
- **Comments** — `%%hidden comments%%` (inline and block)
- **Tags** — `#tag` and `#nested/tag` with tag pages
- **Custom task characters** — `[?]`, `[!]`, `[>]`, etc. preserved as `data-task` attributes
- **Mermaid diagrams** — Mermaid.js default; [Pele](https://pele.run) via `diagramRenderer: pele`
- **YouTube and Tweet embeds** — via image syntax
- **Block references** — `^block-id` with broad character support
- **Video/audio embeds** — full format support (mp4, webm, ogv, mov, mkv, avi, flac, aac, etc.)
- **Canvas files** — rendered as interactive, pannable pages via the canvas-page plugin
- **Obsidian URI links** — marked with CSS class for custom styling
- **Footnotes** — including inline footnotes (`text^[note]`), parsed by the Obsidian Flavored Markdown plugin

See [[Obsidian compatibility]] for the full list.

## Page Type System

Quartz 5 introduces **page types** — plugins that define how different kinds of pages are rendered:

- **Content pages** — regular markdown notes
- **Folder pages** — directory listing pages
- **Tag pages** — pages listing notes with a given tag
- **Canvas pages** — interactive JSON Canvas renderings
- **Bases pages** — database-style views of your content

Each page type can use a different [[layout#Page Frames|page frame]] for fundamentally different HTML structures (three-column, full-width, minimal, etc.).

## Layout System

The layout system is now declarative. Plugins declare their position (`left`, `right`, `beforeBody`, `afterBody`) and priority in the config:

```yaml
plugins:
  - source: "@quartz-community/explorer"
    layout:
      position: left
      priority: 50
  - source: "@quartz-community/graph"
    layout:
      position: right
      priority: 10
```

Additional features:

- **Groups** — combine components into flex rows/columns (e.g., toolbar with search + darkmode toggle)
- **Conditional rendering** — show/hide components based on page properties (`condition: not-index`, `condition: has-tags`)
- **Display modifiers** — `display: mobile-only` or `display: desktop-only`
- **Per-page-type overrides** — different layouts for content, folder, tag, and 404 pages

## Performance

- **Parallel processing** — markdown parsing uses a worker pool across all CPU cores
- **Incremental rebuilds** — watch mode only re-processes changed files
- **Pre-built plugins** — community plugins ship compiled `dist/` directories, skipping build-from-source on install
- **SPA routing** — client-side navigation with `micromorph` for instant page transitions
- **CDN-cached fonts** — Google Fonts with aggressive caching, or fully self-hosted with `fontOrigin: local`

## CLI Improvements

The CLI is simpler and more helpful:

| Command                          | Description                               |
| -------------------------------- | ----------------------------------------- |
| `npx quartz create`              | Interactive setup wizard with templates   |
| `npx quartz build --serve`       | Build and serve with hot reload           |
| `npx quartz sync`                | Commit and push to GitHub                 |
| `npx quartz upgrade`             | Pull latest Quartz updates                |
| `npx quartz plugin install`      | Install plugins from lockfile             |
| `npx quartz plugin add <source>` | Add a new plugin                          |
| `npx quartz plugin list`         | List installed plugins                    |
| `npx quartz plugin prune`        | Remove unused plugins                     |
| `npx quartz plugin doctor`       | Diagnose plugin problems                  |
| `npx quartz info`                | Print version and plugins for bug reports |

Other improvements:

- **Node.js version check** — clear error message if running on Node < 22
- **Port conflict handling** — helpful message when port is already in use
- **Plugin lockfile** — `quartz.lock.json` pins plugin versions for reproducible builds
- **Concurrency control** — `--concurrency` flag for memory-constrained environments

## Internationalization

Quartz 5 supports multiple locales out of the box. Set `locale: ja-JP` (or any supported locale) in your config to translate all UI strings — search placeholders, "table of contents", date formatting, and more.

## New Plugins

Plugins new to v5 (not available in v4):

```base
filters:
  and:
    - file.ext == "md"
    - file.inFolder("plugins")
    - note["new-in-v5"] == true
properties:
  title:
    displayName: Plugin
  repository:
    displayName: Repository
  description:
    displayName: Description
views:
  - type: table
    name: New in v5
    order:
      - title
      - repository
      - description
    sort:
      - property: title
        direction: ASC
```

## For Plugin Developers

If you built plugins for v4, the development model has changed significantly:

- Plugins are **standalone npm packages** with their own `package.json`, `tsconfig.json`, and build system
- The **factory function pattern** (inspired by Astro integrations) replaces class-based plugins
- **`@quartz-community/types`** provides full type safety without depending on the Quartz core
- **`@quartz-community/utils`** provides shared path, DOM, and language utilities
- **`@quartz-community/runtime`** provides browser runtime utilities
- Plugins can ship **components**, **frames**, **stylesheets**, and **client scripts**
- A **plugin template** is available at [quartz-community/plugin-template](https://github.com/quartz-community/plugin-template)

See [[making plugins]] for the full guide.
