---
title: quartz build
aliases:
  - build
---

The `build` command transforms your Markdown content into a static HTML website. It processes your files through the configured plugins and outputs the final site to a directory of your choice.

## Flags

| Flag              | Shorthand | Description                                                                              | Default             |
| ----------------- | --------- | ---------------------------------------------------------------------------------------- | ------------------- |
| `--directory`     | `-d`      | The content folder                                                                       | `content`           |
| `--config`        | `-C`      | Path to the config file to load (see [[#Custom config file]])                            | quartz.config.yaml  |
| `--verbose`       | `-v`      | Print detailed build information (see [[#Verbose output]])                               | `false`             |
| `--output`        | `-o`      | The directory where the built site will be saved                                         | `public`            |
| `--serve`         |           | Start a local development server                                                         | `false`             |
| `--watch`         |           | Rebuild the site when files change                                                       | `false`             |
| `--host`          |           | Address to bind both the development server and the hot-reload server to                 | All interfaces      |
| `--port`          |           | The port for the development server                                                      | `8080`              |
| `--wsPort`        |           | The port for the WebSocket hot-reload server                                             | `3001`              |
| `--baseDir`       |           | Base path the development server serves the site under                                   | `""` (none)         |
| `--remoteDevHost` |           | Hostname for the hot-reload WebSocket when not developing on localhost                   | `""` (`localhost`)  |
| `--bundleInfo`    |           | Print an analysis of Quartz's own esbuild bundle (files and sizes) to the terminal       | `false`             |
| `--concurrency`   | `-c`      | Number of worker threads that parse and render the content (see [[#Performance Tuning]]) | 1 per 10 files, ≤ 8 |
| `--offline`       |           | Build a site that works opened from disk, without a server (see [[#Offline sites]])      | `false`             |

## Examples

### Basic Build

Generate your site into the `public` folder.

```shell
npx quartz build
```

### Development Mode

Start a local server and watch for changes. This is the most common way to preview your site while writing.

```shell
npx quartz build --serve
```

### Custom Output and Port

Build to a specific folder and run the server on a different port.

```shell
npx quartz build --serve --output dist --port 3000
```

### Performance Tuning

Quartz parses the Markdown files in worker threads. Without `--concurrency` it uses one thread per 10 files, at most 8. Starting a worker costs about as much as parsing a few files, so a site with fewer than 25 files is parsed in the main thread. Quartz never starts more threads than you have CPU cores or files.

On larger sites the same threads also render the HTML pages: one thread per 150 pages, up to `--concurrency` (by default, the CPU cores, at most 8: each thread holds a copy of the plugins and its own memory). Each thread gets a copy of the parsed site in shared memory and decodes a page's content only when it needs it. `--concurrency 1` keeps parsing and rendering in the main thread.

If you have a very large vault, you can limit the number of concurrent workers to save memory.

```shell
npx quartz build --concurrency 2
```

### Custom config file

By default Quartz loads `quartz.config.yaml` from the current working directory. Use `--config` (or `-C`) to point at a config file elsewhere — for example when the config lives alongside your content rather than inside the Quartz install.

```shell
npx quartz build --config ../my-vault/quartz.config.yaml
```

`quartz.lock.json` is read from the same folder as the config, so a site's repository can hold its content, `quartz.config.yaml` and `quartz.lock.json` together while Quartz is checked out elsewhere. Plugins are still installed into Quartz's `.quartz/plugins/`. Use the same `--config` with the [[cli/plugin|plugin]] commands, which pin plugins in that lockfile. (A config in a folder without a lockfile keeps using an existing `quartz.lock.json` in Quartz's folder.) The [[github-action|Quartz GitHub Action]] builds sites this way.

```shell
npx quartz plugin install --config ../my-vault/quartz.config.yaml
npx quartz build --config ../my-vault/quartz.config.yaml -d ../my-vault/content
```

> [!note]
> The shorthand for `--config` is an uppercase `-C`. A lowercase `-c` is the shorthand for `--concurrency`, so the two are distinct.

### Verbose output

`npx quartz build --verbose` also prints:

- the plugins loaded, in the order they run (transformers, filters, emitters, page types)
- the [[built-in processing|built-ins]] and whether each is on (with its order) or off, and why
- a layout report: which components each page type renders in each slot (see [[layout#Checking your layout]])
- every link to a page that is not on the site (including links to drafts) — without `--verbose` the end-of-build summary counts them and shows a few examples
- every file each emitter writes

### Offline sites

A Quartz site normally needs a web server: its links leave out `.html`, and its scripts load the search index and other pages with `fetch()`, which browsers block for files opened from disk (`file://`). With `--offline`, the site works opened straight from disk, e.g. to read on a computer without a network or to hand someone a folder:

```shell
npx quartz build --offline --output offline-site
```

Then open `offline-site/index.html` in a browser. An offline build:

- links to the pages' `.html` files (`folder/index.html` for folders), also in links that scripts create (the explorer, search, the graph);
- loads its scripts as classic scripts, and the search index with a `<script>` (`static/contentIndex.js`);
- has no SPA navigation, link previews (popovers) or prefetching: each link loads its page;
- draws icons inline instead of from the shared icon file;
- bundles what pages load from the internet, so the site works without a network: Google Fonts are self-hosted, and stylesheets and scripts from a CDN (KaTeX's styles and fonts, the graph's libraries, the diagram renderer) are saved in `static/offline/`. They're downloaded at build time and kept in `.quartz-cache/offline-assets/`; one that can't be downloaded keeps loading from the internet, with a warning;
- has no analytics.

`--offline` can't be combined with `--serve`.

### In CI

When the `CI` environment variable is set (GitHub Actions, Cloudflare Pages, Netlify, Vercel, … set it), the build fails on plugins that fail to load or that need a newer Quartz, instead of warning. Set `QUARTZ_ALLOW_BROKEN_PLUGINS=1` or `QUARTZ_ALLOW_INCOMPATIBLE_PLUGINS=1` to build anyway. See [[troubleshooting#Reading build output]].

## Serve vs Watch

The `--serve` and `--watch` flags control different behaviors:

- **`--serve`** starts a local development server AND automatically watches for changes (implies `--watch`). This is the recommended mode for local development.
- **`--watch`** only watches for file changes and rebuilds automatically, without starting a server. This is useful for CI pipelines or custom server setups where you want automatic rebuilds but handle serving separately.

In most cases, you want `--serve`:

```shell
npx quartz build --serve
```

## Development Server

The `--serve` flag starts a local web server. This server is intended for development and previewing only. It is not designed for production use. For information on how to deploy your site, see [[hosting]].

By default, both servers listen on all network interfaces. To keep the preview and hot reload on your computer, bind them to the loopback address.

```shell
npx quartz build --serve --host 127.0.0.1 --remoteDevHost 127.0.0.1
```

`--host` sets where both servers listen. The browser still connects to `localhost` for hot reload unless you set `--remoteDevHost`.

For IPv6, use the bare address for `--host` and include brackets for `--remoteDevHost` because it forms part of the WebSocket URL.

```shell
npx quartz build --serve --host ::1 --remoteDevHost "[::1]"
```

### Hot Reloading

When running with `--serve`, Quartz automatically enables `--watch`. It uses a WebSocket connection (on the port specified by `--wsPort`) to notify your browser when a file has changed. The browser will then automatically refresh to show the latest version of your content.
