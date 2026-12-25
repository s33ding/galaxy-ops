# Integrations and external dependencies

| System | Used by | Protocol / auth | Contract |
|---|---|---|---|
| Drive HTTP API | browser, Caddy `forward_auth` | HTTPS via Caddy, cookie `drive_session` | [drive-api.md](drive-api.md) |
| Lambda `galaxy-ops-login` (account private) | `pattern_auth.py`, `locker.py`, `notify.py` | `aws lambda invoke`, role `termux-galaxy-ops-login` (invoke only) | [below](#lambda-galaxy-ops-login) |
| SSM `/draw_cipher/<name>` (account s33ding) | the Lambda, via role `galaxy-ops-verifier-read` | STS assume role | sealed record, AES-256-GCM, AAD `draw_cipher\|<name>` |
| Telegram Bot API | the Lambda only | HTTPS, token in SSM | `sendMessage` |
| Amazon Bedrock / local Ollama | `bedrock.py` (Drive AI chat) | SigV4 / `http://127.0.0.1:11434` | Converse API |
| S3 `s33ding-termux`, Lambda `ec2-control` | phone IAM user `termux` | access key in `~/.aws` | `aws/iam_policies/termux_user.json` |
| PostgreSQL on the PC (`knowledge_base`, schema `termux`) | `pgt` on the A9 | reverse SSH tunnel to 127.0.0.1:5434, password in `~/.pgpass` | `tools/pg_termux/` |
| Airflow REST API v2 | browser (UI), scripts | `https://galaxy.ops/airflow/api/v2/` behind the Drive session | Airflow docs, `/airflow/docs` |
| nmap | `netscan.py` | local process, fixed argv | [requirements](../business/requirements.md) FR-06 |
| yt-dlp, ffmpeg | `ytdl.py`, `vcompress.py` | local processes | |

## Lambda `galaxy-ops-login`
Input (JSON event) and output:
```json
{"action": "login", "name": "galaxy-ops-login", "pattern": [1, 5, 9, 6], "ip": "...", "ua": "..."}
→ {"ok": true} | {"ok": false, "remaining": 2} | {"ok": false, "locked": 300} | {"ok": false, "error": "unknown name"}

{"action": "locker_key", "name": "galaxy-ops-gpg", "pattern": [...], "item": "x.jpg", "op": "lock"}
→ {"ok": true, "key": "<passphrase>"} | same failures as login

{"action": "notify", "text": "..."}  → {"ok": true}
{"action": "alerts", "limit": 50}    → {"ok": true, "alerts": [{"ts": 1765..., "text": "...", "sent": true}]}
anything else                         → {"ok": false, "error": "bad request"}
```
Behaviour is covered by `tests/unit/test_login_lambda.py`. Deploy: `tools/aws/galaxy_ops_login/deploy.sh`.
