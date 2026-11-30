FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core fontconfig && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
RUN npm ci --ignore-scripts && test -s /usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf
ENV NODE_ENV=production
CMD ["node", "scripts/pasarela-controlled-story-v1.js"]
