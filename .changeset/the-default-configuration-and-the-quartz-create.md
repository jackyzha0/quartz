---
"@jackyzha0/quartz": patch
---

The default configuration and the `quartz create` templates give syntax highlighting its themes (`github-light` / `github-dark`) instead of `engine: opal`, an option syntax-highlighting 3.0 removes (it highlights with Fire Opal, in the themes' colours). The syntax highlighting docs (the plugin's page, the feature page, What's new and the 5.5 → 5.6 upgrade notes) describe 3.0: they assume `@quartz-community/syntax-highlighting` 3.0, so Quartz's dependency on it (`^2.1.4`) moves to `^3.0.0` when 3.0 is on npm, before this release.
