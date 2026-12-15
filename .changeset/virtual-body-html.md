---
"@jackyzha0/quartz": patch
---

Sites with many bases or canvases build faster: when the bodies of pages that stand for files are rendered in worker threads, the workers also serialize them to HTML, which the main thread used to do before running the transformers' `virtualPageHtmlPlugins` (1 s of 2.5 s on a 1,220-page test site with 20 large bases).
