#!/usr/bin/env bash
# Starts the image given as $1 with an empty profile: its page must answer, Firefox must keep running and Free Game
# Claimer must be installed and active, before and after a restart. Another website must not reach the page.
set -euo pipefail

IMAGE="$1"
NAME="fgc-smoke-$$"
ADDON_ID="{116f2aed-395e-42cd-8bf1-1b221519911d}"
TIMEOUT_SECONDS=180
STEADY_SECONDS=20

trap 'docker rm -fv "$NAME" >/dev/null 2>&1 || true' EXIT

fail() {
  echo "FAILED: $1" >&2
  docker logs --tail 40 "$NAME" >&2
  exit 1
}

addonVersion() {
  docker exec "$NAME" cat /config/profile/extensions.json 2>/dev/null |
    jq -r --arg id "$ADDON_ID" '.addons[] | select(.id == $id and .active) | .version' 2>/dev/null || true
}

address() {
  docker port "$NAME" 5800/tcp | head -1
}

pageAnswers() {
  curl -fsS -m 5 -o /dev/null "http://$(address)/" 2>/dev/null
}

firefoxPid() {
  docker exec "$NAME" pgrep -o -f /usr/lib/firefox/firefox 2>/dev/null || true
}

waitUntilReady() {
  local deadline=$((SECONDS + TIMEOUT_SECONDS)) version pid
  while ((SECONDS < deadline)); do
    version="$(addonVersion)"
    pid="$(firefoxPid)"
    if [[ -n "$version" && -n "$pid" ]] && pageAnswers; then
      # A Firefox that crashes is started again at once, so one look isn't enough.
      sleep "$STEADY_SECONDS"
      [[ "$(firefoxPid)" == "$pid" ]] || fail "$1, Firefox did not keep running"
      echo "ok: $1, Free Game Claimer $version active"
      return
    fi
    sleep 2
  done
  fail "$1, not ready after ${TIMEOUT_SECONDS}s"
}

# The HTTP status a browser gets that opens the screen's WebSocket from the page $1, through the address $2.
socketStatus() {
  curl -s -m 3 -o /dev/null -w '%{http_code}' -H "Origin: $1" -H "Host: $2" \
    -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
    -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' -H 'Sec-WebSocket-Protocol: binary' \
    "http://$(address)/websockify" || true
}

expectSocket() {
  local status
  status="$(socketStatus "$2" "$3")"
  [[ "$status" == "$1" ]] || fail "the socket answered $status to $2 through $3, not $1"
}

docker run -d --name "$NAME" -p 127.0.0.1::5800 "$IMAGE" >/dev/null
waitUntilReady "first start"
docker restart -t 30 "$NAME" >/dev/null
waitUntilReady "after a restart"

expectSocket 101 http://localhost:5800 localhost:5800
expectSocket 101 http://192.168.1.5:5800 192.168.1.5:5800
expectSocket 403 https://example.com localhost:5800
expectSocket 403 null localhost:5800
expectSocket 403 http://example.com:5800 example.com:5800
curl -fsS -m 5 -D - -o /dev/null "http://$(address)/" | grep -qi "frame-ancestors 'self'" || fail "another website can show the page in a frame"
echo "ok: only its own page reaches Firefox"
