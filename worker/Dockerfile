# Use the approved local Linux base image (override with an immutable digest in production builds).
ARG BASE_IMAGE=node:24-bookworm-slim
FROM ${BASE_IMAGE}
ARG CLAUDE_CODE_VERSION
RUN test -n "$CLAUDE_CODE_VERSION" && \
    apt-get update && apt-get install -y --no-install-recommends git ca-certificates && \
    rm -rf /var/lib/apt/lists/* && \
    npm install --global "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}"
WORKDIR /workspace
# Factory supplies the ordinary host UID/GID, environment, mounts and Claude options.
ENTRYPOINT ["claude"]
