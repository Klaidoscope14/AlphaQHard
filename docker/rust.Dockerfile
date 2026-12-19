# Builds one Rust service (BIN = ingestion | cost | limit) for ARM64 (Graviton).
FROM rust:1.99-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates crates
COPY proxy proxy
COPY services/rust services/rust
# All three at once, as they share most of their code: the second and third
# image find this step already done. Downloads and compiled libraries are kept
# between builds. Cargo goes by a file's date, which can be older than what is
# kept (after going back to earlier code), so our own files are dated now.
RUN --mount=type=cache,target=/usr/local/cargo/registry --mount=type=cache,id=aq-rust-target,target=/src/target,sharing=locked \
    find crates proxy services -name '*.rs' -exec touch {} + && \
    cargo build --release --locked -p ingestion -p cost -p limit && \
    mkdir /out && cp target/release/ingestion target/release/cost target/release/limit /out/

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
RUN useradd --system --uid 10001 app
WORKDIR /app
ARG BIN
COPY --from=build /out/${BIN} /app/service
COPY config /app/config
USER app
ENTRYPOINT ["/app/service"]
