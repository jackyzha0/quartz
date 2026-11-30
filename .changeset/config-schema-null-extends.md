---
"@jackyzha0/quartz": patch
---

Editors that validate `quartz.config.yaml` against Quartz's schema accept `null` in a config with `extends`, where it removes a setting so the default applies (`baseUrl: null`, a plugin's `options: null` or `layout: null`). They still flag `null` for settings Quartz has no default for, such as `locale` or `theme`, and in a config without `extends`. The schema's `extends` rules are generated from the full-config rules by `node quartz/cli/config-schema.js`.
