# jellystat-mcp

MCP connector for a self-hosted [Jellystat](https://github.com/CyferShepard/Jellystat) 1.1.12 instance (Jellyfin and Emby watch statistics). It speaks stdio, and stateless Streamable HTTP on localhost.

Jellystat is MIT software from CyferShepard/Jellystat, commit `e0a38eeeff4c4bbaba60abad5f76e8a54415d1a8`. This connector is MIT. It does not copy Jellystat source or `backend/swagger.json`. It is not affiliated with CyferShepard.

`spec/api-inventory.json` is a hand-written inventory: method, path, operation id, and a short purpose in our own words. It records 1.1.12, that commit, MIT, a sha256 over the backend route files, and `routeTreeSha256`. `scripts/gen-operations.mjs` maps every inventory route onto a tool action or an exclusion and writes `src/operations.ts` and `jellystat.routes.json`. A route that is neither mapped nor excluded fails generation. Do not edit `src/operations.ts` by hand. `npm run ci` runs the generator with `--check`.

The API key is sent as the header `x-api-token`. That name is the one `authenticate()` reads in `backend/server.js` (`req.headers["x-api-token"]`, with `req.query.apiKey` as a second option). A missing credential is HTTP 401. An unknown key is HTTP 403. When no keys exist, Jellystat returns HTTP 404 `{ "message": "No API keys configured" }`. This client sends only the header. It never puts the key in the URL. Jellystat also accepts `Authorization: Bearer` JWTs from the login form. This connector does not use that path.

Create the key in the Jellystat UI under Settings. The Swagger UI on a running instance is `/swagger/`.

## Setup

```bash
npm install
npm run ci
npm start
npm run start:http
```

`npm start` speaks stdio. `npm run start:http` serves Streamable HTTP at `http://127.0.0.1:3000/mcp` and `GET /health`. HTTP mode has no authentication of its own. Keep it on localhost. If Jellystat is already on port 3000, set `PORT` to another port.

```json
{
  "mcpServers": {
    "jellystat": {
      "command": "node",
      "args": ["dist/index.js"],
      "env": {
        "JELLYSTAT_URL": "http://127.0.0.1:3000",
        "JELLYSTAT_API_KEY_FILE": "/path/to/api-key",
        "JELLYSTAT_ALLOW_WRITES": "false"
      }
    }
  }
}
```

Prefer `JELLYSTAT_API_KEY_FILE` (mode 0600) over `JELLYSTAT_API_KEY`. The connector never prints the key.

```bash
docker build -t jellystat-mcp .
docker run -p 127.0.0.1:8080:8080 \
  -e PORT=8080 \
  -e JELLYSTAT_URL=http://127.0.0.1:3000 \
  -e JELLYSTAT_API_KEY=... \
  jellystat-mcp
```

Do not put secrets in the image. The image is the connector only. It does not run Jellystat, Postgres, or a media server.

Regenerate the registry from the committed inventory.

```bash
npm run gen:operations
node scripts/gen-operations.mjs --check
node scripts/gen-operations.mjs --source-root /path/to/Jellystat --check
```

`--source-root` checks the pinned file hashes under `backend/`. It does not rewrite the inventory and it does not copy those files into this package.

`scripts/live-check.mjs` talks to a server over stdio. Set `JELLYSTAT_URL` to a loopback origin. Set `JELLYSTAT_API_KEY` or `JELLYSTAT_API_KEY_FILE`. The script unsets `DATABASE_URL`. It prints pass or fail lines only, and it redacts the API key and planted passwords. It does not run inside `npm run ci`. A missing key is a failure.

The throwaway instance used for the recorded live check is started with `/workspace/tools/jellystat/start.sh` and stopped with `stop.sh`. See `LIVE-CHECK.md`. That stack is a real Jellystat 1.1.12 process. The Jellyfin side of it is a small loopback stand-in.

## Config

| Variable | Meaning |
| --- | --- |
| `JELLYSTAT_URL` | Required. `http` or `https` origin, or that origin plus the `JS_BASE_URL` path prefix. No userinfo, query, or hash. A path that is or ends with `/api` or `/stats` is rejected. Example `http://127.0.0.1:3000`. |
| `JELLYSTAT_API_KEY` | Required unless `JELLYSTAT_API_KEY_FILE` is set. Sent as `x-api-token`. Redacted in logs, errors, previews, and results. Minimum 8 characters. |
| `JELLYSTAT_API_KEY_FILE` | Optional. chmod 600 file whose trimmed contents are the API key. |
| `JELLYSTAT_ALLOW_WRITES` | Must be the literal `true` before a confirmed write is sent. `TRUE`, `1`, and empty are dry-runs. |
| `JELLYSTAT_PER_MINUTE` | Local request budget. Default 30. Cache hits do not spend it. Live-check sets 600. |
| `JELLYSTAT_TIMEOUT_MS` | Upstream timeout. Default 20000. Sync and backup GETs hold the socket until the task ends, so raise this before confirming those actions. |
| `JELLYSTAT_CACHE_TTL_SEC` | Read cache TTL. Default 60. Writes clear the cache. |
| `JELLYSTAT_CONTACT` | Contact token in the User-Agent. Must not contain the credential. |
| `MCP_TRANSPORT` | `stdio` or `http`. `--http` overrides. |
| `PORT` | HTTP port. Default 3000. |

Invalid values are reported by field name and issue code. The rejected value is not included.

Calls go to paths from the operations registry. `Accept` is `application/json`. JSON writes send `Content-Type: application/json`. Redirects are refused. There are no automatic retries, including HTTP 429.

## Tools

Eight action-field tools. `action` selects the operation. Unknown fields and fields that do not belong to that action are rejected before any HTTP call. The string `"true"` is not a boolean and is rejected. A `*` marks a write. A `+` marks pagination (`page`, `size`, and `next_page`).

| Tool | Actions |
| --- | --- |
| `jellystat_library` | `list`, `recently_added`, `tracked`, `set_excluded`*, `get`, `items`, `seasons`, `episodes`, `item`, `purge_item`*, `purge_library`*, `purge_items`*, `overview`, `global_item`, `global_library`, `cards`, `cards_one`, `metadata`, `items_with_stats`+, `items_play_method`, `last_played`, `proxy_recent` |
| `jellystat_users` | `untracked`, `set_untracked`*, `details`, `most_active`, `all_activity`, `last_played`, `global_stats`, `genre_stats`+, `admins` |
| `jellystat_history` | `list`+, `library`+, `item`+, `user`+, `delete_activity`*, `timeline`, `playback`+ |
| `jellystat_stats` | `most_viewed`, `most_popular`, `most_viewed_libraries`, `most_used_client`, `playback_method`, `views_over_time`, `views_by_day`, `views_by_hour`, `views_by_type`, `genre_library`+ |
| `jellystat_sessions` | `now_playing`, `validate`* |
| `jellystat_settings` | `config`, `set_config`*, `set_external_url`*, `set_preferred_admin`*, `set_require_login`*, `update_credentials`*, `update_password`*, `keys`, `delete_key`*, `create_key`*, `tasks`, `set_tasks`*, `activity_monitor`, `set_activity_monitor`*, `updates`, `backup_tables`, `set_excluded_table`*, `configured`, `create_user`*, `config_setup`*, `geolocate`, `logs` |
| `jellystat_sync` | `stop`*, `begin`*, `partial`*, `fetch_item`*, `playback_plugin`* |
| `jellystat_backup` | `begin`*, `restore`*, `files`, `delete_file`* |

81 actions. 28 writes. 8 paginated reads. `jellystat_stats` is read-only and has no `confirm` field. The other seven tools include `confirm` because at least one action writes.

### Reads

Library and user stats, watch history, most-watched and most-popular rows, playback activity, and now-playing sessions (`GET /proxy/getSessions`, which Jellystat proxies to the media server `/Sessions`). Safe settings reads include config (the stored Jellyfin API key is omitted by Jellystat), task intervals, activity-monitor intervals, API key names with values redacted, backup file names, update check, setup state, and the last 50 task log rows. `geolocate` is a POST that does not change Jellystat data. Jellystat may call an external geolocation service for it. `updates` asks GitHub whether a newer Jellystat release exists.

Paginated actions send `page` and `size`. Jellystat answers `{ current_page, pages, size, results }`. When both page numbers are present, the connector adds `next_page` (the next page, or `null` on the last page). Optional `search`, `sort`, `desc`, and `filters` are forwarded when the route accepts them.

`desc` is a query string. Any value this client sends is non-empty, and Jellystat treats a present value as true, so the sort is descending. Omitting `desc` uses Jellystat's default, which is also descending.

Arrays from Jellystat are returned as `{ "items": [ ... ] }`. Plain-text responses are `{ "text": "..." }`.

### Writes

Every write needs `confirm: true` and `JELLYSTAT_ALLOW_WRITES=true`. Otherwise the tool returns a dry-run preview and sends nothing. A preview looks like:

```json
{
  "executed": false,
  "dry_run": true,
  "blocked": true,
  "method": "DELETE",
  "path": "api/keys",
  "reason": "JELLYSTAT_ALLOW_WRITES is not true. The write was not sent."
}
```

`blocked` is true when `confirm` is true and the env flag is off. `blocked` is false when `confirm` is omitted: that preview is the default, and the reason field is absent.

These routes are GET in Jellystat and still mutate. They are writes here: `sync` `begin`, `partial`, `playback_plugin`, and `stop`; `backup` `begin` and `restore`. `begin`, `partial`, `playback_plugin`, and `backup` `begin` hold the HTTP response until the task finishes. `stop` takes `task` as one of `Backup`, `Restore`, `JellyfinSync`, `PartialJellyfinSync`, `JellyfinPlaybackReportingPluginSync`.

`sessions` `validate` posts a media-server URL and API key to Jellystat, which calls that URL. Nothing is stored. The posted key is redacted in the preview. `set_config` and `config_setup` require `JF_HOST` or `JF_API_KEY` even though each field is optional on its own. `create_user` works only during first-time setup. `create_key` returns the new key once in `result.secret`. Other key fields stay `[redacted]`.

Destructive actions: `update_credentials`, `update_password`, `delete_key`, `purge_item`, `purge_library`, `purge_items`, `delete_activity`, `stop`, `restore`, `delete_file`.

### Examples

Watch history, first page:

```json
{ "action": "list", "page": 1, "size": 20 }
```

Call that on `jellystat_history`. An empty library returns `pages: 0`, `results: []`, and `next_page: null`.

Dry-run a full sync (nothing is sent):

```json
{ "action": "begin" }
```

Call that on `jellystat_sync`. The preview method is `GET` and the path is `sync/beginSync`.

Change activity-monitor intervals only after both gates are open. Read the current values first and send those same numbers if you only want to prove the write path:

```json
{
  "action": "set_activity_monitor",
  "activeSessionsInterval": 1000,
  "idleInterval": 5000,
  "confirm": true
}
```

`JELLYSTAT_ALLOW_WRITES` must be the literal `true`. The result has `executed: true` and `dry_run: false`.

## Safety

- Writes, including mutating GETs, need `confirm: true` and `JELLYSTAT_ALLOW_WRITES=true`.
- The API key, JWTs, passwords, and URL userinfo are redacted in tool text, errors, logs, and previews. Matching covers the exact string, percent-encoding, and JSON escaping. The field name `key` is always redacted. `PlaySessionId`, `SessionId`, and `activeSessionsInterval` are kept, because they match "session" and are not credentials.
- `create_key` is the one reveal-once exception: the new key is shown in `secret` on that response.
- The client refuses redirects and does not retry.
- HTTP 401 is `unauthorized`. 403 is `forbidden`. 404 is `not_found`. 400 and 422 are `input`. 429 is `rate_limit` and includes `Retry-After` when present. 409 is mapped to `conflict`. Jellystat 1.1.12 validation uses 400. The source does not return 422 or 429. 409 is mapped for clients and is unused by these routes.
- `JELLYSTAT_URL` with userinfo is rejected at startup so the key cannot ride in the origin.

## Provenance

| Item | Value |
| --- | --- |
| Upstream | CyferShepard/Jellystat |
| Version | 1.1.12 |
| Commit | `e0a38eeeff4c4bbaba60abad5f76e8a54415d1a8` |
| Licence | MIT (upstream and this connector) |
| Auth header | `x-api-token`, from `backend/server.js` |
| Inventory | 97 routes. 81 mapped. 16 excluded. |
| `sourceSha256` | `f7d030d7c1ff21d651a6fd6934738f78df5683fefeebcd7863fba90ba62a7d9b` |
| `routeTreeSha256` | `e6d6f144087ac4544d9d4caf48a8f9f90d0b116112c35c2dbad5ccc888ec93fc` |

The second `router.get("/getLibraries")` in `api.js` is the same path and is inventoried once.

## Coverage and exclusions

Mapped groups: libraries and items, users, watch history, most-watched and playback stats, now-playing, settings and admin reads, sync and task control, backups.

Left out of the tool registry:

| Route | Why |
| --- | --- |
| `POST /auth/login` | Returns a JWT. The connector uses the API key header. |
| `GET /proxy/web/assets/img/devices/` | Image proxy. |
| `GET /proxy/Items/Images/Backdrop/` | Image proxy. |
| `GET /proxy/Items/Images/Primary/` | Image proxy. |
| `GET /proxy/Users/Images/Primary/` | Image proxy. |
| `POST /backup/upload` | Multipart upload, field name `file`. This client sends JSON. |
| `GET /backup/files/{filename}` | `res.download` of the backup file. List names with `jellystat_backup` `files`. |
| Nine `/webhooks` routes | `backend/server.js` comments out the webhooks router, so those paths are not mounted in 1.1.12. |

## Other clients

A GitHub repository search for `jellystat` plus `mcp`, and for `jellystats` plus `mcp`, returned no repositories (search total 0 during this build). npm has no package named `jellystat-mcp`.

| Project | What it covers |
| --- | --- |
| `n8n-nodes-jellystat` 0.1.3 | n8n community node, not an MCP server. Five reads: Get Config `GET /api/getconfig`, Get History `GET /api/getHistory`, Get Libraries `GET /api/getLibraries`, Get Library Overview `GET /stats/getLibraryOverview`, Get Sessions `GET /proxy/getSessions`. Credential sends `x-api-token`. No writes, no pagination fields, no sync or backup. |
| [oknozor/jellyfin-mcp](https://github.com/oknozor/jellyfin-mcp) | README titled "JellyStats MCP Server". It names env vars `JELLYSTATS_BASE_URL`, `JELLYSTATS_TOKEN`, `JELLYFIN_BASE_URL`, and `JELLYFIN_TOKEN`, and a Rust `cargo run` inspector command. The README does not list tools. The sample Zed config in that file contains token-shaped values. Do not copy them. |
| [jaredtrent/jellyfin-mcp](https://github.com/jaredtrent/jellyfin-mcp) and [Knuckles-Team/jellyfin-mcp](https://github.com/Knuckles-Team/jellyfin-mcp) | MCP servers for the Jellyfin media server API. They are not Jellystat statistics clients. |
| [apis.io Jellystat entry](https://apis.io/apis/jellystat/jellystat-api/) | A catalog card. The MCP endpoint on that site searches the catalog. It does not call your Jellystat instance. |

This connector is the one that maps the 1.1.12 route tree, including history pagination, stats, sync, backup, and the confirm-plus-env write gate.

## Licence

MIT. See `LICENSE`. Upstream Jellystat is MIT as well.
