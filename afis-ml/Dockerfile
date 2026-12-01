# Production Dockerfile for AFIS ML Service (Python / FastAPI)
# Spec: AFIS MASTER PROMPTS (v2) - Non-root execution with healthcheck

FROM python:3.11-slim as builder

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir --user -r requirements.txt

# --- Final Production Stage ---
FROM python:3.11-slim

WORKDIR /app

# Create non-root system user
RUN groupadd -r afisgroup && useradd -r -g afisgroup -d /app afisuser

# Copy installed wheels from builder
COPY --from=builder /root/.local /home/afisuser/.local
ENV PATH=/home/afisuser/.local/bin:$PATH

COPY . /app
RUN chown -R afisuser:afisgroup /app

USER afisuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python3 -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health/live').read()" || exit 1

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
