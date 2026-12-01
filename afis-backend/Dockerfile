# Build stage
FROM node:20-alpine AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm ci

# Copy source code
COPY . .

# Build TypeScript
RUN npm run build

# Production stage
FROM node:20-alpine AS production

WORKDIR /app

# Create non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S afis -u 1001

# Copy package files
COPY package*.json ./

# Install only production dependencies
RUN npm ci --only=production && npm cache clean --force

# Copy built files from builder stage
COPY --from=builder --chown=afis:nodejs /app/dist ./dist

# Copy any additional files needed at runtime
COPY --chown=afis:nodejs .env.example .env.example

# Default container port to match EXPOSE 3000 and reverse proxy
ENV PORT=3000

# Switch to non-root user
USER afis

# Expose port
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3000/health/live', (res) => { if (res.statusCode !== 200) process.exit(1) })" || exit 1

# Start application
CMD ["node", "dist/app.js"]