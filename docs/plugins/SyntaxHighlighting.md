---
title: SyntaxHighlighting
description: Syntax highlighting for code blocks.
tags:
  - plugin/transformer
image: https://images.unsplash.com/photo-1580569214296-5cf2bffc5ccd
repository: "[quartz-community/syntax-highlighting](https://github.com/quartz-community/syntax-highlighting)"
enabled: true
required: false
---

This plugin is used to add syntax highlighting to code blocks in Quartz. See [[syntax highlighting]] for more information.

> [!note]
> For information on how to add, remove or configure plugins, see the [[configuration#Plugins|Configuration]] page.

This plugin accepts the following configuration options:

- `theme`: the themes for light and dark mode, each the id of one of the [themes bundled with Shiki](https://shiki.style/themes) or a VS Code / Shiki theme's JSON. Defaults to `theme: { light: "github-light", dark: "github-dark" }`. A single theme is used in both modes (as `{ light: theme, dark: theme }`, so an Obsidian theme's code colours apply to it too).
- `keepBackground`: If set to `true`, the background of the theme will be used. With `false` (default) the Quartz theme color for background will be used instead.
- `clipboard`: Whether to add a copy-to-clipboard button to code blocks. Defaults to `true`.
- `tokenClassification`: Whether to add a `data-token-type` attribute to each highlighted token (`keyword`, `string`, `comment`, `function`, `property`, …), named after Obsidian's code colours, and colour tokens with those colours (the `--code-*` variables) where they are set. Themes and custom CSS can also restyle tokens by kind, e.g. `span[data-token-type="keyword"]`. Defaults to `true`.

Code is highlighted with [Fire Opal](https://github.com/quartz-community/fire-opal), which runs Shiki's grammars and gives the colours Shiki gives. Titles, line numbers and highlighted lines and words come from [rehype-pretty-code](https://rehype-pretty.pages.dev/), so its other options (such as `defaultLang`) can be passed too, except `transformers`: Shiki transformers, which Fire Opal doesn't run, are ignored with a warning.

Each token has the theme's colours for light and dark mode. Where Obsidian's `--code-*` variables (`--code-keyword`, `--code-string`, …) are set, by an Obsidian theme ([Quartz Themes](https://github.com/quartz-community/quartz-themes-core)) or your custom styles, they colour the tokens instead, as in Obsidian. You can further override the colours in the `quartz/styles/syntax.scss` file.

### Default options

```yaml title="quartz.config.yaml"
- source: "@quartz-community/syntax-highlighting"
  enabled: true
  options:
    theme:
      light: github-light
      dark: github-dark
  order: 60
```

## API

- Category: Transformer
- Function name: `ExternalPlugin.SyntaxHighlighting()`.
- Source: [`quartz-community/syntax-highlighting`](https://github.com/quartz-community/syntax-highlighting)
- Install: `npx quartz plugin add @quartz-community/syntax-highlighting` (included in the default configuration)
