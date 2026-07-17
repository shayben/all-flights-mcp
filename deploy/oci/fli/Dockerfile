FROM python:3.12-slim

ARG FLI_COMMIT=121d34fea056dc513258958c4262cb5a4cc033c1

RUN pip install --no-cache-dir \
    "flights[mcp] @ https://github.com/punitarani/fli/archive/${FLI_COMMIT}.zip" \
    "httpx[socks]" \
    && useradd --no-create-home --shell /bin/false appuser

ENV HOST=0.0.0.0 \
    PORT=8000 \
    HOME=/tmp \
    XDG_CONFIG_HOME=/tmp/.config \
    PYTHONUNBUFFERED=1

USER appuser
EXPOSE 8000
CMD ["fli-mcp-http"]
