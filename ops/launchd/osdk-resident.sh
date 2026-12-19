#!/bin/bash
# Resident loopback OSDK server as a launchd LaunchAgent (Yataverse item 518).
# Owner: Yataverse.
#
#   ops/launchd/osdk-resident.sh install   render the plist into ~/Library/LaunchAgents (does not load)
#   ops/launchd/osdk-resident.sh load      install, then launchctl bootstrap; waits for /healthz
#   ops/launchd/osdk-resident.sh unload    launchctl bootout, then delete the Keychain token
#   ops/launchd/osdk-resident.sh status    launchd state, listener and /healthz
#   ops/launchd/osdk-resident.sh run       what launchd runs (foreground serve.mts)
#
# Defaults: port 8788, data ~/Library/Application Support/yataverse/osdk
# (internal APFS), label com.yataverse.osdk-loopback.8788. Override with
# YATAVERSE_OSDK_PORT, YATAVERSE_OSDK_DATA_DIR and YATAVERSE_OSDK_NODE.
# The server listens on 127.0.0.1 only and starts with an empty store; it
# never loads synthetic seed rows. Run it from a checkout that stays put
# (not a task worktree that gets removed): the plist records this path.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PORT="${YATAVERSE_OSDK_PORT:-8788}"
DATA_DIR="${YATAVERSE_OSDK_DATA_DIR:-$HOME/Library/Application Support/yataverse/osdk}"
LABEL="com.yataverse.osdk-loopback.${PORT}"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
LOG="${DATA_DIR}/logs/server-${PORT}.log"
DOMAIN="gui/$(id -u)"

node_bin() {
  if [[ -n "${YATAVERSE_OSDK_NODE:-}" ]]; then echo "$YATAVERSE_OSDK_NODE"; return; fi
  command -v node || { echo "node not found; set YATAVERSE_OSDK_NODE" >&2; exit 1; }
}

xml_escape() { sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/[|]/\\|/g' <<<"$1"; }

health() { /usr/bin/curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/healthz" 2>/dev/null; }

cmd_install() {
  local node; node="$(node_bin)"
  [[ -d "$REPO/node_modules/@osdk/client" ]] || { echo "run pnpm install --frozen-lockfile in $REPO first" >&2; exit 1; }
  # Placement: internal APFS under Application Support is accepted by default;
  # a missing /Volumes mount or a disk image is refused.
  "$node" "$REPO/scripts/osdk/ctl.mts" check --data-dir "$DATA_DIR" --port "$PORT" >/dev/null
  # Refuse a port that something else already listens on (any address).
  if /usr/sbin/lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1 && ! /bin/launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
    echo "port $PORT already has a listener:" >&2; /usr/sbin/lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >&2; exit 1
  fi
  mkdir -p "$DATA_DIR/logs" "$(dirname "$PLIST")"
  chmod 700 "$DATA_DIR"
  sed -e "s|@LABEL@|$(xml_escape "$LABEL")|g" -e "s|@REPO@|$(xml_escape "$REPO")|g" \
      -e "s|@PORT@|$PORT|g" -e "s|@DATA_DIR@|$(xml_escape "$DATA_DIR")|g" \
      -e "s|@NODE@|$(xml_escape "$node")|g" -e "s|@LOG@|$(xml_escape "$LOG")|g" \
      "$REPO/ops/launchd/com.yataverse.osdk-loopback.plist.template" > "$PLIST.tmp"
  /usr/bin/plutil -lint "$PLIST.tmp" >/dev/null
  mv "$PLIST.tmp" "$PLIST"
  echo "installed $PLIST (label $LABEL, repo $REPO, data $DATA_DIR, node $node)"
}

cmd_load() {
  cmd_install
  if /bin/launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then echo "$LABEL is already loaded"; else /bin/launchctl bootstrap "$DOMAIN" "$PLIST"; fi
  for _ in $(seq 1 100); do
    if health >/dev/null; then echo "loaded $LABEL"; health; echo; return; fi
    sleep 0.2
  done
  echo "$LABEL did not become healthy; see $LOG" >&2; exit 1
}

cmd_unload() {
  if /bin/launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then /bin/launchctl bootout "$DOMAIN/$LABEL"; echo "unloaded $LABEL"; else echo "$LABEL is not loaded"; fi
  for _ in $(seq 1 50); do health >/dev/null || break; sleep 0.2; done
  /usr/bin/security delete-generic-password -s yataverse-osdk-loopback -a "127.0.0.1:${PORT}" >/dev/null 2>&1 || true
  echo "Keychain token for 127.0.0.1:${PORT} removed; the plist stays at $PLIST (delete it to uninstall)"
}

cmd_status() {
  local state="not loaded"
  if /bin/launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
    state="$(/bin/launchctl print "$DOMAIN/$LABEL" | awk -F'= ' '/^\tstate = /{print $2; exit}')"
    local pid; pid="$(/bin/launchctl print "$DOMAIN/$LABEL" | awk -F'= ' '/^\tpid = /{print $2; exit}')"
    state="$state${pid:+ (pid $pid)}"
  fi
  echo "label:    $LABEL"
  echo "launchd:  $state"
  echo "plist:    $PLIST"
  echo "data:     $DATA_DIR"
  echo "listener: $(/usr/sbin/lsof -nP -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | awk 'NR>1{print $1" "$2" "$9}' | sort -u | tr '\n' ' ')"
  echo "healthz:  $(health || echo unreachable)"
}

cmd_run() {
  local node; node="$(node_bin)"
  mkdir -p "$DATA_DIR"
  cd "$REPO"
  exec "$node" "$REPO/scripts/osdk/serve.mts" --port "$PORT" --data-dir "$DATA_DIR" --token-keychain
}

case "${1:-status}" in
  install) cmd_install ;;
  load) cmd_load ;;
  unload) cmd_unload ;;
  status) cmd_status ;;
  run) cmd_run ;;
  *) echo "usage: $0 install|load|unload|status|run" >&2; exit 2 ;;
esac
