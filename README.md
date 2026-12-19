# cookie-audit

Self-hosted cookie-banner & post-reject tracker auditor inspired by OpenDingo's 2026 research. Paste any URL, auto-reject cookies, reload in the same browser context, diff what still fires, and log every occurrence to SQLite.

Built as a TypeScript monorepo with:
- **Engine (`apps/engine`)**: Playwright scanner, SSRF guard, SQLite logger, REST API, and **MCP server** (Streamable HTTP + `stdio`) for LLM agents.
- **Web / Android APK (`apps/web`)**: React + Vite UI configured for **Capacitor** so GitHub Actions builds a thin-client Android APK that talks to your engine over LAN, Tailscale, or HTTPS.
- **Shared (`packages/shared`)**: Zod schemas and TypeScript types shared by API, MCP, and UI.

## Quick start (Docker Compose)

```bash
git init && git add . && git commit -m "Initial scaffold"
docker compose up --build
```

The engine listens on `http://localhost:3001`:
- `GET /api/health` — status check
- `POST /api/scans` — run a scan (`{ url, useGpc?, proxyUrl?, waitMs? }`)
- `GET /api/scans` — list recent occurrences
- `GET /api/scans/:id` — full summary + diffs (add `?raw=1` for raw requests)
- `GET /api/diff?a=<id>&b=<id>` — compare two scans
- `POST /mcp` — MCP Streamable HTTP endpoint for LLM agents

## Run the web UI locally

```bash
npm install
npm run build:shared
npm run dev:web
```

In the UI settings bar, point **Engine URL** at your Docker host (e.g., `http://192.168.1.x:3001` or your Tailscale URL).

## Connect an LLM agent (MCP)

**Local `stdio` mode:**

```json
{
  "mcpServers": {
    "cookie-audit": {
      "command": "npm",
      "args": ["--workspace=apps/engine", "run", "mcp:stdio"],
      "env": {
        "DB_PATH": "./data/cookie-audit.db"
      }
    }
  }
}
```

**Remote HTTP mode:** Point your MCP client at `http://<your-host>:3001/mcp`.

Exposed tools:
- `scan_url(url, options)`
- `get_scan_history(url, limit)`
- `diff_scans(scan_id_a, scan_id_b)`
- `list_flagged_sites(min_post_reject_count, limit)`
- `get_scan_raw(scan_id, limit)`

## Build the Android APK via GitHub Actions

Push this repo to GitHub on `main`. The included workflow `.github/workflows/build-apk.yml` installs dependencies, builds `apps/web`, syncs Capacitor Android, runs `./gradlew assembleDebug`, and uploads `app-debug.apk` as a workflow artifact.

## Notes

- **Geo-IP matters**: Many sites hide strict GDPR banners from US IPs. Pass `proxyUrl` (or set `DEFAULT_PROXY_URL`) pointing at an EU exit node to test EU consent behavior.
- **Confirmed clicks only**: Unconfirmed clicks (`unconfirmed`, `no_banner`, `blocked`) are logged separately so they never skew post-reject failure counts.
- **SSRF protection**: Private/RFC1918/loopback IPs are blocked by default (`ALLOW_PRIVATE_IPS=false`).
