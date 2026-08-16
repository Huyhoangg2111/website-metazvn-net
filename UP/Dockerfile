# Build stage
FROM node:22-trixie-slim AS build
WORKDIR /app
ENV PUPPETEER_SKIP_DOWNLOAD=true

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm ci

# Copy source code
COPY . .

# Build the project
RUN npm run build

# Production stage
FROM node:22-trixie-slim
WORKDIR /app

ENV PORT=80
ENV NODE_ENV=production
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV DATABASE_PATH=/app/data/database.db
ENV TRACKING_DATA_DIR=/app/data/trackingbot
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
ENV TESSERACT_LANG=eng

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    chromium \
    ca-certificates \
    fonts-liberation \
    fonts-noto-cjk \
    fonts-noto-color-emoji \
    tesseract-ocr \
    tesseract-ocr-eng \
    wget \
    dumb-init \
  && rm -rf /var/lib/apt/lists/*

# Copy package files
COPY package*.json ./

# Install only production dependencies
RUN npm ci --omit=dev

# Copy built frontend assets from build stage
COPY --from=build /app/dist ./dist

# Copy backend files
COPY server.js ./server.js
COPY server ./server

RUN mkdir -p /app/data/trackingbot/uploads /usr/share/tesseract-ocr/4.00/tessdata \
  && cp -n /app/server/trackingbot/eng.traineddata /usr/share/tesseract-ocr/4.00/tessdata/ 2>/dev/null || true

# Create a non-root group and user
RUN groupadd -r appgroup && useradd -r -g appgroup -d /home/appuser -m appuser && \
    chown -R appuser:appgroup /app /home/appuser

# Expose Express port
EXPOSE 80

# Switch to non-root user
USER appuser

# Healthcheck using native Node fetch
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://localhost:' + (process.env.PORT || 80) + '/healthz').then(r => r.ok ? process.exit(0) : process.exit(1)).catch(() => process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "server.js"]
