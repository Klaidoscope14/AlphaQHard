# Builds one Rust service (BIN = ingestion | cost | limit) for ARM64 (Graviton).
FROM rust:1.99-bookworm AS build
ARG BIN
WORKDIR /src
COPY . .
RUN cargo build --release -p ${BIN} && cp target/release/${BIN} /service

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
RUN useradd --system --uid 10001 app
WORKDIR /app
COPY --from=build /service /app/service
COPY config /app/config
USER app
ENTRYPOINT ["/app/service"]
