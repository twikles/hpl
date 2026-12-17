# Contexte de build : racine du dépôt.
FROM rust:1.97-bookworm AS build
WORKDIR /src
COPY . .
RUN cargo build --release -p hpl-server

FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --home-dir /data hpl \
    && mkdir -p /data && chown hpl:hpl /data
COPY --from=build /src/target/release/hpl-server /usr/local/bin/hpl-server
USER hpl
ENV DB_PATH=/data/hpl.db PORT=8787
VOLUME /data
EXPOSE 8787
CMD ["hpl-server"]
