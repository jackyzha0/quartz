FROM node:22-slim AS builder

# Install git and the HTTPS/SSH transports used by plugin repositories.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git openssh-client && rm -rf /var/lib/apt/lists/*

WORKDIR /usr/src/app
COPY package.json .
COPY package-lock.json* .
COPY .npmrc* .
COPY quartz/ ./quartz/
COPY quartz.lock.json* .
RUN npm install; npx quartz plugin install

FROM node:22-slim
# Quartz writes its generated site and plugin/cache data under the workdir.
RUN install -d -o node -g node /usr/src/app
WORKDIR /usr/src/app
COPY --from=builder --chown=node:node /usr/src/app/ /usr/src/app/
COPY --chown=node:node . .
USER node
CMD ["npx", "quartz", "build", "--serve"]
