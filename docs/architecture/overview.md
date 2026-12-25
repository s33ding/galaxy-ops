# Architecture

Two Android phones run Termux as a small home server. A Fedora PC sits in front of them for HTTPS and local DNS,
and AWS holds the secrets and the login check. Everything runs on the home LAN (192.168.15.0/24); nothing is
published to the internet.

## Context
```mermaid
flowchart LR
  user([Browser on the LAN]) -- HTTPS --> caddy
  subgraph PC [Fedora PC 192.168.15.13]
    caddy[Caddy :443<br/>galaxy.ops, mkcert TLS]
    dns[dnsmasq :53<br/>*.galaxy.ops]
    tun[airflow-tunnel<br/>127.0.0.1:18085]
    keep[phone-keepalive<br/>every 60 s]
  end
  subgraph A9 [A9 SM-A910F 192.168.15.51]
    nginx[nginx :8080 hello<br/>:8090 Drive static + /api]
    drive[Drive server.py<br/>127.0.0.1:5000]
    db9[(drive.db SQLite)]
    sshd9[sshd :8022]
  end
  subgraph A32 [A32 SM-A325M 192.168.15.31]
    af[Airflow standalone<br/>127.0.0.1:8085, proot Debian]
    db32[(data_eng/airflow/airflow.db)]
    sshd32[sshd :8022]
  end
  subgraph AWS [AWS us-east-1]
    lam[Lambda galaxy-ops-login]
    ddb[(DynamoDB backoff + alerts)]
    ssm[(SSM SecureString<br/>binary-house, bot token)]
    s3[(S3 s33ding-termux)]
  end
  caddy -- / --> nginx --> drive --> db9
  caddy -- forward_auth --> nginx
  caddy -- /airflow/ --> tun -- SSH --> sshd32 --> af --> db32
  drive -- invoke --> lam --> ddb
  lam --> ssm
  lam -- alerts --> tg([Telegram])
  keep -- ssh / adb --> sshd9 & sshd32
```

## Components
| Component | Runs on | Code | Listens | State |
|---|---|---|---|---|
| Caddy site `galaxy.ops` | PC | `home_server/galaxy_ops/galaxy.caddyfile` | 127.0.0.1 + LAN IP :443 | mkcert cert in `/etc/caddy/certs` |
| dnsmasq, firewalld rules | PC | `home_server/galaxy_ops/lan_share.sh` | LAN IP :53 | `/etc/dnsmasq.d/galaxy-ops.conf` |
| phone-keepalive | PC (systemd user) | `tools/keepalive/` | none | `~/.local/state/phone_keepalive` |
| airflow-tunnel | PC (systemd user) | `home_server/galaxy_ops/airflow-tunnel.service` | 127.0.0.1:18085 | none |
| nginx + Drive | A9 | `home_server/drive/` | :8090 (nginx), 127.0.0.1:5000 (Python) | `~/.config/drive/drive.db`, `config.json` |
| hello page | A9 | `home_server/index.html` | :8080 | none |
| Airflow | A32 | `termux/install_airflow.sh` | 127.0.0.1:8085 | `Download/data_eng/airflow/`, `~/.config/airflow` |
| sshd | both phones | `termux/termux_setup.sh` | :8022 | `~/.ssh/authorized_keys` |
| galaxy-ops-login | AWS Lambda | `tools/aws/galaxy_ops_login/` | invoke only | DynamoDB `galaxy-ops-login-backoff`, `galaxy-ops-alerts` |
| Sensor pipeline (course project) | phone + AWS | `iot/` | none | S3, DynamoDB |

## Main flows
**Drive login (pattern).** Browser draws a pattern → `server.py` → `pattern_auth.py` invokes Lambda
`galaxy-ops-login` with role `termux-galaxy-ops-login` → the Lambda unseals `/draw_cipher/<name>` (AES-256-GCM with
`binary-house`), compares scrypt hashes, updates the lockout item, and sends a Telegram alert on errors → on success
`server.py` sets the `drive_session` cookie (HttpOnly, SameSite=Strict; only its hash is stored).

**Airflow.** Browser → Caddy `/airflow/*` → `forward_auth` sends the cookie to the Drive `/api/stores`
(200 = logged in, 401 = redirect to `/`) → `reverse_proxy 127.0.0.1:18085` → SSH tunnel → A32 `127.0.0.1:8085`.
Airflow has no login of its own, so this gate is the only one ([ADR 0004](../adr/0004-airflow-behind-drive-session.md)).

**Keepalive.** Every 60 s: `screen_wifi.sh <phone> --connect`, then an SSH probe; on failure `ssh_con.sh` repairs
(wakes Wi-Fi, finds a new DHCP IP by MAC, falls back to USB, types `sshd` into Termux, restores the key). Phone
`~/.ssh_off` is respected.

## Constraints that shaped the design
- No root on the phones: ports ≥ 1024 only, no Docker, no system services; termux-services (runit) supervises.
- Android 8 (A9) has no Wireless debugging: adb over Wi-Fi needs `adb tcpip 5555` from USB after each reboot.
- Termux Python is 3.14 on Android (bionic): anything needing glibc wheels runs in proot Debian
  ([ADR 0002](../adr/0002-proot-debian-for-glibc-workloads.md)).
- 3.6 GB RAM per phone: SQLite instead of PostgreSQL ([ADR 0001](../adr/0001-sqlite-on-the-phones.md)), low Airflow parallelism.

## Decisions
See [docs/adr/](../adr/).
