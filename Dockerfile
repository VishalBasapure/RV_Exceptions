FROM node:22-alpine AS base

WORKDIR /app
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci || npm install
COPY frontend/ .
RUN npm run build

EXPOSE 3000
CMD ["sh", "-c", "npx next start -p ${PORT:-3000}"]
