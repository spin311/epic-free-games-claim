#!/usr/bin/env bash
# Starts the image given as $1 with an empty profile: its page must answer and Free Game Claimer must
# be installed and active, before and after a restart.
set -euo pipefail

IMAGE="$1"
NAME="fgc-smoke-$$"
ADDON_ID="{116f2aed-395e-42cd-8bf1-1b221519911d}"
TIMEOUT_SECONDS=180

trap 'docker rm -fv "$NAME" >/dev/null 2>&1 || true' EXIT

addonVersion() {
  docker exec "$NAME" cat /config/profile/extensions.json 2>/dev/null |
    jq -r --arg id "$ADDON_ID" '.addons[] | select(.id == $id and .active) | .version' 2>/dev/null || true
}

pageAnswers() {
  curl -fsS -m 5 -o /dev/null "http://$(docker port "$NAME" 5800/tcp | head -1)/" 2>/dev/null
}

isFirefoxRunning() {
  docker exec "$NAME" pgrep -f /usr/lib/firefox/firefox >/dev/null 2>&1
}

waitUntilReady() {
  local deadline=$((SECONDS + TIMEOUT_SECONDS)) version
  while ((SECONDS < deadline)); do
    version="$(addonVersion)"
    if [[ -n "$version" ]] && isFirefoxRunning && pageAnswers; then
      echo "ok: $1, Free Game Claimer $version active"
      return
    fi
    sleep 2
  done
  echo "FAILED: $1, not ready after ${TIMEOUT_SECONDS}s" >&2
  docker logs --tail 40 "$NAME" >&2
  exit 1
}

docker run -d --name "$NAME" -p 127.0.0.1::5800 "$IMAGE" >/dev/null
waitUntilReady "first start"
docker restart -t 30 "$NAME" >/dev/null
waitUntilReady "after a restart"
