# Dockerfile for MIMOX BUILDER AI - Production
# Builds the Next.js app with standalone output and runs it as a non-root user.
# Secrets (.env, DATABASE_URL, JWT_SECRET, ...) are NOT copied into the image;
# they must be supplied as environment variables at runtime.
FROM node:20-alpine AS builder

WORKDIR /app

# Install build dependencies for native modules
RUN apk add --no-cache python3 make g++ git

# Copy dependency files
COPY app/package.json app/package-lock.json ./
RUN npm ci

# Copy source code and build Next.js for production (standalone output)
COPY app/ ./
RUN npm run build

# Production stage
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3200
ENV HOSTNAME="0.0.0.0"

# Create non-root user
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

# Copy standalone server output
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json

# NOTE: .env is intentionally NOT copied. All configuration (DATABASE_URL,
# JWT_SECRET, NEXTAUTH_SECRET, ...) must be provided as environment variables
# at runtime. The container refuses to boot if required vars are missing.

# Create workspace directory outside app root for project isolation
RUN mkdir -p /mimox-workspaces && \
    chown -R nextjs:nodejs /mimox-workspaces /app

USER nextjs

EXPOSE 3200

# Liveness probe: the container is alive when the standalone server answers.
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://localhost:3200/api/health/live || exit 1

# Standalone output produces a self-contained server.js
CMD ["node", "server.js"]
