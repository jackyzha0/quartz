---
title: Feature List
---

Quartz comes with a wide variety of features out of the box. Most features are powered by [[configuration#Plugins|plugins]] that can be configured, enabled, or disabled via `quartz.config.yaml`.

## Content Features

- [[Obsidian compatibility]] — Full support for Obsidian-flavored Markdown
- [[wikilinks]] — Link between notes using `[[wikilinks]]` syntax
- [[callouts]] — Obsidian-style callout blocks
- [[features/Latex|Latex]] — LaTeX math rendering
- [[Mermaid diagrams]] — Mermaid fences (Mermaid.js default, Pele via `diagramRenderer`)
- [[syntax highlighting|Syntax highlighting]] — Code block highlighting with themes
- [[OxHugo compatibility]] — Support for ox-hugo Markdown
- [[Roam Research compatibility]] — Support for Roam Research syntax
- [[features/Citations|Citations]] — Academic citation support
- [[Canvas]] — Render Obsidian Canvas files as interactive pages
- [[Bases]] — Database-like views for your notes (tables, cards, lists, boards, galleries)
- [[built-in processing]] — Frontmatter, link resolution, drafts and the content index, built into Quartz

## Navigation & Discovery

- [[full-text search]] — Search across all your notes
- [[graph view]] — Interactive graph visualization of note connections
- [[features/backlinks]] — See which notes link to the current page
- [[features/explorer]] — File tree sidebar for browsing notes
- [[features/breadcrumbs]] — Breadcrumb navigation trail
- [[table of contents]] — Per-page table of contents
- [[folder and tag listings]] — Browse notes by folder or tag
- [[recent notes]] — Display recently modified notes
- [[popover previews]] — Hover previews for internal links
- [[StackedPages|stacked pages]] — Open linked notes as binder-style stacked tabs for tracing note connections
- [[EncryptedPages|encrypted pages]] — Password-protect individual pages with client-side encryption
- [[ShortPermalinks|short links]] — Short addresses like `/s/k3x9a2bq` that redirect to a note, with a copy button

## Appearance & Reading

- [[features/darkmode]] — Light and dark mode toggle
- [[reader mode]] — Distraction-free reading experience
- [[features/comments|comments]] — Add comments via Giscus
- [[social images]] — Auto-generated Open Graph images for social sharing

## Publishing & Deployment

- [[RSS Feed]] — RSS feed generation for content syndication
- [[private pages]] — Control which pages are published
- [[SPA Routing]] — Single-page app navigation
- [[prefetching]] — Fetch pages before their links are followed, so they open at once
- [[Docker Support]] — Build and deploy with Docker
- [[i18n]] — Internationalization with 30+ supported locales
