# Threat model and controls

Diagrams and the controls by layer: [architecture.md](architecture.md).

Method: STRIDE per entry point. Assets: files in the A9 Downloads, the Drive login, AWS credentials, Airflow
connections (PostgreSQL passwords), the home network inventory.

## Trust boundaries
1. Home Wi-Fi → PC Caddy (:443) and phones (:8022, :8080, :8090).
2. Browser session → Drive backend (cookie).
3. Phone → AWS (IAM user `termux`, role `termux-galaxy-ops-login`).
4. Drive → local processes (nmap, gpg, ffmpeg, yt-dlp).
5. Shared storage (`/storage/emulated/0`) ↔ other Android apps with storage permission.

## Threats and controls
| Threat | Entry | Control | Residual risk |
|---|---|---|---|
| Brute force of the Drive login (S) | `/api/login` | Pattern: Lambda lockout per name up to 1 month, Telegram alert per error. Password: PBKDF2 + lockout per IP up to 6 h. | Attacker can lock the owner out (DoS) |
| Offline pattern guessing from a stolen phone (I) | phone storage | Hash only in SSM, sealed with `binary-house`; phone role may only invoke ([ADR 0003](../adr/0003-pattern-check-in-lambda.md)) | none known |
| Session theft (S) | cookie | HttpOnly, SameSite=Strict, random 256-bit token, only its hash stored; HTTPS via Caddy, and via `:8443` on the phone directly ([ADR 0006](../adr/0006-drive-tls-on-lan-ip-and-csp-permissions-policy.md)) | `:8090` kept as plain HTTP in parallel for allowlisted-device compatibility; anyone still using it is unencrypted on the LAN |
| Script injection with no browser-side containment (XSS, compromised `vendor/` dependency) (T/E) | any page | `Content-Security-Policy` with per-script SHA-256 hashes (no `'unsafe-inline'`), `object-src`/`base-uri` `'none'`, `frame-ancestors 'none'` ([ADR 0006](../adr/0006-drive-tls-on-lan-ip-and-csp-permissions-policy.md)) | CSP hashes must be recomputed by hand if the two inline scripts change; login page checked in Chromium with no violation (2026-12-25); pages behind the login not yet checked |
| Unrequested camera/mic/geolocation access from the page (I) | any page | `Permissions-Policy` denies camera, microphone, geolocation, sensors, USB, payment and FLoC for every origin; confirmed the app never requests any of them ([ADR 0006](../adr/0006-drive-tls-on-lan-ip-and-csp-permissions-policy.md)) | none known |
| Airflow admin without login (E) | `/airflow/` | Caddy `forward_auth` to the Drive; Airflow on A32 loopback only ([ADR 0004](../adr/0004-airflow-behind-drive-session.md)) | shell on A32 = Airflow admin |
| Path traversal (T/I) | file endpoints | `Store.resolve` keeps paths under the root | |
| SQL injection (T) | SQLite browser, settings | read-only connection, `query_only`, authorizer denying writes, `?` parameters; tests in `test_dbview.py` | |
| Command injection (E) | nmap, gpg, ffmpeg, yt-dlp | argv lists, fixed options, validated targets; tests in `test_netscan.py` | |
| Scanning outside the home network (abuse) | `/api/net/scan` | subnet check, private ranges only, no nmap scripts | |
| Secrets in git (I) | public repo | `.gitignore`, gitleaks on full history in CI, no secrets in docs | until GitHub push protection is on |
| Secrets read by other apps (I) | shared storage | keys in Termux private home (`~/.config/airflow`, `~/.aws`, `drive.db`, mode 600); `airflow.cfg` secrets blanked | Airflow DB on shared storage has encrypted connection passwords |
| Over-privileged AWS key on the phone (E) | `~/.aws` | IAM user limited to one bucket + two Lambdas; admin work only from the PC | |
| Vulnerable dependency (T) | pip packages, Actions | pip-audit weekly, Dependabot, dependency review, Actions pinned to SHAs, Scorecard | Termux `pkg` packages are not audited by CI |
| Outdated OS (E) | A9 Android 8 | LAN only, no internet exposure ([ADR 0005](../adr/0005-lan-only-no-internet-exposure.md)) | high: no Android security patches |
| Unauthorized devices on the LAN (S) | nginx, sshd | allow list (`access.py`, on for the A9), network radar, sshd key-only (`00-keys-only.conf`) | a device's IP changes with DHCP and drops off the list until ticked again |

## Security testing in CI
SAST: CodeQL (`security-extended`) and ruff `S` rules. SCA: pip-audit, Dependabot, dependency review.
Secrets: gitleaks. Supply chain: SHA-pinned Actions, checksum-verified downloads, OpenSSF Scorecard, SBOM.
DAST and container scanning are not applicable today (no public endpoint, no containers); see [assessment](../assessment.md).
