---
publish: true
permalink: /Spaces/2-Area/macos高效使用/macos 批量修改不同扩展名的默认程序 - duti.md
title: macos 批量修改不同扩展名的默认程序 - duti
description: "介绍在 macOS 用 duti 命令行配合 AI 批量设置 json、md、yaml 默认打开应用。"
created: 2024-12-16
modified: 2025-06-24
published: 2026-08-01T11:57:45.431Z
---

查看

```
defaults read com.apple.LaunchServices/com.apple.launchservices.secure LSHandlers
```

使用[[duti]] 工具修改

```
brew install duti
```

```
```

## 案例：使用warp一次性完成

warp发给claude sonnet 3.7

```
使用duti 将我的macos 常见编程用的json md yaml或者其他格式的文件，设置成都用 Cursor 应用打开。
```
