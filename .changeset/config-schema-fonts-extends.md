---
"@jackyzha0/quartz": patch
---

The config schema (editor validation of `quartz.config.yaml`) accepts `configuration.fonts`, `theme.typography.title`, and fonts given with their weights (`{ name, weights, includeItalic }`), which the build already supported. With `extends`, a partial `theme` (for example one colour) is no longer reported as missing `fontOrigin`, `typography` or `darkMode`.
