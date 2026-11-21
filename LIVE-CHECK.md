# Live check

Checked 21 Nov 2026 (Accra is UTC+0). The connector was exercised against a real Jellystat 1.1.12 process on `http://127.0.0.1:3000`, commit `e0a38eeeff4c4bbaba60abad5f76e8a54415d1a8`.

`DATABASE_URL` was unset in the shell. Jellystat received `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_IP`, `POSTGRES_PORT`, and `POSTGRES_DB` from `/tmp/jellystat-run/env` (mode 0600). The listener was loopback only. Two consecutive runs, with `stop.sh` and `start.sh` between them, were 23 passed / 0 failed. Statuses the process actually returned during the check: 200, 400, 401, 403, 404.

Nothing here was staged or published. There is no `BLOCKER.md`. The API was serving before the 13:00 Accra cutoff, so no Jellystat HTTP mock was used.

## What is real, and what is a stand-in

| Piece | What ran |
| --- | --- |
| Jellystat | Real `node backend/server.js` from the 1.1.12 checkout at `/tmp/jellystat-app`. Swagger UI answered on `/swagger/`. `GET /auth/isConfigured` returned version `1.1.12` and setup state `2`. The UI bundle was not built (`dist/env.js` is absent). The API still listens. |
| Postgres | Portable Postgres 17.6 from the zonky embedded binaries, extracted under `/workspace/tools/jellystat/pg`. Data directory `/tmp/jellystat-pg`. Listen `127.0.0.1:15433`. Database `jfstat`. The binaries have no `psql`. |
| Jellyfin | Loopback stand-in `/workspace/tools/jellystat/jellyfin-standin.mjs` on `127.0.0.1:18096`. It is not Jellyfin and not Emby. It answers `GET /system/configuration`, `/system/info`, `/Library/MediaFolders`, `/Users`, and `/Sessions` when `Authorization` contains the stand-in token. Other paths return 404. First-time `configSetup` used it so Jellystat would store a host. |
| Redis | Not used. Jellystat 1.1.12 does not require it. |
| Docker | Not used. |

`/workspace/tools/jellystat/start.sh` is idempotent: it starts Postgres, ensures the role and database, starts the stand-in, and starts Jellystat only when the port is closed. `stop.sh` stops the server pid, the stand-in pid, and Postgres. It leaves the data directory in place. Both scripts `unset DATABASE_URL`.

## How to repeat

```bash
/workspace/tools/jellystat/start.sh
cd /workspace/connectors/jellystat
export JELLYSTAT_URL=http://127.0.0.1:3000
export JELLYSTAT_API_KEY_FILE=/tmp/jellystat-run/apikey
unset JELLYSTAT_API_KEY DATABASE_URL
npm run live-check
/workspace/tools/jellystat/stop.sh
/workspace/tools/jellystat/start.sh
npm run live-check
/workspace/tools/jellystat/stop.sh
```

The script sets `JELLYSTAT_PER_MINUTE=600`, `JELLYSTAT_CACHE_TTL_SEC=0`, and `JELLYSTAT_ALLOW_WRITES` itself. A missing key exits 1. Printed lines are redacted. Do not print `/tmp/jellystat-run/apikey` or `/tmp/jellystat-run/env`.

The library on this throwaway instance is empty (no full sync). History is an empty page. Backup listing reads `/tmp/jellystat-app/backend/backup-data`, which `start.sh` creates.

## What passed

23 checks each run.

Reads: tool list (8 names), config (`JF_HOST` string, Jellyfin key absent), setup version `1.1.12`, libraries `{ "items": [] }`, history page with `current_page`, `pages`, `results`, and `next_page: null`, library overview, views by hour (`stats` array), now-playing `{ "items": [] }`, task settings including `JellyfinSync`, activity-monitor intervals, API keys with every `key` equal to `[redacted]`, task logs, backup file list, update check (`current_version` `1.1.12`, message that 1.1.12 is current). The update check called GitHub.

Writes: `jellystat_sync` `begin` with writes off is a dry-run, method `GET`, path `sync/beginSync`, and nothing is sent. `delete_key` with `confirm: true` and writes off is `blocked: true`, and the planted key value is absent from the text. With writes on, `set_activity_monitor` without `confirm` is a dry-run. The same action with `confirm: true` and the intervals already stored (1000 ms and 5000 ms) returns `executed: true`. That is the only confirmed write. It writes the same numbers back.

Raw HTTP, same process: 401 with no header, 403 with a bad key, 404 on `/api/does-not-exist`, 400 on `POST /api/getLibrary` with `{}`, 200 on `GET /api/getHistory?page=1&size=1`.

## Codes

| Status | Against this Jellystat 1.1.12 | Unit tests |
| --- | --- | --- |
| 200 | Returned for the reads above, the confirmed activity-monitor write, and history. | Covered with a fake fetch. |
| 400 | Returned for `POST /api/getLibrary` with an empty body. Jellystat validation uses 400. | Mapped to `input`. |
| 401 | Returned for `GET /api/getLibraries` with no `x-api-token`. | Mapped to `unauthorized`, including encoded key echoes. |
| 403 | Returned for a key that is not stored. | Mapped to `forbidden`. |
| 404 | Returned for `/api/does-not-exist`. Also the upstream body when the instance has no API keys at all. This instance had a key, so that 404 was not re-created. | Mapped to `not_found`. |
| 422 | Not returned. Jellystat 1.1.12 does not use 422. | Mapped to `input`. Reported by live-check as `SIMULATED_ONLY`. |
| 429 | Not returned. The backend has no 429 responses. | Mapped to `rate_limit`, including `Retry-After`. The client does not retry. `SIMULATED_ONLY`. |
| 409 | Not returned by these routes. | Mapped to `conflict` in the HTTP client. No Jellystat fixture sends it. |

## Not live-tested

- A full `begin` or `partial` sync, `playback_plugin` sync, or `fetch_item`. Those GETs and the POST run until the task finishes, and the stand-in answers 404 for `/Items`, `/plugins`, and the playback-reporting query. `begin` was previewed only.
- Backup `begin`, `restore`, and `delete_file`. File listing was read. The directory was empty. Upload and download stay excluded.
- Image proxy routes and the nine unmounted webhook routes.
- `POST /auth/login` and any JWT session.
- `create_key` on the live server (the reveal-once path is in the unit tests). `delete_key` was blocked in the preview and was not executed.
- Library purge, playback-activity delete, password and credential changes, `set_config`, and `config_setup` after setup was already finished.
- A history page with `pages` greater than 1. This library has no playback rows, so `next_page` was `null`.
- Emby, TLS, and any host other than `127.0.0.1`.
- HTTP 422 and HTTP 429 from a live process.
