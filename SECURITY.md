# Security policy

This repository runs a home server: two Android phones in Termux (A9: Drive site, sshd, nginx; A32: Airflow),
a Fedora PC in front of them (Caddy for `https://galaxy.ops`, SSH tunnels) and a few AWS resources (Lambda
`galaxy-ops-login`, DynamoDB, SSM, S3). Nothing is exposed to the internet: every service is on the home LAN.

## Reporting a vulnerability
Do **not** open a public issue. Use a private advisory:
<https://github.com/s33ding/galaxy-ops/security/advisories/new>

Include the affected file or service, how to reproduce it and the impact you expect. You will get an answer
within 7 days. Fixes for confirmed issues are listed in [CHANGELOG.md](CHANGELOG.md) under "Security".

## Supported versions
Only `main` is maintained. There are no release branches.

## Scope
In scope: the code in this repository, the IAM policies in `aws/iam_policies/` and `tools/aws/`, and the
configuration it installs (Caddy site, nginx, sshd allow list, termux-services, systemd user units).
Out of scope: Termux, Android, AWS and other third-party software (report those upstream).

## How security is handled here
| Area | Control | Where |
|---|---|---|
| Secrets | No secret in git. AWS keys in `~/.aws` (mode 600), Telegram token and `binary-house` key in SSM SecureString (account private), Drive password hash and sessions in `drive.db` (600), Airflow keys in A32 `~/.config/airflow` (600). | [AGENTS.md](AGENTS.md), [docs/security/threat-model.md](docs/security/threat-model.md) |
| Secret scanning | gitleaks on the full git history in CI; GitHub secret scanning + push protection (to enable, see below) | `.github/workflows/ci.yml` |
| Authentication | Drive: pattern checked by Lambda (scrypt, lockout per pattern name: 5 min to 1 month), or password (PBKDF2) with lockout per IP. Airflow and other `galaxy.ops` paths: Caddy `forward_auth` on the Drive session. SSH: keys only. | `home_server/drive/`, `tools/aws/galaxy_ops_login/` |
| Least privilege | IAM user `termux` may use one bucket and invoke two Lambdas; the phone cannot read the pattern hash or the bot token. | `aws/iam_policies/termux_user.json`, `tools/aws/galaxy_ops_login/*.json` |
| Network | Services listen on the LAN or on loopback only. Firewalld on the PC allows 192.168.15.0/24 only. The scanner (`netscan.py`) refuses anything outside the home subnet. | `home_server/galaxy_ops/lan_share.sh` |
| SAST | CodeQL (Python, JavaScript, workflows), ruff security rules (`S`) | `.github/workflows/codeql.yml`, `ruff.toml` |
| SCA | pip-audit on every requirements file, weekly; Dependabot; dependency review on PRs | `.github/workflows/ci.yml`, `.github/dependabot.yml` |
| SBOM | SPDX JSON built by every CI run (artifact `sbom.spdx.json`) | `.github/workflows/ci.yml` |
| Supply chain | GitHub Actions pinned to commit SHAs; downloaded tools checked with SHA-256; OpenSSF Scorecard weekly | `.github/workflows/` |

## Dependency management
- Phone (Termux, Python 3.14): `requirements.txt`; packages prebuilt by Termux are installed with `pkg`, not pip.
- proot Debian (crewai, Airflow): `requirements-crewai.txt`; Airflow uses the official constraints file of its version.
- PC and CI: `requirements-dev.txt` (pinned).
A new dependency needs a reason in the PR and must pass pip-audit and dependency review.
Patches: Dependabot PRs weekly; `pkg upgrade` on the phones monthly (see [docs/operations/runbooks.md](docs/operations/runbooks.md)).

## Settings that must be turned on in GitHub (owner only)
These are account and repository settings, not files, so they are listed here and in
[docs/assessment.md](docs/assessment.md):
1. Account: two-factor authentication.
2. Settings > Code security: secret scanning, push protection, Dependabot alerts and security updates.
3. Settings > Rules: a ruleset for `main` (block force pushes and deletion, require a PR and the `ci` checks).
4. Commit signing (SSH key): `git config commit.gpgsign true` with `gpg.format ssh`, and the key added on GitHub as a signing key.
