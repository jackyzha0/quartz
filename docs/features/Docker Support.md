---
title: "Docker Support"
tags:
  - feature
---

Quartz comes shipped with a Docker image that will allow you to preview your Quartz locally without installing Node.

From your copy of Quartz, run the below one-liner to build the image and run Quartz in Docker.

```sh
docker run --rm -itp 8080:8080 -p 3001:3001 -v ./content:/usr/src/app/content $(docker build -q .)
```

Each Quartz release is also published as an image, `ghcr.io/jackyzha0/quartz`, tagged with its version (`5.4.1`), its minor version (`5.4`) and `latest`. To preview a folder of notes and your configuration with it:

```sh
docker run --rm -itp 8080:8080 -p 3001:3001 \
  -v ./content:/usr/src/app/content \
  -v ./quartz.config.yaml:/usr/src/app/quartz.config.yaml \
  ghcr.io/jackyzha0/quartz:5.4
```

Leave out the second `-v` to use Quartz's default configuration.

The preview runs as the unprivileged `node` user (UID/GID 1000). Ensure the mounted notes and configuration can be read by that user; on hosts with a different UID, adjust the input permissions rather than running the preview as root. Generated output remains writable inside the container.

> [!warning] Not to be used for production
> Serve mode is intended for local previews only.
> For production workloads, see the page on [[hosting]].
