# Drive HTTP API

Backend: `home_server/drive/server.py` (Python stdlib) on the A9, `127.0.0.1:5000`, behind nginx `:8090`
(`/api/` is proxied, everything else is the static site). Through the PC: `https://galaxy.ops/api/...`.
`tests/unit/test_api_docs.py` fails when a route in `server.py` is missing from the tables below.

## Conventions
- **Auth**: every endpoint needs the `drive_session` cookie (HttpOnly, SameSite=Strict, set by `POST /api/login`)
  except the ones marked *public*. Without it: `401 {"error": "..."}`.
- **Errors**: JSON `{"error": "message"}` with 400 (bad input), 401, 403, 404, 413 (too large), 429 (locked out,
  with `Retry-After`), 500.
- **Files**: file endpoints take `store=local|seaweed` (default `local`) and `path`, relative to the store root;
  paths that leave the root are refused.
- **Bodies** are JSON unless the endpoint says "raw body". Responses are `Cache-Control: no-store`.

## Session
| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| POST | /api/login | public | `{"password": "..."}` or `{"pattern": [1,5,9,6]}` | `{"ok": true}` + cookie; 401 `{"error", "remaining"}`; 429 `{"error": "locked", "retry_after": s}` + `Retry-After` |
| GET | /api/login/mode | public | | `{"mode": "password"\|"pattern", "grid": 3}` |
| GET | /api/theme | public | | `{"theme": "<id>"}` |
| POST | /api/logout | | | clears the cookie |
| POST | /api/password | | `{"password": "..."}` | new Drive password (password mode) |

## Files
| Method | Path | Request | Response |
|---|---|---|---|
| GET | /api/stores | | available storages |
| GET | /api/files | `path=dir` | folder listing |
| DELETE | /api/files | `path=f` | delete a file or an empty folder |
| GET | /api/download | `path=f[&inline=1]` | file; `Range` supported; inline only for safe types |
| PUT | /api/upload | `path=dir&name=f[&replace=1]`, raw body | new name (`" (1)"` suffix on conflict) |
| POST | /api/mkdir | `path=dir&name=d` | |
| POST | /api/rename | `path=f&name=new` | same folder only |
| POST | /api/move | `path=f&to=dir` | new path (local store only) |
| GET | /api/folders | `path=parent` | folder tiles with icon, colour, order |
| POST | /api/folders/style | `path=dir&icon=&hue=&hidden=0\|1` | |
| POST | /api/folders/order | `{"parent": "...", "paths": [...]}` (max 500) | |
| GET | /api/media | `kind=video\|audio\|db\|book` | every matching file under the root |
| GET | /api/thumb | `path=f` | 320 px JPEG |
| GET | /api/cover | `path=f.pdf\|.epub` | 300×450 cover |
| POST | /api/compress | `path=f` | starts 720p H.264 compression |
| GET | /api/compress | | current job |
| POST | /api/share | `path=f&hours=24` (max 168) | `{"url", "token", "expires", "qr"}` |
| GET | /api/s/&lt;token&gt; | public | the shared file until it expires |

## SQLite browser (read-only, `dbview.py`)
| Method | Path | Request | Response |
|---|---|---|---|
| GET | /api/db/tables | `path=f.db` (`store=app`: the Drive's own DB, secrets read as NULL) | tables, columns, row counts |
| GET | /api/db/rows | `path=&table=&offset=&limit=(≤200)&order=&desc=1` | page of rows |
| POST | /api/db/query | `path=f.db`, `{"sql": "SELECT ..."}` | max 500 rows, 3 s; writes are refused |

## Settings and profile
| Method | Path | Request | Response |
|---|---|---|---|
| GET | /api/settings | | theme, wallpaper, home animation, lists |
| POST | /api/settings | `theme=` / `wallpaper=` / `home_anim=` | known keys and values only |
| GET | /api/avatar | | JPEG |
| PUT | /api/avatar | raw image body | stored as 256 px JPEG |
| DELETE | /api/avatar | | |
| GET | /api/wallpaper | | JPEG ≤ 2560 px |
| GET | /api/backgrounds | | `[{id, label, v}]` three.js animations |
| GET | /api/address | | Drive LAN URL + QR code |

## Security and network
| Method | Path | Request | Response |
|---|---|---|---|
| GET | /api/access | | allow list `{on, devices, you}` |
| POST | /api/access | `{"on": true, "devices": [{"ip", "name", "browser", "ssh"}], "force": false}` | writes nginx + sshd allow lists; 409 when it would lock out the caller |
| GET | /api/alerts | `limit=50` | Telegram alerts sent by the Lambda |
| POST | /api/locker | `path=item&op=lock\|unlock`, `{"pattern": [...]}` | starts a Cofre (gpg) job |
| GET | /api/locker | | current Cofre job |
| GET | /api/net/hosts | | home network, profiles, inventory, scan history |
| POST | /api/net/scan | `profile=&target=&ports=` | starts an nmap scan (home subnet only) |
| GET | /api/net/scan | `id=` | scan job status |
| POST | /api/net/label | `ip=&label=` | |
| GET | /api/system | | CPU, memory, temperature, battery, services |

## Media and AI
| Method | Path | Request | Response |
|---|---|---|---|
| POST | /api/youtube | `op=mp4\|mp3\|text&id=<11 chars>&q=` or `op=mp4\|mp3&url=<link>&q=` | starts a yt-dlp job (url: other sites, public hosts only, site extractor only) |
| GET | /api/youtube | `[list=1]` | current job, or the saved videos |
| GET | /api/links | | video links from other sites kept with "Guardar link", each with its `domain` |
| POST | /api/private | `path=<file>` | moves a file into the private folder (lock icon, e.g. Private), keeping its sub-folder: `Vídeos/pornhub.com/x.mp4` -> `Private/pornhub.com/x.mp4` |
| POST | /api/links | `url=<link>` | keeps a link (same checks as the download) |
| DELETE | /api/links | `id=<n>` | removes a kept link |
| POST | /api/ai | `{"messages": [...], "model": "..."}` | `{"reply": "..."}` (Bedrock or local Ollama) |
| GET | /api/ai/models | | `{"default", "models": [{id, label}]}` |

## Example
```bash
# log in with the password (password mode), keep the cookie, list Downloads
curl -sk -c /tmp/c -H 'Content-Type: application/json' -d '{"password":"..."}' https://galaxy.ops/api/login
curl -sk -b /tmp/c 'https://galaxy.ops/api/files?path=' | jq '.items[:3]'
rm /tmp/c
```
