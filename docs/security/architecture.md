# Security architecture

How galaxy.ops protects the files on the A9, the Airflow on the A32 and the AWS secrets behind them. The STRIDE table
with residual risks is in [threat-model.md](threat-model.md); the decisions behind each control are in the [ADRs](../adr/README.md).

![Trust zones and controls](img/trust-zones.svg)

<sub>Source: [img/trust-zones.dot](img/trust-zones.dot) (Graphviz). PNG for slides: [img/trust-zones.png](img/trust-zones.png).</sub>

## Principles
| Principle | What it means here |
|---|---|
| LAN only | Nothing is published to the internet: no port forwarding, Caddy binds to loopback and the PC's LAN IP ([ADR 0005](../adr/0005-lan-only-no-internet-exposure.md)). |
| The phone holds no secret worth stealing | The login pattern hash, the key that seals it and the Telegram token live in AWS. A shell on the phone cannot test patterns offline ([ADR 0003](../adr/0003-pattern-check-in-lambda.md)). |
| Least privilege, split across accounts | The phone may only *invoke* one Lambda. The sealed verifier and the key that unseals it are in two different AWS accounts. |
| Loopback by default | Drive's Python backend, Airflow and the reverse tunnels listen on 127.0.0.1 only; nginx and sshd are the only LAN listeners on the phone. |
| Fail closed, alert on failure | Wrong patterns lock the name, every error sends a Telegram alert, the vault deletes an original only after a verified decrypt. |

## Layers
| Layer | Control | Where |
|---|---|---|
| Network | Access list: nginx `allow <ip>; deny all;` and sshd `AllowUsers *@<ip>`, managed from Drive > Configurações > Acesso, max 20 devices, 127.0.0.1 always allowed so the phone cannot lock itself out | `home_server/drive/access.py` |
| Network | dnsmasq and firewalld on the PC open 53/80/443 to the home /24 only | `home_server/galaxy_ops/lan_share.sh` |
| Transport | Caddy TLS with a mkcert local CA, HTTP redirected to HTTPS; nginx `:8443` (TLS 1.2/1.3) for direct-IP access | `galaxy.caddyfile`, `nginx-drive.conf` |
| Edge auth | Caddy `forward_auth` asks the Drive whether the cookie is a live session before proxying `/airflow/` | `galaxy.caddyfile` ([ADR 0004](../adr/0004-airflow-behind-drive-session.md)) |
| Browser | `X-Frame-Options DENY`, `nosniff`, `Referrer-Policy no-referrer`; CSP with SHA-256 script hashes and a deny-all `Permissions-Policy` ([ADR 0006](../adr/0006-drive-tls-on-lan-ip-and-csp-permissions-policy.md)) | `nginx-drive.conf` |
| Authentication | Pattern checked by Lambda (scrypt, constant-time compare), lockout per pattern name; or password (PBKDF2-SHA256) with lockout per IP | `pattern_auth.py`, `tools/aws/galaxy_ops_login/`, `backoff.py` |
| Session | 256-bit random token (`secrets.token_urlsafe(32)`), only its hash stored, cookie `HttpOnly; SameSite=Strict`, 7 days | `server.py` |
| Application | Paths resolved under the store root; SQLite browser read-only (`query_only` + authorizer); subprocesses as argv lists with fixed options; nmap limited to the phone's own private subnet | `server.py`, `dbview.py`, `netscan.py` |
| Data at rest | Secrets in the Termux private home (mode 600), not in shared storage; vault encrypts files with gpg AES-256 | `~/.config/drive`, `locker.py` |
| Cloud | Cross-account roles with one action each; SSM SecureString; DynamoDB for lockout state and the alert log (90 days) | `tools/aws/galaxy_ops_login/*.json` |
| Supply chain | CodeQL, ruff `S`, gitleaks on full history, pip-audit, Dependabot, dependency review, SHA-pinned Actions, SBOM, OpenSSF Scorecard | `.github/workflows/` |

## Pattern login
The browser never talks to AWS, and the phone never learns whether a pattern is right except through the Lambda's yes/no.

![Drive login screen](img/drive-login.png)

```mermaid
sequenceDiagram
  autonumber
  actor U as Owner (browser)
  participant C as Caddy (PC)
  participant D as Drive server.py (A9)
  participant L as Lambda galaxy-ops-login
  participant V as SSM /draw_cipher/name<br/>(account s33ding)
  participant K as SSM binary-house<br/>(account private)
  participant T as Telegram
  U->>C: POST /api/login {pattern}
  C->>D: proxy (LAN)
  D->>L: invoke (role termux-galaxy-ops-login, payload in a 600 temp file)
  L->>L: locked? (DynamoDB galaxy-ops-login-backoff)
  L->>V: GetParameter (assumes galaxy-ops-verifier-read)
  L->>K: GetParameter
  L->>L: AES-256-GCM unseal, scrypt, compare_digest
  alt right pattern
    L-->>D: {ok: true}
    D-->>U: Set-Cookie drive_session (HttpOnly, SameSite=Strict)
  else wrong pattern
    L->>T: alert
    L-->>D: {ok: false, remaining} or {locked: seconds}
    D-->>U: 401
  end
```

Lockout is per pattern name, not per IP, because the caller could fake the IP: the 5th error locks for 5 min, then
30 min, 2 h, 1 day and 1 month.

## Who may do what in AWS
```mermaid
flowchart LR
  subgraph S[Account s33ding]
    user[IAM user termux<br/>key in phone ~/.aws, 600]
    vrole[role galaxy-ops-verifier-read]
    vparam[(SSM /draw_cipher/*<br/>sealed verifiers)]
    bucket[(S3 s33ding-termux)]
  end
  subgraph P[Account private]
    prole[role termux-galaxy-ops-login]
    lam[Lambda galaxy-ops-login<br/>role galaxy-ops-login-lambda]
    key[(SSM binary-house,<br/>bot token, chat id)]
    ddb[(DynamoDB backoff, alerts)]
  end
  user -- sts:AssumeRole --> prole -- lambda:InvokeFunction only --> lam
  user -- s3:* on one bucket --> bucket
  lam -- ssm:GetParameter --> key
  lam -- Get/Put/Query --> ddb
  lam -- sts:AssumeRole --> vrole -- ssm:GetParameter --> vparam
```

A stolen phone key can invoke the Lambda (rate-limited by the lockout, every error alerted) and use one S3 bucket.
It cannot read the verifiers, the key that unseals them or the bot token. Reading the verifiers alone is not enough
either: they are sealed with `binary-house`, which lives in the other account.

## Airflow behind the Drive session
Airflow has no login of its own, so Caddy is the only gate ([ADR 0004](../adr/0004-airflow-behind-drive-session.md)).

```mermaid
sequenceDiagram
  actor U as Browser
  participant C as Caddy (PC)
  participant D as Drive (A9)
  participant T as airflow-tunnel (PC 127.0.0.1:18085)
  participant A as Airflow (A32 127.0.0.1:8085)
  U->>C: GET /airflow/...
  C->>D: forward_auth GET /api/stores (with the cookie)
  alt session valid (200)
    C->>T: reverse_proxy
    T->>A: SSH tunnel
    A-->>U: page
  else 401 / 403
    C-->>U: 302 to / (Drive login)
  end
```

## Vault (Cofre)
```mermaid
sequenceDiagram
  actor U as Owner
  participant D as Drive locker.py
  participant L as Lambda (action locker_key)
  U->>D: lock file + draw galaxy-ops-gpg pattern
  D->>L: invoke {name, pattern, item, op}
  L-->>D: passphrase (only for the right drawing, alert sent)
  D->>D: gpg --symmetric AES-256 to name.part
  D->>D: decrypt again, compare SHA-256
  D->>D: replace original with name.gpg
```
The passphrase is HMAC-SHA256(`binary-house`, `galaxy-ops-locker|v1`) and is never stored on the phone. Any locked
file also opens on the PC with plain `gpg`, so the data does not depend on the Drive.

## Security checks in CI
```mermaid
flowchart LR
  pr[push / PR] --> lint[ruff incl. S rules<br/>shellcheck]
  pr --> tests[pytest + coverage gate]
  pr --> codeql[CodeQL security-extended]
  pr --> leaks[gitleaks, full history]
  pr --> audit[pip-audit + SBOM]
  pr --> review[dependency review]
  sched[weekly] --> score[OpenSSF Scorecard]
  sched --> audit
```

## Cryptography
| Data | Technique | Parameters | Code |
|---|---|---|---|
| Browser ↔ PC | TLS (Caddy) | mkcert local CA, HTTP → HTTPS | `galaxy.caddyfile` |
| Login pattern | scrypt | N = 2^15, r = 8, p = 1, 32-byte output, random salt | `lambda_function.py` |
| Pattern verifier at rest | AES-256-GCM | key `binary-house` (SSM, account private), 12-byte nonce, AAD `draw_cipher|<name>` | `lambda_function.py` |
| Comparison | constant time | `hmac.compare_digest` | `lambda_function.py`, `server.py` |
| Password (fallback mode) | PBKDF2-HMAC-SHA256 | 300,000 iterations, per-password salt | `server.py` |
| Session | random token + SHA-256 | 256-bit `token_urlsafe(32)`; `drive.db` keeps only `sha256(token)` | `server.py` |
| Vault passphrase | HMAC-SHA256 | HMAC(`binary-house`, `galaxy-ops-locker|v1`), derived in the Lambda, never stored on the phone | `lambda_function.py` |
| Vault files | gpg symmetric | AES256, S2K mode 3, SHA-512, 65,011,712 iterations, no compression; SHA-256 round-trip check before the original is replaced | `locker.py` |
| Cloud secrets | SSM SecureString | KMS-encrypted; each IAM role reads only its own parameters | `tools/aws/galaxy_ops_login/*.json` |
| Phone access | SSH | ed25519 keys | `~/.ssh` |

The AAD binds a sealed verifier to its name, so the `galaxy-ops-gpg` record cannot be swapped in for
`galaxy-ops-login`. Verifier and key are in different AWS accounts, so neither account alone can test patterns.

## Security improvements and where they stand
| Improvement | Why / how it was found | Recorded | Live on the A9 (2026-12-25) |
|---|---|---|---|
| LAN only | Android 8 without patches | ADR 0005 | yes |
| Pattern checked in a Lambda | a 3×3 grid has few patterns; a hash on the phone would fall offline in seconds | ADR 0003 | yes |
| Lockout per pattern name + Telegram alert | the caller could fake the IP | ADR 0003 | yes |
| Access list in nginx + sshd | no root, so no kernel firewall | `access.py` | yes |
| Airflow behind the Drive session | Airflow has no login of its own | ADR 0004 | yes |
| TLS on `:8443` | packet capture: the login POST readable in plain text on `:8090` | ADR 0006, CHANGELOG | yes (deployed 2026-12-25; cert for both phone IPs) |
| CSP + Permissions-Policy | `nikto` scan: headers missing | ADR 0006, CHANGELOG | yes (deployed 2026-12-25) |
| Secrets only in SSM | bot token and pattern hash off the phone | threat model | yes |
| pytest 8.4.2 → 9.2.0 | pip-audit in CI found PYSEC-2026-1845 | CHANGELOG | n/a (dev only) |

## Checked on the live A9 (2026-12-25)
Taken from the running phone through `adb forward`, not from the repo:

| Check | Result |
|---|---|
| `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` | present |
| TLS on `:8443` | listening, TLS 1.3, cert valid for 192.168.15.51, 192.168.68.106, 127.0.0.1 (after deploy) |
| `Content-Security-Policy`, `Permissions-Policy` | present on `:8090` and `:8443` after the deploy; no CSP violation on the login page in Chromium |
| Access list | on: an IP not ticked gets 403 from nginx and is refused by sshd; 127.0.0.1 (adb forward) still works |
| sshd auth methods | key only since 2026-12-25 (`00-keys-only.conf`); a password attempt gets `Permission denied (publickey)` |
| Session cookie | no `Secure` flag, because `:8090` is still plain HTTP on the LAN (see threat model) |

## Known limits
- The A9 runs Android 8 with no security patches; the LAN-only rule is what keeps it acceptable.
- Termux has no root, so there is no kernel firewall; the access list is enforced by nginx and sshd themselves.
- DHCP can change a device's IP, and a changed IP falls out of the access list until it is ticked again.
- A shell on the A32 is Airflow admin.
