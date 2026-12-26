---
publish: true
permalink: /README.md
aliases:
  - oldwinterの数字花园
  - oldwinter 数字花园
title: README
description: "oldwinter 开源数字花园总览，介绍 v3 AI-native 个人知识操作系统架构与快速开始。"
created: 2022-08-06
modified: 2026-05-05
published: 2026-08-04T13:41:54.435Z
---

<h1 align="center">oldwinterの数字花园</h1>
<img src="https://pub-pic.oldwinter.top/2025/07/7b98f18cfd7da449094dc1496f60d26b.svg">
<p align="center">
	<a href="https://garden.oldwinter.top/README">主发布站</a> |
	<a href="https://github.com/oldwinter/knowledge-garden">源代码仓</a> |
	<a href="https://www.xiaohongshu.com/user/profile/5787bec15e87e715d4750faf">我的小红书</a>
</p>

> [!TIP] 重大更新💡
> 本库正在进入 v3：从开源 Obsidian 数字花园，继续演进为 AI-native 的个人知识操作系统。原始资料继续保留在 vault，[[Atlas/LLM Wiki/_index|LLM Wiki]] 负责把 source / query / synthesis 编译成可复用判断，[[Atlas/Bases/LLM Wiki 工作台.base|Base 工作台]]负责把主题变成可巡检的操作面，agent 则通过文件化上下文持续协作。公开路线和目录路由见 [[_system/docs/vault-operations/🏗 本库Roadmap|本库Roadmap]] 与 [[_system/docs/vault-operations/📂 文件夹结构总览|文件夹结构总览]]。

## 这是什么

- 双链笔记的 [[最佳实践]]。完整快照了我每天使用 [[Obsidian|Obsidian]] 写的笔记、用的插件和工作流。我将把 obsidian 从入门到精通的过程经验，渐进式地总结记录，也许你能跟我一起，从这个神器中发现更大的世界。
- 真实袒露的 [[Atlas/LLM Wiki/Concepts/第二大脑|第二大脑]]。是个人每日 [[阅读、笔记与写作]] 的完整实时的过程与结果的全盘分享。90% 的笔记是写给自己的，是希望能为自己将来所用的 [[常青笔记]]。
- 未经美化的 [[Atlas/LLM Wiki/Concepts/数字花园|数字花园]]。避免为了正式发表而过度修葺美化文章，保留了最真实完备的细节。10% 的笔记是写给观众的，但愿能使得你有序漫步，避免陷入云深不知处。
- AI-native 的个人知识操作系统。这个库不再只是“存放更多笔记”，而是在原始笔记之上继续长出编译层、工作台和 agent 协作层：剪藏和项目材料进入 [[Atlas/LLM Wiki/_index|LLM Wiki]]，稳定判断回桥到 MOC / 常青 note / 花园导览，[[Atlas/Bases/AI 工作流工作台.base|AI 工作流工作台]] 这类 Base 负责把下一步行动显性化。

## 快速开始

- 在线逛一逛。访问本库的 [主发布站](https://garden.oldwinter.top/README#%E5%BF%AB%E9%80%9F%E5%BC%80%E5%A7%8B)，借助页面底部或右侧的 [[反向链接]] 面板随意漫游，感受 [[双链笔记]] 和 [[卡片笔记]] 的魅力。这里是地图：[[🍀 花园导览]]。
- 看懂 v3。先读 [[_system/docs/vault-operations/🏗 本库Roadmap|本库Roadmap]]，再看 [[Atlas/LLM Wiki/Synthesis/在 Obsidian 内实践 LLM Wiki：输入层、视图层与编译层|在 Obsidian 内实践 LLM Wiki]]、[[Atlas/LLM Wiki/Synthesis/个人 AI 工作流分层图|个人 AI 工作流分层图]] 和 [[Atlas/Bases/AI 工作流工作台.base|AI 工作流工作台]]，可以快速理解这个库如何从双链笔记长成 AI 协作系统。
- 下来用一用。`Use this template` 或 `Code -> Download ZIP` 本 [源代码仓](https://github.com/oldwinter/knowledge-garden)，并用 [[Obsidian]]或 [[VSCode]][^3] 任意一款 app 打开本库后进行编辑和进一步探索。如果你也使用 obsidian，想鉴借本库的一些配置、插件以及使用理念，这里是传送门：[[🧰 本库使用指南]]。
- 自己试一试。你看到的全部内容，包括文字、图片、网站，都是完全开源的，如果你想知道这一套发布到 web 的流程是怎么运作的：[[🌏 本库发布指南]]。或许你会想知道我 [[为什么要开源笔记]]。
- 本地校验。先运行 `rtk just install-dev-deps`，再运行 `rtk just agent-readiness-quality-gate`。

## 目录结构和本开箱即用库截图

- [[ACCESS 笔记组织法]]

![](https://pub-pic.oldwinter.top/2025/07/a3d73e67f8555a7ada5912b953fd4f33.png)

![](https://pub-pic.oldwinter.top/2025/07/144bd1681e7a1dcead3823771493be8d.png)

## 贡献与交流

- 如果您想参与贡献，非常抱歉目前这是我的个人笔记库，可能暂时没法儿接受其他人的笔记合入。
- 如果您有相关问题，或希望我加速填坑，请移步 [Github Discussions](https://github.com/oldwinter/knowledge-garden/discussions) 留言和讨论。我看到会尽快回复。

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=oldwinter/knowledge-garden\&type=Date)](https://star-history.com/#oldwinter/knowledge-garden\&Date)

## 赞助

[![Powered by DartNode](https://dartnode.com/branding/DN-Open-Source-sm.png)](https://dartnode.com "Powered by DartNode - Free VPS for Open Source")

---

[^3]: VS Code 需额外安装 foam 插件后，便支持 [[双链笔记]] 的 [[wikilink]] 语法。

## Observability

The vault automation ships with a layered observability stack. All integrations are opt-in via environment variables, so the defaults stay zero-config for personal use. Optional integrations also require their Python packages (`just install-dev-deps`); without them the hooks silently degrade to no-op.

| Layer | Tool | Trigger | Where to look |
| --- | --- | --- | --- |
| Structured logs | `agent_runtime_logger.py` (stdlib json) | Always on | `.tmp/agent-readiness/events.jsonl` |
| Quality gate JSON | `agent_readiness_quality_gate.py` | `rtk just agent-readiness-quality-gate` | `.tmp/agent-readiness/quality-report.json` |
| Test timings | unittests with `--durations` style output | Wired into the quality gate | `.tmp/agent-readiness/test-timings.json` |
| Metrics | `metrics_config.py` (prometheus-client) | `PROMETHEUS_PUSHGATEWAY_URL` env var | Pushgateway dashboard or `.tmp/agent-readiness/metrics.prom` |
| Tracing | `tracing_config.py` (OpenTelemetry OTLP gRPC) | `OTEL_EXPORTER_OTLP_ENDPOINT` env var | Your OTLP collector (Jaeger / Tempo / Honeycomb) |
| Error tracking | `sentry_config.py` (sentry-sdk) | `SENTRY_DSN` env var | Sentry dashboard |
| Alerting | `alerting.py` (PagerDuty Events API v2) | `ALERT_WEBHOOK_URL` env var | PagerDuty / Opsgenie |
| Product analytics | `analytics.py` (PostHog) | `POSTHOG_API_KEY` env var | PostHog project |
| Feature flags | `feature_flags.py` | `.feature_flags.json` file | Local file |

### Where to check deploy / publish impact

- **Static garden publish**: <https://garden.oldwinter.top> (Quartz-synced from `Spaces/Published/`)
- **Quality gate evidence**: artifacts uploaded by `.github/workflows/agent-readiness.yml` (`agent-readiness-evidence`, `flaky-test-evidence`)
- **Repository health snapshot**: `just health` and `just health-report`
- **Sentry / Datadog / PostHog dashboards**: only available when the corresponding env vars are configured (see above)

### Branch protection and CODEOWNERS

- `.github/CODEOWNERS` assigns `@oldwinter` as the default owner for all paths.
- Branch protection rules require admin/Pro on GitHub; the workflow runs status checks via `agent-readiness.yml` to enforce quality on every PR.
