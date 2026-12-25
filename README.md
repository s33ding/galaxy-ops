# Galaxy.ops

[![ci](https://github.com/s33ding/galaxy-ops/actions/workflows/ci.yml/badge.svg)](https://github.com/s33ding/galaxy-ops/actions/workflows/ci.yml)
[![codeql](https://github.com/s33ding/galaxy-ops/actions/workflows/codeql.yml/badge.svg)](https://github.com/s33ding/galaxy-ops/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/s33ding/galaxy-ops/badge)](https://scorecard.dev/viewer/?uri=github.com/s33ding/galaxy-ops)

**Old Android phones as a home server.** Two phones that were sitting in a drawer run Termux (no root) and serve
my files, books, videos and data pipelines at home. A Fedora PC sits in front for HTTPS, and AWS holds what the
phones should not: the secrets, the login check and the alerts.

![Drive home menu](docs/presentation/img/drive-menu.png)

Presentation (PDF, 14 slides): [docs/presentation/galaxy-ops.pdf](docs/presentation/galaxy-ops.pdf). IPs are covered and
book data is blurred in all screenshots.

## What lives where
| 🏠 At home (phones and PC) | ☁️ In AWS |
|---|---|
| Files, photos, books and videos | The secrets (SSM SecureString) |
| The website (Drive) and the data pipelines (Airflow 3) | The login check (Lambda), kept off the phone on purpose |
| The AI that runs on the PC | The cloud AI (Bedrock) |
| The list of devices allowed in | Lockout state and the Telegram alerts |

The services only answer on the home network. Files never leave the phones.

## Why a phone works
- **Android is Linux.** It runs on the Linux kernel, so with [Termux](https://termux.dev) a phone runs SSH, nginx,
  Python and SQLite like a small Linux server, without root.
- **ADB**, Android's developer tool, lets the PC mirror the screen, type into Termux and bring SSH back by itself,
  over USB or Wi-Fi. With [UAD-ng](android_tools/uad-ng/) it also removes preinstalled apps that collect data intrusively.
- **A phone is a full computer.** In 2022 the hacker behind the GTA VI leak had no laptop and broke into Rockstar with
  his phone and a smart TV in a hotel room ([BBC](https://www.bbc.com/news/technology-67663128)). The same power that
  makes a phone a server is why it needs a server's protection.

### Power, cost and batteries
- **ARM** processors are built to use little power, and the phones were already paid for: what is left is the
  electricity bill.
- **On AWS**, the closest machine, an ARM EC2 `t4g.medium` (2 vCPU, 4 GiB), is US$ 0.0336/h on demand in us-east-1:
  about **US$ 24.50 a month each**, compute only ([economize.cloud](https://www.economize.cloud/resources/aws/pricing/ec2/t4g.medium/), Dec 2026).
- **Alexa smart plugs** switch charging on and off by themselves. Charging 24/7 can swell a battery, and a phone that
  runs flat shuts down and does not come back.

## How the pieces connect
```mermaid
flowchart LR
  user([Browser at home]) -- HTTPS --> pc[PC: Caddy, the gatekeeper]
  subgraph home [Home network]
    pc --> a9[A9 phone: Drive]
    pc -- after Drive login --> a32[A32 phone: Airflow]
  end
  a9 -- "only asks: is the pattern right?" --> aws[AWS: Lambda + secrets]
  aws -- alert on every error --> tg([Telegram])
```
Ports, flows and components: [docs/architecture/overview.md](docs/architecture/overview.md). Decisions: [docs/adr/](docs/adr/README.md).

## A tour of the Drive
| | |
|---|---|
| ![Drive login with a drawn pattern](docs/security/img/drive-login.png) | **Log in by drawing.** A pattern, like on a phone. The 5th mistake locks it and each lock lasts longer (5 min up to 1 month); every mistake sends an alert to my Telegram. |
| ![Live phone status](docs/presentation/img/drive-sitrep.png) | **How the phone is doing.** CPU, memory, battery, temperatures, which services are up, the heaviest processes. |
| ![Book detail, data blurred](docs/presentation/img/drive-livro.png) | **Library.** Books with cover and author; read PDF and EPUB in the browser or download the file. |
| ![Videos page](docs/presentation/img/drive-videos.png) | **Videos.** The phone's videos; paste a YouTube link to watch it there or download it as video, audio or transcript. |
| ![Network radar and access list](docs/presentation/img/drive-rede.png) | **Who is on the network, and who gets in.** A radar lists the devices on the home network; the access list sets, per device, who may open the site and who may use SSH. Anyone not ticked is blocked by the phone itself. |
| ![Open a locked file with a second pattern](docs/presentation/img/drive-cofre.png) | **File vault.** Locks a file or folder with a second drawing. The password is made in the cloud, only for the right drawing, and never stays on the phone. The original is deleted only after the locked copy is checked. |

## How the pattern is protected
```mermaid
flowchart LR
  p[pattern] --> f[fingerprint<br/>slow to compute] --> e[sealed envelope] --> v[(account 1)]
  k[(seal key<br/>account 2)] --> n{cloud compares}
  v --> n
  n -- match --> ok([log in])
  n -- no match --> no([lockout + alert])
```
- **Fingerprint:** the pattern is never stored, only a scrypt hash of it, slow to compute on purpose.
- **Sealed envelope:** the hash is sealed with AES-256-GCM, so any tampering shows.
- **Key kept elsewhere:** the sealed record is in one AWS account and the key in another. The phone holds neither, so
  a stolen phone cannot test patterns offline.

A drawing can also be written in Japanese characters (`draw_cipher`: the path 1-5-9 is `あおけ` or `一五九`). That is a
disguise for writing a pattern down without it looking like one; the protection is the three layers above.

Layers, crypto parameters and flow diagrams: [docs/security/architecture.md](docs/security/architecture.md).
Threats and residual risk: [docs/security/threat-model.md](docs/security/threat-model.md).

![Trust zones and controls](docs/security/img/trust-zones.svg)

## What was done, and why
| Improvement | Why | Live |
|---|---|---|
| Services on the home network only | the A9 (Android 8) no longer gets security updates | yes |
| Pattern checked in the cloud | stored on the phone, a 3×3 pattern would be cracked offline in seconds | yes |
| Lockout + alert | slow down guessing and tell me about it; lockout is per pattern name because a caller could fake its IP | yes |
| Radar + access list (nginx and sshd) | Termux has no root, so the phone has no firewall of its own | yes |
| Pipelines only after login | Airflow has no password of its own | yes |
| HTTPS on direct access too (`:8443`) | going straight to the phone's IP was unencrypted: a packet capture could read the login | yes |
| Browser protection rules (CSP, Permissions-Policy) | the site did not tell the browser what to block; a `nikto` scan flagged it | yes |
| SSH keys only, no passwords | one less way in | yes |

## What it runs
| Service | Where | URL / command |
|---|---|---|
| **Drive**: files in the phone's Downloads, pattern login, share links, SQLite browser, vault, network radar | A9 | https://galaxy.ops |
| **Airflow 3**: data pipelines over SQLite files, PostgreSQL connections and AWS | A32 | https://galaxy.ops/airflow/ |
| **SSH and screens** of the phones, repaired automatically 24/7 | PC | `./ssh_con.sh a9`, `./screen_wifi.sh a32` |
| **Sensor pipeline** (original course project): Termux-API → S3 → Lambda → DynamoDB | phone + AWS | [iot/](iot/README.md) |

Requirements: [docs/business/requirements.md](docs/business/requirements.md).

## Technology
Termux (Android 8 and 13, arm64), termux-services (runit), nginx, Python 3.14 stdlib (Drive), proot-distro Debian
with Python 3.13 (Airflow 3.4.1), SQLite, Caddy + mkcert + dnsmasq (Fedora), systemd user units, adb/scrcpy,
AWS (Lambda, DynamoDB, SSM, S3, IAM), three.js (Drive UI), GitHub Actions.

## External dependencies
AWS accounts `s33ding` and `private` (us-east-1), a Telegram bot for alerts, F-Droid Termux and Termux:API, the home
router (DHCP). Full list: [docs/integrations/](docs/integrations/README.md).

## Install
```bash
# Phone, in Termux (F-Droid build)
pkg install -y git && git clone https://github.com/s33ding/galaxy-ops.git && cd galaxy-ops
PUBKEY="ssh-ed25519 AAAA... you@pc" bash termux/termux_setup.sh   # packages, sshd :8022, bashrc
bash home_server/drive/setup_drive.sh                                 # A9: Drive on :8090
bash termux/install_airflow.sh                                        # A32: Airflow

# PC (Fedora)
./android_tools/install_android_tools.sh            # adb, scrcpy
./home_server/galaxy_ops/setup_galaxy_ops.sh        # Caddy + https://galaxy.ops   (--uninstall to undo)
./home_server/galaxy_ops/lan_share.sh               # other LAN devices            (--uninstall to undo)
./tools/keepalive/install.sh                        # 24/7 SSH + adb watchdog      (--uninstall to undo)
install -D -m 644 home_server/galaxy_ops/airflow-tunnel.service ~/.config/systemd/user/ && systemctl --user enable --now airflow-tunnel
```
Component guides: [termux/](termux/README.md), [home_server/drive/](home_server/drive/README.md),
[home_server/galaxy_ops/](home_server/galaxy_ops/README.md). Device facts (IPs, users, serials): [AGENTS.md](AGENTS.md).

## Use
```bash
./ssh_con.sh a9                 # shell on the A9 (Wi-Fi, then USB; starts sshd over adb if needed)
./ssh_con.sh a32 'uptime'       # one command
./screen_wifi.sh                # both screens over Wi-Fi
./cable_con.sh                  # phone on the USB cable, any network: finds its IP, turns on adb over Wi-Fi
```
Open https://galaxy.ops, draw the pattern, then use the Airflow tile for https://galaxy.ops/airflow/.

## Tests and checks
```bash
uv venv .venv-dev && . .venv-dev/bin/activate && uv pip install -r requirements-dev.txt ruff==0.17.7 shellcheck-py==0.11.0.1
ruff check . && git ls-files '*.sh' | xargs shellcheck --severity=error && python -m pytest --cov
```
CI runs the same plus CodeQL, gitleaks, pip-audit, SBOM and OpenSSF Scorecard ([.github/workflows/](.github/workflows/)).

## Deploy, operate, recover
- Deploy and rollback per component, incidents: [docs/operations/runbooks.md](docs/operations/runbooks.md)
- Backup and restore (tested): [docs/operations/backup-restore.md](docs/operations/backup-restore.md)
- Health checks, alerts and logs: [docs/operations/monitoring.md](docs/operations/monitoring.md)

## Repository layout
| Folder | Runs on | Contents |
|---|---|---|
| [`home_server/drive/`](home_server/drive/) | A9 | Drive backend (Python stdlib) and web UI |
| [`home_server/galaxy_ops/`](home_server/galaxy_ops/) | PC | Caddy site, LAN DNS and firewall, Airflow tunnel |
| [`termux/`](termux/) | phones | setup, bashrc, install scripts (Airflow, crewai, PostgreSQL, SeaweedFS) |
| [`tools/`](tools/) | PC / AWS | keepalive service, login Lambda and IAM, PostgreSQL tunnel, adb helpers |
| [`android_tools/`](android_tools/) | PC | adb, scrcpy and UAD-ng installers |
| [`iot/`](iot/), [`aws/`](aws/) | phone + AWS | course project: sensors to S3/DynamoDB, EC2 control, IAM policies |
| [`tests/`](tests/) | PC / CI | unit tests |
| [`docs/`](docs/README.md) | | architecture, requirements, operations, security, data, governance, training, ADRs |

## Contributing, security, support
- How to contribute: [CONTRIBUTING.md](CONTRIBUTING.md). Code of conduct: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- Report vulnerabilities privately: [SECURITY.md](SECURITY.md). Never in a public issue.
- Bugs and requests: [issues](https://github.com/s33ding/galaxy-ops/issues) (templates provided).
- Changes: [CHANGELOG.md](CHANGELOG.md). Roadmap: [TASKS.md](TASKS.md).
- New maintainer: [docs/training/onboarding.md](docs/training/onboarding.md).

## Author and references
Roberto Moreira Diniz ([@s33ding](https://github.com/s33ding)). Started as Integrative Project 4, Data Science and AI
(Prof. Sérgio da Costa Côrtes); the original write-up is in [iot/README.md](iot/README.md).
Repository structure and assessment follow *Critérios de Avaliação de Repositórios no GitHub* v1.1.0
(G. J. Portella): [docs/assessment.md](docs/assessment.md).

License: none chosen yet. Until a LICENSE file is added, all rights are reserved.
