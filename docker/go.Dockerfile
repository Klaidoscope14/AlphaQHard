# Builds one Go service (SERVICE = control | notification | optimisation | account).
FROM golang:1.26.12-bookworm AS build
ARG SERVICE
WORKDIR /src
COPY services/go/kit /kit
COPY services/go/${SERVICE} ./
# Downloads and compiled packages are kept between builds.
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /service .

FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /app
COPY --from=build /service /app/service
COPY config /app/config
ENTRYPOINT ["/app/service"]
