---
"@jackyzha0/quartz": patch
---

Fonts load from one place: the Fonts built-in (`configuration.fonts`, on by default) loads all of them, so `configuration.fonts.fontOrigin: local` loads no fonts, and `selfHosted` no longer also links Google Fonts. Unset, `fontOrigin` follows `theme`, so `theme.fontOrigin: local` loads no fonts again and `theme.cdnCaching: false` serves them from the site. With `configuration.fonts: false`, Quartz loads the theme's fonts as before.
