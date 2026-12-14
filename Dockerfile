FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium ca-certificates fonts-liberation dumb-init && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --chown=node:node *.mjs ./
COPY --chown=node:node public ./public
ENV NODE_ENV=production HOST=0.0.0.0 PORT=10000 CARTWISE_BLINKIT_HEADLESS=true CARTWISE_BLINKIT_CHROME_PATH=/usr/bin/chromium
USER node
EXPOSE 10000
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "server.mjs"]
