---
publish: true
description: "探讨利用大模型生成 Mermaid、Canvas 等纯文本语法再渲染为可视化图表的伪多模态实践。"
permalink: /Cards/claude 伪多模态.md
created: 2024-10-30
modified: 2024-10-30
published: 2026-05-15T17:30:26.709Z
---

相当于就是让大模型生成mermaid这样的纯text，但是其实它能被渲染成图表。包括让大模型生成[[obsidian canvas]]也是毫无问题的。

[大模型生产力绘图，来了! 全文:https://mp.wei - 即刻App](https://m.okjike.com/originalPosts/671c5b95dcd2a54291399457?s=eyJ1IjoiNTY4YmMzODg5YjMyOTAxMTAwZTUxZTdjIiwiZCI6MX0%3D)

目前支持最好的依然是 text 2 text，但是可以通过让其输出指定格式的 text，或者说是 code，从而通过中间层，渲染成流程图，图片等效果。比如 [[mermaid]] 或者 HTML+CSS 或者 svg 或者 JSON Canvas by Obsidian。

mermaid 不需要提供已经成型的精细化模板，llm 就能自动自然生成出来。
