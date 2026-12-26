---
publish: true
permalink: /Extras/Documents/Obsidian Base 规范 - moc.md
title: Obsidian Base 规范 - moc
description: "梳理 Obsidian 1.9 核心插件 Bases 的版本更新记录、基础概念与官方规范入口。"
created: 2025-07-25
modified: 2025-08-19
published: 2026-08-04T14:33:52.768Z
---

## 更新记录

截止2025-07-25更新，对应1.9.6版本。

截止2025-08-19更新，对应1.9.10版本。

## 什么是Bases

Bases is a [core plugin](https://help.obsidian.md/plugins) that lets you turn any set of notes into a powerful database. With bases you can organize everything from projects to travel plans, reading lists, and more.

![bases-noshadow.png > interface](https://publish-01.obsidian.md/access/f786db9fac45774fa4f0d8112e232d67/Attachments/bases-noshadow.png)

Data displayed in Obsidian Bases is stored in your local [Markdown](https://help.obsidian.md/syntax) files and their [properties](https://help.obsidian.md/properties). The views are described by the [Bases syntax](https://help.obsidian.md/bases/syntax), which can be saved as a `.base` file or embedded in code blocks within your Markdown files.

- [[Obsidian Bases View 视图]]
- [[Obsidian Bases Function 语法]]
- [[Obsidian Bases syntax 规范]]

## base文件格式补充说明

不允许包含frontmatter和各种markdown语法。base本质上是一个yaml文件。
