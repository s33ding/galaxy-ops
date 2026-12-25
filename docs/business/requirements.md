# Requirements and scope

## Purpose
Turn two old Android phones into a private home server for one person: file access, a data engineering workspace
and remote control of the phones, without root, without a paid server and without exposing anything to the internet.
The project started as a university course project (Integrative Project 4, Data Science and AI): sensor data from
Termux-API sent to AWS (S3 → Lambda → DynamoDB).

## Users and roles
| Role | Who | Access |
|---|---|---|
| Owner / operator | Roberto (single user) | Drive (pattern), SSH keys to both phones, AWS admin profiles on the PC |
| LAN guest | Devices on the home Wi-Fi | Public share links only (`/api/s/<token>`), and only if the access list allows them |
| AI agent | Kiro / Claude on the PC | SSH as the owner, following [AGENTS.md](../../AGENTS.md) |

## Functional requirements
| ID | Requirement | Where |
|---|---|---|
| FR-01 | Browse, upload, download, rename, move and delete files in the A9 Downloads folder from a browser | Drive |
| FR-02 | Log in with a drawn pattern; lock out after repeated errors; send a Telegram alert on every error | Drive + Lambda |
| FR-03 | Share one file with a temporary link and QR code (15 min to 7 days) | Drive `shares.py` |
| FR-04 | Browse any SQLite file read-only and run SELECT queries | Drive `dbview.py` |
| FR-05 | Encrypt a file or folder in place (Cofre) with a passphrase released only by a second drawing | Drive `locker.py` |
| FR-06 | Keep an inventory of devices on the home network (nmap, home subnet only) | Drive `netscan.py` |
| FR-07 | Restrict the Drive and SSH to listed device IPs | Drive `access.py` |
| FR-08 | Reach every service with a stable HTTPS name (`galaxy.ops`) from the LAN | Caddy |
| FR-09 | Keep SSH and adb over Wi-Fi available 24/7 on both phones, repairing them without the owner | `phone-keepalive` |
| FR-10 | Show and control a phone screen over Wi-Fi | `screen_wifi.sh` |
| FR-11 | Schedule data pipelines (SQLite files, PostgreSQL connections, AWS/IAM) with Airflow on the A32 | Airflow |
| FR-12 | Collect phone sensor data and store it in AWS | `iot/` (course project) |

## Non-functional requirements
| ID | Requirement | Target / evidence |
|---|---|---|
| NFR-01 | No internet exposure | No port forwarding; LAN firewall rules ([ADR 0005](../adr/0005-lan-only-no-internet-exposure.md)) |
| NFR-02 | No secrets in git | gitleaks in CI on full history |
| NFR-03 | Recover after a phone reboot without a cable | Open Termux once (bashrc starts services); keepalive repairs SSH |
| NFR-04 | Run in 3.6 GB RAM per phone | Airflow ≈ 580 MB, parallelism 4; Drive stdlib only |
| NFR-05 | Every install script safe to re-run and with an uninstall path | `--uninstall` flags, runbooks |
| NFR-06 | Brute force resistant login | Lockout up to 1 month; hash never on the phone |
| NFR-07 | Data loss limited to the last backup | Backup procedure tested ([backup-restore](../operations/backup-restore.md)) |

## Out of scope
Multiple users, public internet access, high availability across phones, regulated data (see
[data handling](../data/data-dictionary.md#data-handling-and-lgpd)).
