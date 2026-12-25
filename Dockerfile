# Page
FROM node:22-slim AS web
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY shared /app/shared
COPY frontend ./
RUN npm run build

# Server
FROM python:3.13-slim
RUN pip install --no-cache-dir uv
WORKDIR /app/backend
ENV UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never PYTHONUNBUFFERED=1
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev
COPY backend/vayupath ./vayupath
COPY --from=web /app/frontend/dist /app/frontend/dist
COPY data/demo.jsonl.gz data/routes-sample.json.gz /app/data/
RUN useradd --create-home app && mkdir -p /app/data/log && chown -R app /app/data
USER app
EXPOSE 8000
HEALTHCHECK --interval=60s --timeout=5s --start-period=30s \
  CMD ["/app/backend/.venv/bin/python", "-c", "import os,urllib.request as u; u.urlopen(f\"http://127.0.0.1:{os.environ.get('PORT','8000')}/api/health\")"]
# Hosts choose the port through PORT. One worker only: it is the single poller.
CMD ["sh", "-c", "exec .venv/bin/python -m vayupath serve --host 0.0.0.0 --port ${PORT:-8000}"]
