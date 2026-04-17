# hapi-remote

Remote access stack for [HAPI](https://github.com/tiann/hapi) — use Claude Code from your phone or any device via Tailscale.

## Features

- **Reverse proxy** with JS injection — adds text-selection quote to HAPI's web UI (ChatGPT-style)
- **Session viewer** — browse all local Claude Code session history, import into HAPI, resume conversations
- **One-click deploy** — launchd services with `caffeinate` for always-on background operation
- **Tailscale-native** — no port forwarding, no public exposure, encrypted WireGuard tunnel

## Architecture

```
Phone/Tablet (Tailscale)
    │
    ├─ :3006  proxy ──→ :3016  HAPI hub (localhost only)
    │         ↑ injects quote-inject.js into HTML
    │
    └─ :3007  viewer (browse/import Claude Code sessions)
    
    + runner (background, manages claude CLI sessions)
```

## Quick Start

```bash
# 1. Prerequisites
npm i -g @twsxtd/hapi        # HAPI
brew install tailscale        # Tailscale (or download from tailscale.com)

# 2. Clone and install
git clone https://github.com/pywang5011/hapi-remote.git
cd hapi-remote
npm install

# 3. Deploy (creates launchd services, starts everything)
chmod +x deploy.sh
./deploy.sh

# 4. Access from phone
# Open http://<tailscale-ip>:3006 in browser
```

## Usage

### Deploy

```bash
./deploy.sh              # deploy all services
./deploy.sh --status     # check service status
./deploy.sh --uninstall  # remove all services
```

### Manual start (without launchd)

```bash
npm start                # start proxy + viewer together
npm run proxy            # proxy only
npm run viewer           # viewer only
```

### Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PROXY_PORT` | `3006` | Proxy listen port (public) |
| `PROXY_HOST` | `0.0.0.0` | Proxy listen host |
| `HUB_PORT` | `3016` | HAPI hub internal port |
| `HUB_HOST` | `127.0.0.1` | HAPI hub internal host |
| `VIEWER_PORT` | `3007` | Viewer listen port |
| `VIEWER_HOST` | `0.0.0.0` | Viewer listen host |
| `VIEWER_TOKEN` | _(from settings)_ | Bearer token for viewer API |

## Text Selection Quote

Select any text in a HAPI conversation message → a floating **"Quote"** button appears → click to insert quoted text (`> ...`) into the composer input.

Works on both desktop and mobile (touch long-press selection).

## Gotchas

1. **HAPI ignores `--host`/`--port` CLI flags** — must use `HAPI_LISTEN_HOST` / `HAPI_LISTEN_PORT` env vars
2. **launchd has no shell environment** — plists must set `PATH`, `HOME`, `HAPI_CLAUDE_PATH` explicitly
3. **Runner must use `start-sync`** not `start --foreground` — the latter daemonizes and causes launchd restart loops
4. **`caffeinate -dimsu`** wraps all services to prevent sleep interruption
5. **Kill stale processes** before deploying — port conflicts cause `EADDRINUSE` crash loops

## License

MIT
