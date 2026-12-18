# Runner image for SANDBOX_MODE=docker.  Build with:  docker build -t codejudge-runner ./docker
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 g++ nodejs coreutils \
    && rm -rf /var/lib/apt/lists/*
COPY cj-run /usr/local/bin/cj-run
RUN chmod 755 /usr/local/bin/cj-run
USER 65534:65534
