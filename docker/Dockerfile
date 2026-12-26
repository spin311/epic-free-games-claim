ARG BASE_IMAGE=jlesage/firefox:latest
FROM ${BASE_IMAGE}

COPY rootfs/ /

ENV KEEP_APP_RUNNING=1 \
    DISPLAY_WIDTH=1280 \
    DISPLAY_HEIGHT=800

LABEL org.opencontainers.image.title="Free Game Claimer" \
      org.opencontainers.image.description="Firefox with the Free Game Claimer extension, opened from your browser" \
      org.opencontainers.image.source="https://github.com/spin311/epic-free-games-claim" \
      org.opencontainers.image.licenses="GPL-3.0"
