FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

FROM alpine:3 AS wacrawl
ARG TARGETARCH
RUN case "$TARGETARCH" in \
      arm64) checksum=353197b4eb0e53732c783713e85977d2006d94106095ef0d5bf2964a70d3d18e ;; \
      amd64) checksum=0ae3e4e3a892f884e4f08ec8cf37ccf934b1fc261a26a3084d98e0420bbc80e6 ;; \
      *) exit 1 ;; \
    esac && \
    wget -q -O /tmp/wacrawl.tar.gz "https://github.com/openclaw/wacrawl/releases/download/v0.5.1/wacrawl_0.5.1_linux_${TARGETARCH}.tar.gz" && \
    echo "$checksum  /tmp/wacrawl.tar.gz" | sha256sum -c - && \
    tar -xzf /tmp/wacrawl.tar.gz -C /usr/local/bin ./wacrawl

FROM oven/bun:1
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/*.ts ./
COPY --from=build /app/package.json ./
COPY --from=wacrawl /usr/local/bin/wacrawl /usr/local/bin/wacrawl
EXPOSE 3000
CMD ["bun", "run", "start"]
