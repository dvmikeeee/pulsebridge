# Build context: repository root (see docker-compose.yml).
#   docker build -f web-app/Dockerfile -t pulsebridge-web .

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

COPY web-app/requirements.txt /app/web-app/requirements.txt
RUN pip install --no-cache-dir -r /app/web-app/requirements.txt

COPY shared/overlay /app/shared/overlay
# Copy only runtime files so a local web-app/.venv never ends up in the image.
COPY web-app/main.py /app/web-app/main.py
COPY web-app/static /app/web-app/static

RUN useradd --create-home --uid 10001 pulsebridge \
    && chown -R pulsebridge:pulsebridge /app

USER pulsebridge
WORKDIR /app/web-app

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=4s --start-period=8s --retries=3 \
    CMD ["python", "-c", "import sys, urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=3).status == 200 else 1)"]

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips=*"]
