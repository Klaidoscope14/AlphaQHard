# The AI/ML layer. CMD picks the role: "serve" (API, also the AgentCore Runtime
# image) or "detect" (spike detector loop).
FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:0.13.9 /uv /usr/local/bin/uv
RUN useradd --system --uid 10001 app
WORKDIR /app
COPY ai/pyproject.toml ai/uv.lock ai/README.md ./
RUN --mount=type=cache,target=/root/.cache/uv UV_LINK_MODE=copy uv sync --frozen --no-dev --no-install-project
COPY ai/src ./src
COPY config /app/config
ENV PYTHONPATH=/app/src PRICES_FILE=/app/config/prices.json AI_HOST=0.0.0.0 AI_PORT=8080 PATH=/app/.venv/bin:$PATH
USER app
EXPOSE 8080
ENTRYPOINT ["python", "-m", "ai"]
CMD ["serve"]
