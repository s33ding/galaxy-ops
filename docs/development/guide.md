# Development guide

## Repository layout
| Path | Runs on | What |
|---|---|---|
| `ssh_con.sh`, `screen_wifi.sh` | PC | SSH and scrcpy to the phones (Wi-Fi, then USB) |
| `tools/keepalive/` | PC | systemd user service that keeps both phones reachable |
| `tools/pg_termux/` | PC | reverse tunnel so the phone reaches the PC's PostgreSQL |
| `tools/aws/galaxy_ops_login/` | AWS | login Lambda, IAM policies, `deploy.sh` |
| `tools/phone.py`, `tools/phone_agent.py` | PC | adb helpers (screen, UI tree) |
| `home_server/drive/` | A9 | Drive backend (`server.py` + one module per feature) and `static/` web UI |
| `home_server/galaxy_ops/` | PC | Caddy site, LAN DNS/firewall, Airflow tunnel |
| `termux/` | phones | setup, bashrc, install scripts (Airflow, crewai, Postgres, SeaweedFS) |
| `android_tools/` | PC | adb, scrcpy, UAD-ng installers |
| `aws/`, `iot/` | phone + AWS | original course project (sensors → S3 → Lambda → DynamoDB) |
| `tests/` | PC / CI | unit tests |
| `docs/` | | this documentation |

The PDF's generic `src/`, `deploy/`, `infra/` split is not used: each component keeps its code, install script
and README together, because each one runs on a different device. The mapping is in [assessment.md](../assessment.md).

## Drive backend (`home_server/drive/`)
- Python standard library only on the request path (Termux Python 3.14; no compiled wheels). Optional extras
  (`segno`, `yt-dlp`, `boto3`) are imported inside the handler that needs them.
- `server.py`: `ThreadingHTTPServer`, `Handler.dispatch` holds the route table; one method per endpoint.
- One module per feature, each owning its SQLite tables in `drive.db` and creating them with `CREATE TABLE IF NOT EXISTS`:
  `sqlite_auth` (password, connection helper), `backoff`, `shares`, `settings`, `folders`, `access`, `netscan`,
  `ytdl`, `locker`, `dbview`, `books`, `thumbs`, `sysinfo`, `bedrock`, `notify`, `pattern_auth`.
- Rules: every SQL value is a `?` parameter; identifiers are checked against `sqlite_master` or a fixed list and
  quoted; subprocesses get an argv list (never `shell=True`) and a timeout; user paths go through `Store.resolve`.

## Coding standards
- Python: `ruff check .` (rules in `ruff.toml`: pyflakes, bug-prone pycodestyle, bandit security rules), 120 columns, type hints on new public functions.
- Shell: `#!/usr/bin/env bash` on the PC, `#!/data/data/com.termux/files/usr/bin/bash` on the phone; `set -euo pipefail`;
  quote variables; shellcheck with no errors. Every script starts with a comment block: what, usage, how to undo.
- JavaScript: plain ES modules, no build step; `node --check` must pass.
- `.editorconfig` sets indentation and line endings; `.gitattributes` forces LF (scripts run on Android).
- Messages to the user in the UI are Portuguese (BR); code, comments and docs are English.

## Local setup and checks
```bash
uv venv .venv-dev && . .venv-dev/bin/activate
uv pip install -r requirements-dev.txt ruff==0.17.7 shellcheck-py==0.11.0.1
ruff check . && git ls-files '*.sh' | xargs shellcheck --severity=error && python -m pytest --cov
```

## Tests
| Level | Where | Status |
|---|---|---|
| Unit | `tests/unit/` (pytest, no network, SQLite in `tmp_path`, AWS replaced by fakes) | 89 tests, gate 60% on the security modules |
| Contract | `tests/unit/test_api_docs.py`: every route in `server.py` is in [drive-api.md](../integrations/drive-api.md) | in CI |
| Integration / E2E | manual, per runbook "verify" steps (curl to `galaxy.ops`, Airflow health, DAG run) | not automated: needs the phones |
| Performance | SQLite write test on shared storage (4 writers, 800 commits: 1.4 s WAL) recorded in [ADR 0001](../adr/0001-sqlite-on-the-phones.md) | manual |
| Security | ruff `S` rules, CodeQL, gitleaks, pip-audit; test cases for lockout, scope, read-only SQL | in CI |
