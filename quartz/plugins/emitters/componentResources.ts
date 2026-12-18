import { createHash } from "crypto"
import { FullSlug, joinSegments } from "../../util/path"
import { QuartzEmitterPlugin } from "../types"

import { emitStaticAssets } from "./staticAssets"
// @ts-ignore
import spaRouterScript from "../../components/scripts/spa.inline"
// @ts-ignore
import popoverScript from "../../components/scripts/popover.inline"
// @ts-ignore
import prefetchScript from "../../components/scripts/prefetch.inline"
import baseStyles from "../../styles/base.scss"
import customStyles from "../../styles/custom.scss"
import popoverStyle from "../../components/styles/popover.scss"
import { BuildCtx } from "../../util/ctx"
import { QuartzComponent } from "../../components/types"
import { normalizeResource } from "../../util/resources"
import { componentRegistry } from "../../components/registry"
import {
  googleFontHref,
  googleFontSubsetHref,
  joinStyles,
  processGoogleFonts,
} from "../../util/theme"
import { Features, transform } from "lightningcss"
import { transform as transpile } from "esbuild"
import { write } from "./helpers"
import { componentStylesheet } from "../../util/componentCss"
import { collectIcons, iconSpriteSvg } from "../../util/icons"
import { isOffline, offlineLinksScript } from "../../util/offline"

/**
 * Content hash for cache-busting file names (`postscript-<hash>.js`). Not a password or security
 * hash: code scanners flagging a "weak hash" here can be dismissed (#2571).
 */
function hashContent(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 8)
}

type ComponentResources = {
  css: string[]
  beforeDOMLoaded: string[]
  afterDOMLoaded: string[]
  componentCssStrings: Set<string>
  /** Icon name → drawing, from every component's `icons` (util/icons.ts). */
  icons: Map<string, string>
  /** Component CSS → the component that brought it, to name it in warnings. */
  cssOwners: Map<string, string>
}

function getComponentResources(ctx: BuildCtx): ComponentResources {
  const allComponents: Set<QuartzComponent> = new Set()

  for (const emitter of ctx.cfg.plugins.emitters) {
    const components = emitter.getQuartzComponents?.(ctx) ?? []
    for (const component of components) {
      allComponents.add(component)
    }
  }

  for (const component of componentRegistry.getAllComponents()) {
    allComponents.add(component)
  }

  const componentResources = {
    css: new Set<string>(),
    beforeDOMLoaded: new Set<string>(),
    afterDOMLoaded: new Set<string>(),
  }

  const cssOwners = new Map<string, string>()
  for (const component of allComponents) {
    const { css, beforeDOMLoaded, afterDOMLoaded } = component
    for (const c of normalizeResource(css)) {
      componentResources.css.add(c)
      if (!cssOwners.has(c)) cssOwners.set(c, component.displayName ?? component.name ?? "")
    }
    for (const b of normalizeResource(beforeDOMLoaded)) componentResources.beforeDOMLoaded.add(b)
    for (const a of normalizeResource(afterDOMLoaded)) componentResources.afterDOMLoaded.add(a)
  }

  return {
    css: [...componentResources.css],
    beforeDOMLoaded: [...componentResources.beforeDOMLoaded],
    afterDOMLoaded: [...componentResources.afterDOMLoaded],
    componentCssStrings: new Set(componentResources.css),
    cssOwners,
    icons: collectIcons(allComponents),
  }
}

async function joinScripts(scripts: string[], classic = false): Promise<string> {
  // wrap with iife to prevent scope collision
  const script = scripts.map((script) => `(function () {${script}})();`).join("\n")

  // minify with esbuild; `classic`: for a classic script, where module-only syntax such as
  // `import.meta` (e.g. in a library's Node code path) is a syntax error
  const res = await transpile(script, {
    minify: true,
    ...(classic ? { format: "iife" as const } : {}),
  })

  return res.code
}

function addGlobalPageResources(ctx: BuildCtx, componentResources: ComponentResources) {
  const cfg = ctx.cfg.configuration

  // offline builds (util/offline.ts) have no SPA navigation, popovers or prefetching: all
  // three fetch pages, which a browser blocks for a site opened from disk
  const offline = isOffline(ctx.argv)

  // popovers
  if (cfg.enablePopovers && !offline) {
    componentResources.afterDOMLoaded.push(popoverScript)
    componentResources.css.push(popoverStyle)
  }

  // Config values are written into the generated scripts as JSON string literals (`<` escaped),
  // never spliced into code or nested string templates (#2571).
  const js = (value: unknown) => JSON.stringify(String(value)).replace(/</g, "\\u003c")
  // no analytics on a site opened from disk (util/offline.ts)
  const analytics = offline ? undefined : cfg.analytics

  if (analytics?.provider === "google") {
    componentResources.afterDOMLoaded.push(`
      const tagId = ${js(analytics.tagId)};
      const gtagScript = document.createElement('script');
      gtagScript.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(tagId);
      gtagScript.defer = true;
      gtagScript.onload = () => {
        window.dataLayer = window.dataLayer || [];
        function gtag() {
          dataLayer.push(arguments);
        }
        gtag('js', new Date());
        gtag('config', tagId, { send_page_view: false });
        gtag('event', 'page_view', { page_title: document.title, page_location: location.href });
        document.addEventListener('nav', () => {
          gtag('event', 'page_view', { page_title: document.title, page_location: location.href });
        });
      };

      document.head.appendChild(gtagScript);
    `)
  } else if (analytics?.provider === "plausible") {
    componentResources.afterDOMLoaded.push(`
      const plausibleScript = document.createElement('script');
      plausibleScript.src = ${js(analytics.host ?? "https://plausible.io")} + '/js/script.manual.js';
      plausibleScript.setAttribute('data-domain', location.hostname);
      plausibleScript.defer = true;
      plausibleScript.onload = () => {
        window.plausible = window.plausible || function () { (window.plausible.q = window.plausible.q || []).push(arguments); };
        plausible('pageview');
        document.addEventListener('nav', () => {
          plausible('pageview');
        });
      };

      document.head.appendChild(plausibleScript);
    `)
  } else if (analytics?.provider === "umami") {
    componentResources.afterDOMLoaded.push(`
      const umamiScript = document.createElement("script");
      umamiScript.src = ${js(analytics.host ?? "https://analytics.umami.is")} + "/" + ${js(analytics.script ?? "script.js")};
      umamiScript.setAttribute("data-website-id", ${js(analytics.websiteId)});
      umamiScript.setAttribute("data-auto-track", "true");
      umamiScript.defer = true;

      document.head.appendChild(umamiScript);
    `)
  } else if (analytics?.provider === "goatcounter") {
    componentResources.afterDOMLoaded.push(`
      window.goatcounter = { no_onload: true };

      const endpoint = "https://" + ${js(analytics.websiteId)} + "." + ${js(analytics.host ?? "goatcounter.com")} + "/count";
      // Both routers emit an initial nav. Register before loading count.js so
      // cached scripts cannot count it twice, and slow scripts cannot miss it.
      let goatcounterLoaded = false;
      let pendingPageviews = [];
      document.addEventListener('nav', () => {
        const pageview = { path: location.pathname, title: document.title };
        if (goatcounterLoaded) {
          goatcounter.count(pageview);
        } else {
          pendingPageviews.push(pageview);
        }
      });

      const goatcounterScript = document.createElement('script');
      goatcounterScript.src = ${js(analytics.scriptSrc ?? "https://gc.zgo.at/count.js")};
      goatcounterScript.defer = true;
      goatcounterScript.setAttribute('data-goatcounter', endpoint);
      goatcounterScript.onload = () => {
        window.goatcounter.endpoint = endpoint;
        goatcounterLoaded = true;
        pendingPageviews.forEach((pageview) => goatcounter.count(pageview));
        pendingPageviews = [];
      };

      document.head.appendChild(goatcounterScript);
    `)
  } else if (analytics?.provider === "posthog") {
    const options = [
      `api_host: ${js(analytics.apiHost ?? analytics.host ?? "https://app.posthog.com")},`,
      analytics.uiHost ? `ui_host: ${js(analytics.uiHost)},` : "",
      analytics.personProfiles ? `person_profiles: ${js(analytics.personProfiles)},` : "",
    ].join("\n        ")
    // PostHog's loader snippet defines window.posthog (a stub queue until array.js loads)
    componentResources.afterDOMLoaded.push(`
      !function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.async=!0,p.src=s.api_host+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="capture identify alias people.set people.set_once set_config register register_once unregister opt_out_capturing has_opted_out_capturing opt_in_capturing reset isFeatureEnabled onFeatureFlags getFeatureFlag getFeatureFlagPayload reloadFeatureFlags group updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures getActiveMatchingSurveys getSurveys onSessionId".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);
      window.posthog.init(${js(analytics.apiKey)}, {
        ${options}
        capture_pageview: false,
      });
      document.addEventListener('nav', () => {
        window.posthog.capture('$pageview', { path: location.pathname });
      });
    `)
  } else if (analytics?.provider === "tinylytics") {
    componentResources.afterDOMLoaded.push(`
      // Counts the first page when it loads and each later page itself (it watches
      // history.pushState and Back/Forward), so no nav listener here.
      const tinylyticsScript = document.createElement('script');
      tinylyticsScript.src = 'https://tinylytics.app/js/script.js';
      tinylyticsScript.setAttribute('data-site', ${js(analytics.siteId)});
      tinylyticsScript.defer = true;

      document.head.appendChild(tinylyticsScript);
    `)
  } else if (analytics?.provider === "cabin") {
    componentResources.afterDOMLoaded.push(`
      const cabinScript = document.createElement("script")
      cabinScript.src = ${js(analytics.host ?? "https://scripts.withcabin.com")} + "/hello.js"
      cabinScript.defer = true
      document.head.appendChild(cabinScript)
    `)
  } else if (analytics?.provider === "clarity") {
    componentResources.afterDOMLoaded.push(`
      (function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};
      t=l.createElement(r);t.defer=1;t.src="https://www.clarity.ms/tag/"+i;
      y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);
      })(window, document, "clarity", "script", ${js(analytics.projectId)});
    `)
  } else if (analytics?.provider === "matomo") {
    componentResources.afterDOMLoaded.push(`
      const _paq = window._paq = window._paq || [];

      // Every page view, the first one included: both routers dispatch a nav when the page
      // loads, so a trackPageView here as well counted the first page twice.
      // https://developer.matomo.org/guides/spa-tracking
      document.addEventListener("nav", () => {
        _paq.push(['setCustomUrl', location.href]);
        _paq.push(['setDocumentTitle', document.title]);
        _paq.push(['trackPageView']);
      });

      _paq.push(['enableLinkTracking']);
      (function() {
        const u = "//" + ${js(analytics.host)} + "/";
        _paq.push(['setTrackerUrl', u + 'matomo.php']);
        _paq.push(['setSiteId', ${js(analytics.siteId)}]);
        const d = document, g = d.createElement('script'), s = d.getElementsByTagName('script')[0];
        g.type = 'text/javascript'; g.async = true; g.src = u + 'matomo.js'; s.parentNode.insertBefore(g, s);
      })();
    `)
  } else if (analytics?.provider === "vercel") {
    /**
     * script from {@link https://vercel.com/docs/analytics/quickstart?framework=html#add-the-script-tag-to-your-site|Vercel Docs}
     */
    componentResources.beforeDOMLoaded.push(`
      window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
    `)
    componentResources.afterDOMLoaded.push(`
      const vercelInsightsScript = document.createElement("script")
      vercelInsightsScript.src = "/_vercel/insights/script.js"
      vercelInsightsScript.defer = true
      document.head.appendChild(vercelInsightsScript)
    `)
  } else if (analytics?.provider === "rybbit") {
    componentResources.afterDOMLoaded.push(`
      const rybbitScript = document.createElement("script");
      rybbitScript.src = ${js(analytics.host ?? "https://app.rybbit.io")} + "/api/script.js";
      rybbitScript.setAttribute("data-site-id", ${js(analytics.siteId)});
      rybbitScript.async = true;
      rybbitScript.defer = true;

      document.head.appendChild(rybbitScript);
    `)
  }

  // Prefetching (before the router or the no-SPA shim: both dispatch the first `nav`). Its
  // settings lead the same script, since the other scripts load in parallel.
  // (`prefetch: false` in YAML means off as well)
  const prefetch = (cfg.prefetch as unknown) === false ? "off" : (cfg.prefetch ?? "viewport")
  if (prefetch !== "off" && !offline) {
    componentResources.afterDOMLoaded.push(
      `window.__quartzPrefetchMode = ${js(prefetch)};\n` +
        `window.__quartzSpa = ${cfg.enableSPA ? "true" : "false"};\n` +
        prefetchScript,
    )
  }

  if (cfg.enableSPA && !offline) {
    componentResources.afterDOMLoaded.push(spaRouterScript)
  } else {
    componentResources.afterDOMLoaded.push(`
      window.spaNavigate = (url, _) => window.location.assign(url)
      window.addCleanup = () => {}
      const event = new CustomEvent("nav", { detail: { url: document.body.dataset.slug } })
      document.dispatchEvent(event)
    `)
    // links to pages' .html files, also those scripts create
    if (offline) componentResources.afterDOMLoaded.push(offlineLinksScript)
  }
}

// This emitter should not update the `resources` parameter. If it does, partial
// rebuilds may not work as expected.
export const ComponentResources: QuartzEmitterPlugin = () => {
  return {
    name: "ComponentResources",
    async *emit(ctx, _content, resources) {
      const cfg = ctx.cfg.configuration
      // component specific scripts and styles
      const componentResources = getComponentResources(ctx)
      let googleFontsStyleSheet = ""
      // the Fonts plugin (configuration.fonts, on by default) loads the fonts itself
      const fontsPluginOn = ctx.cfg.plugins.emitters.some((e) => e.name === "Fonts")
      if (cfg.theme.fontOrigin === "local" || fontsPluginOn) {
        // nothing to load here: the user provides the fonts in css, or the Fonts plugin loads them
      } else if (cfg.theme.fontOrigin === "googleFonts" && !cfg.theme.cdnCaching) {
        // when cdnCaching is true, we link to google fonts in Head.tsx
        const theme = ctx.cfg.configuration.theme
        const response = await fetch(googleFontHref(theme))
        googleFontsStyleSheet = await response.text()

        if (theme.typography.title) {
          const title = ctx.cfg.configuration.pageTitle
          const response = await fetch(googleFontSubsetHref(theme, title))
          googleFontsStyleSheet += `\n${await response.text()}`
        }

        if (!cfg.baseUrl) {
          throw new Error(
            "baseUrl must be defined when using Google Fonts without cfg.theme.cdnCaching",
          )
        }

        const { processedStylesheet, fontFiles } = await processGoogleFonts(
          googleFontsStyleSheet,
          cfg.baseUrl,
        )
        googleFontsStyleSheet = processedStylesheet

        // Download and save font files
        for (const fontFile of fontFiles) {
          const res = await fetch(fontFile.url)
          if (!res.ok) {
            throw new Error(`Failed to fetch font ${fontFile.filename}`)
          }

          const buf = await res.arrayBuffer()
          yield write({
            ctx,
            slug: joinSegments("static", "fonts", fontFile.filename) as FullSlug,
            ext: `.${fontFile.extension}`,
            content: Buffer.from(buf),
          })
        }
      }

      // important that this goes *after* component scripts
      // as the "nav" event gets triggered here and we should make sure
      // that everyone else had the chance to register a listener for it
      addGlobalPageResources(ctx, componentResources)

      const useHashing = !ctx.argv.serve

      // Separate global CSS (added by addGlobalPageResources, e.g. popover CSS)
      // from component CSS. Global CSS was pushed onto componentResources.css
      // AFTER getComponentResources() returned, so it's not in componentCssStrings.
      const globalCss = componentResources.css.filter(
        (c) => !componentResources.componentCssStrings.has(c),
      )

      // Core CSS: theme + fonts + global CSS + base styles (no per-component CSS)
      const quartzBase = joinStyles(
        ctx.cfg.configuration.theme,
        googleFontsStyleSheet,
        ...globalCss,
        baseStyles,
      )
      const stylesheet = `@layer quartz-base {\n${quartzBase}\n}\n${customStyles}`

      const prescript = await joinScripts(componentResources.beforeDOMLoaded)

      let postscript: string
      if (!useHashing || isOffline(ctx.argv)) {
        // Serve mode: monolithic IIFE bundle for fast rebuilds. Offline builds too: a browser
        // doesn't load module scripts (the orchestrator) from disk
        postscript = await joinScripts(componentResources.afterDOMLoaded, isOffline(ctx.argv))
      } else {
        // Production: emit each afterDOMLoaded script as an individual cached file,
        // then generate an orchestrator that imports them with correct ordering.
        // The last script is always the SPA router (pushed last by addGlobalPageResources),
        // which must execute after all other scripts register their nav listeners.
        const scripts = componentResources.afterDOMLoaded
        const scriptFilenames: string[] = []

        for (let i = 0; i < scripts.length; i++) {
          const hash = hashContent(scripts[i])
          const slug = `static/scripts/script-${i}-${hash}`
          const filename = `${slug}.js`
          scriptFilenames.push(filename)

          yield write({
            ctx,
            slug: slug as FullSlug,
            ext: ".js",
            content: scripts[i],
          })
        }

        // Generate orchestrator: import all component scripts in parallel,
        // then import SPA router last (it dispatches the initial nav event)
        const componentImports = scriptFilenames
          .slice(0, -1)
          .map((f) => `import("./${f}")`)
          .join(",\n  ")

        const spaImport = `await import("./${scriptFilenames[scriptFilenames.length - 1]}");`

        postscript = [`await Promise.all([\n  ${componentImports}\n]);`, spaImport]
          .filter(Boolean)
          .join("\n")
      }

      const lightningTargets = {
        safari: (15 << 16) | (6 << 8), // 15.6
        ios_saf: (15 << 16) | (6 << 8), // 15.6
        edge: 115 << 16,
        firefox: 102 << 16,
        chrome: 109 << 16,
      }

      const cssContent = transform({
        filename: "index.css",
        code: Buffer.from(stylesheet),
        minify: true,
        targets: lightningTargets,
        include: Features.MediaQueries,
      }).code.toString()

      // All component styles go into one stylesheet, in their order, in one
      // `quartz-base` layer: a file per component meant ~20 render-blocking
      // requests per page, many for a few hundred bytes.
      const cssStringToFilename = new Map<string, string>()
      const componentCss = [...componentResources.componentCssStrings]
      if (componentCss.length > 0) {
        const minified = componentStylesheet(
          componentCss,
          (c) => componentResources.cssOwners.get(c),
          lightningTargets,
        )

        const hash = hashContent(minified)
        const slug = `component-${hash}`
        const filename = `${slug}.css`
        for (const cssString of componentCss) cssStringToFilename.set(cssString, filename)

        yield write({
          ctx,
          slug: slug as FullSlug,
          ext: ".css",
          content: minified,
        })
      }

      ctx.componentCssMap = cssStringToFilename

      // Extract inline CSS/JS from plugin externalResources() into external files.
      // This prevents large inline payloads (e.g. theme CSS) from being duplicated
      // into every HTML page's <head>.
      const extractedInlineResources = new Map<string, string>()
      for (const cssResource of resources.css) {
        if (!(cssResource.inline ?? false)) continue

        let output: string
        try {
          output = transform({
            filename: "plugin-resource.css",
            code: Buffer.from(cssResource.content),
            minify: true,
            targets: lightningTargets,
            include: Features.MediaQueries,
          }).code.toString()
        } catch {
          output = cssResource.content
        }

        const hash = hashContent(output)
        const slug = `static/resource-style-${hash}`
        const filename = `${slug}.css`
        extractedInlineResources.set(cssResource.content, filename)

        yield write({
          ctx,
          slug: slug as FullSlug,
          ext: ".css",
          content: output,
        })
      }

      for (const jsResource of resources.js) {
        if (jsResource.contentType !== "inline") continue
        // a module script loaded from a file doesn't run on a site opened from disk; inline, it does
        if (isOffline(ctx.argv) && jsResource.moduleType === "module") continue

        const minified = await joinScripts([jsResource.script])
        const hash = hashContent(minified)
        const loadTimePrefix = jsResource.loadTime === "beforeDOMReady" ? "before" : "after"
        const slug = `static/resource-${loadTimePrefix}-${hash}`
        const filename = `${slug}.js`
        extractedInlineResources.set(jsResource.script, filename)

        yield write({
          ctx,
          slug: slug as FullSlug,
          ext: ".js",
          content: minified,
        })
      }

      ctx.extractedInlineResources = extractedInlineResources

      // Files plugins ship with the site (externalResources().assets) → static/plugins/<to>
      yield* emitStaticAssets(ctx, resources.assets)

      const cssHash = useHashing ? hashContent(cssContent) : null
      const prescriptHash = useHashing ? hashContent(prescript) : null
      const postscriptHash = useHashing ? hashContent(postscript) : null

      const cssSlug = cssHash ? `index-${cssHash}` : "index"
      const prescriptSlug = prescriptHash ? `prescript-${prescriptHash}` : "prescript"
      const postscriptSlug = postscriptHash ? `postscript-${postscriptHash}` : "postscript"

      ctx.hashedResourceNames = {
        "index.css": `${cssSlug}.css`,
        "prescript.js": `${prescriptSlug}.js`,
        "postscript.js": `${postscriptSlug}.js`,
      }

      // the components' icons, in one file every page uses (util/icons.ts)
      ctx.iconSprite = undefined
      // offline, the icons stay inline: the page needs nothing else, and the gain is in transfer
      if (componentResources.icons.size > 0 && !isOffline(ctx.argv)) {
        const sprite = iconSpriteSvg(componentResources.icons)
        const spriteSlug = useHashing ? `static/icons-${hashContent(sprite)}` : "static/icons"
        ctx.iconSprite = { file: `${spriteSlug}.svg`, names: [...componentResources.icons.keys()] }
        yield write({ ctx, slug: spriteSlug as FullSlug, ext: ".svg", content: sprite })
      }

      yield write({
        ctx,
        slug: cssSlug as FullSlug,
        ext: ".css",
        content: cssContent,
      })

      yield write({
        ctx,
        slug: prescriptSlug as FullSlug,
        ext: ".js",
        content: prescript,
      })

      yield write({
        ctx,
        slug: postscriptSlug as FullSlug,
        ext: ".js",
        content: postscript,
      })
    },
    async *partialEmit() {},
  }
}
