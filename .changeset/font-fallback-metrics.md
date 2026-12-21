---
"@jackyzha0/quartz": patch
---

Fonts no longer shift the page when they finish loading. Each font Quartz loads from Google Fonts or self-hosts now gets a metric-adjusted local fallback: an `@font-face` (`"<Font> Fallback"`) of Arial, Times New Roman or Courier New, chosen by the font's category, including their metric-compatible Liberation/Croscore equivalents on Linux. It uses `size-adjust`, `ascent-override`, `descent-override` and `line-gap-override` computed from the font's published metrics (a generated table of `@capsizecss/metrics`, about 100 KB, so nothing is added to the install; the same math as next/font and Capsize), and goes right after the web font in the font variables. Until now the variables named only the web font (for example `--bodyFont: Source Sans Pro`), so text first rendered in the browser's default serif font and reflowed when the web font swapped in. Fonts without known metrics, and `fontOrigin: local`, are unchanged.
