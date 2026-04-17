#!/usr/bin/env bash
# deploy.sh — Deploy HAPI remote stack (hub + proxy + runner + viewer) via launchd
#
# Usage:
#   ./deploy.sh                    # deploy all services
#   ./deploy.sh --uninstall        # remove all services
#   ./deploy.sh --status           # check service status
#
# Prerequisites:
#   - hapi installed (npm i -g @twsxtd/hapi)
#   - claude installed (~/.local/bin/claude)
#   - Tailscale installed and logged in
#   - npm install (in this project directory)

set -euo pipefail

# ── Colors ──
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
info()  { echo -e "${CYAN}[INFO]${NC}  $*"; }
ok()    { echo -e "${GREEN}[ OK ]${NC}  $*"; }
warn()  { echo -e "${YELLOW}[WARN]${NC}  $*"; }
fail()  { echo -e "${RED}[FAIL]${NC}  $*"; }

# ── Resolve project dir (where this script lives) ──
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

# ── Parse args ──
ACTION="deploy"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --uninstall) ACTION="uninstall"; shift ;;
    --status)    ACTION="status"; shift ;;
    -h|--help)
      echo "Usage: $0 [--uninstall | --status]"
      exit 0 ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done

# ── Constants ──
HOME_DIR="$HOME"
LAUNCH_DIR="$HOME_DIR/Library/LaunchAgents"
LOG_DIR="$HOME_DIR/.hapi/logs"
HAPI_SETTINGS="$HOME_DIR/.hapi/settings.json"

LABELS=(com.hapi.hub com.hapi.proxy com.hapi.runner com.hapi.viewer)

# ── Status mode ──
if [[ "$ACTION" == "status" ]]; then
  echo ""
  info "=== HAPI Remote Services ==="
  for label in "${LABELS[@]}"; do
    line=$(launchctl list 2>/dev/null | grep "$label" || echo "- - $label (not loaded)")
    pid=$(echo "$line" | awk '{print $1}')
    exit_code=$(echo "$line" | awk '{print $2}')
    if [[ "$pid" == "-" ]]; then
      warn "$label: not running (last exit: $exit_code)"
    else
      ok "$label: PID $pid"
    fi
  done
  echo ""
  info "=== Ports ==="
  for port in 3006 3007 3016; do
    listen=$(lsof -i ":$port" -P 2>/dev/null | grep LISTEN || true)
    if [[ -n "$listen" ]]; then
      proc=$(echo "$listen" | awk '{print $1}')
      addr=$(echo "$listen" | awk '{print $9}')
      ok ":$port → $proc ($addr)"
    else
      warn ":$port — nothing listening"
    fi
  done
  echo ""
  TS_IP=$(tailscale ip -4 2>/dev/null || echo "not running")
  info "Tailscale IP: $TS_IP"
  exit 0
fi

# ── Uninstall mode ──
if [[ "$ACTION" == "uninstall" ]]; then
  info "Uninstalling HAPI remote services..."
  for label in "${LABELS[@]}"; do
    plist="$LAUNCH_DIR/${label}.plist"
    if [[ -f "$plist" ]]; then
      launchctl unload "$plist" 2>/dev/null && ok "unloaded $label" || warn "$label was not loaded"
      rm "$plist"
      ok "removed $plist"
    fi
  done
  ok "Done. HAPI hub, proxy, runner, viewer all stopped."
  exit 0
fi

# ══════════════════════════════════════════
# ── Deploy mode ──
# ══════════════════════════════════════════

info "Deploying HAPI remote stack..."
echo ""

# ── Detect tools ──
HAPI_BIN=$(which hapi 2>/dev/null || true)
[[ -z "$HAPI_BIN" ]] && { fail "hapi not installed. Run: npm i -g @twsxtd/hapi"; exit 1; }
ok "hapi: $HAPI_BIN"

CLAUDE_BIN=$(which claude 2>/dev/null || echo "$HOME_DIR/.local/bin/claude")
ok "claude: $CLAUDE_BIN"

NODE_BIN=$(which node 2>/dev/null || true)
[[ -z "$NODE_BIN" ]] && { fail "node not installed"; exit 1; }
ok "node: $NODE_BIN"

TS_IP=$(tailscale ip -4 2>/dev/null || true)
[[ -n "$TS_IP" ]] && ok "Tailscale: $TS_IP" || warn "Tailscale not running"

# ── Ensure npm deps ──
if [[ ! -d "$SCRIPT_DIR/node_modules" ]]; then
  info "Installing npm dependencies..."
  (cd "$SCRIPT_DIR" && npm install --production)
fi

# ── Read HAPI token ──
VIEWER_TOKEN=""
if [[ -f "$HAPI_SETTINGS" ]]; then
  VIEWER_TOKEN=$(python3 -c "
import json
try:
    d = json.load(open('$HAPI_SETTINGS'))
    print(d.get('cliApiToken', ''))
except: pass
" 2>/dev/null || true)
fi

# ── Build PATH ──
FULL_PATH="$HOME_DIR/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

# ── Kill stale processes on our ports ──
info "Checking ports..."
for port in 3006 3007 3016; do
  pid=$(lsof -ti ":$port" 2>/dev/null || true)
  if [[ -n "$pid" ]]; then
    warn "Port $port occupied by PID $pid, killing..."
    kill "$pid" 2>/dev/null || true
    sleep 1
  fi
done

# ── Unload existing plists ──
for label in "${LABELS[@]}"; do
  plist="$LAUNCH_DIR/${label}.plist"
  [[ -f "$plist" ]] && { launchctl unload "$plist" 2>/dev/null || true; }
done

# ── Create dirs ──
mkdir -p "$LAUNCH_DIR" "$LOG_DIR"

# ── Plist: Hub (internal, port 3016, localhost only) ──
info "Writing com.hapi.hub.plist (port 3016, localhost)..."
cat > "$LAUNCH_DIR/com.hapi.hub.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.hapi.hub</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/caffeinate</string>
    <string>-dimsu</string>
    <string>$HAPI_BIN</string>
    <string>hub</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$FULL_PATH</string>
    <key>HOME</key>
    <string>$HOME_DIR</string>
    <key>HAPI_CLAUDE_PATH</key>
    <string>$CLAUDE_BIN</string>
    <key>HAPI_LISTEN_HOST</key>
    <string>127.0.0.1</string>
    <key>HAPI_LISTEN_PORT</key>
    <string>3016</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/hub-stdout.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/hub-stderr.log</string>
</dict>
</plist>
PLIST
ok "com.hapi.hub.plist"

# ── Plist: Proxy (public, port 3006) ──
info "Writing com.hapi.proxy.plist (port 3006, 0.0.0.0)..."
cat > "$LAUNCH_DIR/com.hapi.proxy.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.hapi.proxy</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/caffeinate</string>
    <string>-dimsu</string>
    <string>$NODE_BIN</string>
    <string>$SCRIPT_DIR/proxy.js</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$FULL_PATH</string>
    <key>HOME</key>
    <string>$HOME_DIR</string>
    <key>PROXY_PORT</key>
    <string>3006</string>
    <key>PROXY_HOST</key>
    <string>0.0.0.0</string>
    <key>HUB_PORT</key>
    <string>3016</string>
    <key>HUB_HOST</key>
    <string>127.0.0.1</string>
  </dict>
  <key>WorkingDirectory</key>
  <string>$SCRIPT_DIR</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/proxy-stdout.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/proxy-stderr.log</string>
</dict>
</plist>
PLIST
ok "com.hapi.proxy.plist"

# ── Plist: Runner ──
info "Writing com.hapi.runner.plist..."
cat > "$LAUNCH_DIR/com.hapi.runner.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.hapi.runner</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/caffeinate</string>
    <string>-dimsu</string>
    <string>$HAPI_BIN</string>
    <string>runner</string>
    <string>start-sync</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$FULL_PATH</string>
    <key>HOME</key>
    <string>$HOME_DIR</string>
    <key>HAPI_CLAUDE_PATH</key>
    <string>$CLAUDE_BIN</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/runner-stdout.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/runner-stderr.log</string>
</dict>
</plist>
PLIST
ok "com.hapi.runner.plist"

# ── Plist: Viewer (port 3007) ──
info "Writing com.hapi.viewer.plist (port 3007)..."
cat > "$LAUNCH_DIR/com.hapi.viewer.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.hapi.viewer</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/caffeinate</string>
    <string>-dimsu</string>
    <string>$NODE_BIN</string>
    <string>$SCRIPT_DIR/viewer/server.js</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$FULL_PATH</string>
    <key>HOME</key>
    <string>$HOME_DIR</string>
    <key>HAPI_CLAUDE_PATH</key>
    <string>$CLAUDE_BIN</string>
    <key>VIEWER_PORT</key>
    <string>3007</string>
    <key>VIEWER_HOST</key>
    <string>0.0.0.0</string>
    <key>VIEWER_TOKEN</key>
    <string>$VIEWER_TOKEN</string>
  </dict>
  <key>WorkingDirectory</key>
  <string>$SCRIPT_DIR/viewer</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/viewer-stdout.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/viewer-stderr.log</string>
</dict>
</plist>
PLIST
ok "com.hapi.viewer.plist"

# ── Load services (hub first, then proxy) ──
echo ""
info "Loading services..."
launchctl load "$LAUNCH_DIR/com.hapi.hub.plist" && ok "hub loaded"
sleep 2  # wait for hub to bind port
launchctl load "$LAUNCH_DIR/com.hapi.proxy.plist" && ok "proxy loaded"
launchctl load "$LAUNCH_DIR/com.hapi.runner.plist" && ok "runner loaded"
launchctl load "$LAUNCH_DIR/com.hapi.viewer.plist" && ok "viewer loaded"

# ── Verify ──
sleep 3
echo ""
info "=== Verification ==="

# Hub (internal)
HUB_CODE=$(curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3016 2>/dev/null || echo "000")
[[ "$HUB_CODE" == "200" ]] && ok "Hub (127.0.0.1:3016): running" || fail "Hub: HTTP $HUB_CODE — check $LOG_DIR/hub-stderr.log"

# Proxy (public)
PROXY_CODE=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:3006 2>/dev/null || echo "000")
[[ "$PROXY_CODE" == "200" ]] && ok "Proxy (0.0.0.0:3006): running" || fail "Proxy: HTTP $PROXY_CODE — check $LOG_DIR/proxy-stderr.log"

# Quote injection
INJECT_CHECK=$(curl -s -H "Accept: text/html" http://localhost:3006 2>/dev/null | grep -c 'quote-inject.js' || true)
[[ "$INJECT_CHECK" -ge 1 ]] && ok "Quote injection: active" || fail "Quote injection: not found in HTML"

# Viewer
VIEWER_CODE=$(curl -s -o /dev/null -w "%{http_code}" http://localhost:3007 2>/dev/null || echo "000")
[[ "$VIEWER_CODE" == "200" ]] && ok "Viewer (0.0.0.0:3007): running" || fail "Viewer: HTTP $VIEWER_CODE — check $LOG_DIR/viewer-stderr.log"

# Tailscale
if [[ -n "$TS_IP" ]]; then
  TS_CODE=$(curl -s -o /dev/null -w "%{http_code}" "http://$TS_IP:3006" 2>/dev/null || echo "000")
  [[ "$TS_CODE" == "200" ]] && ok "Tailscale remote: http://$TS_IP:3006" || fail "Tailscale remote: HTTP $TS_CODE"
fi

# ── Summary ──
echo ""
echo "════════════════════════════════════════════════"
echo "  HAPI Remote — deployed"
echo ""
echo "  Hub (internal):  http://127.0.0.1:3016"
echo "  Proxy (public):  http://localhost:3006"
echo "  Viewer:          http://localhost:3007"
if [[ -n "$TS_IP" ]]; then
  echo ""
  echo "  Remote access:   http://$TS_IP:3006"
  echo "  Remote viewer:   http://$TS_IP:3007"
fi
echo ""
echo "  Logs:   $LOG_DIR/"
echo "  Status: $0 --status"
echo "  Remove: $0 --uninstall"
echo "════════════════════════════════════════════════"
