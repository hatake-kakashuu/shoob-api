FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY server.js ./
COPY lib ./lib

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=6767

EXPOSE 6767

CMD ["node", "server.js"]
