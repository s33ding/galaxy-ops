# Monitoring and logs

There is no metrics stack (Prometheus/Grafana is on the roadmap in [TASKS.md](../../TASKS.md), Phase 4).
What exists today:

## Health checks
| What | Command | Healthy |
|---|---|---|
| Both phones reachable | `journalctl --user -u phone-keepalive -n 20` | no "down" lines |
| Drive | `curl -s -o /dev/null -w '%{http_code}' https://galaxy.ops/api/login/mode` | 200 |
| Airflow components | `ssh a32 'curl -s 127.0.0.1:8085/airflow/api/v2/monitor/health'` | 4× `healthy` |
| Airflow through the gate | `curl -s -o /dev/null -w '%{http_code}' https://galaxy.ops/airflow/` | 302 without login |
| Tunnel | `systemctl --user is-active airflow-tunnel` | active |
| Caddy | `systemctl status caddy`, `ss -ltn \| grep :443` | 127.0.0.1 + LAN IP |
| Phone telemetry | Drive home screen, or `GET /api/system` | battery, memory, temperature |

## Alerts
- **Telegram** (Lambda `galaxy-ops-login`): every wrong pattern, every lockout, Cofre open/lock, new device found
  by the network scan. History: Drive > Config > Alertas, or `GET /api/alerts` (table `galaxy-ops-alerts`, 90 days).
- **CI**: GitHub emails on failed workflows; the weekly CI run catches new CVEs.

## Logs
| Source | Where | Retention |
|---|---|---|
| phone-keepalive | `journalctl --user -u phone-keepalive` (PC) | journald |
| airflow-tunnel | `journalctl --user -u airflow-tunnel` (PC) | journald |
| Caddy | `journalctl -u caddy` (PC) | journald |
| Airflow service | A32 `$PREFIX/var/log/sv/airflow/current` (svlogd, timestamps) | svlogd rotation (10 files) |
| Airflow tasks | A32 `Download/data_eng/airflow/logs/dag_id=*/run_id=*/task_id=*/attempt=*.log` | until deleted |
| nginx | A9 `$PREFIX/var/log/nginx/` | not rotated (TASKS.md Phase 4) |
| Drive backend | A9 `~/.local/share/drive/server.log` (stdout of `drive-start`) | until restart |
| Lambda | CloudWatch `/aws/lambda/galaxy-ops-login` (account private) | 30 days |

Logging rules: never log passwords, patterns, tokens, cookies or keys. Login failures log IP and user agent only.
