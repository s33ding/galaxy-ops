# Onboarding: take over this home server in one afternoon

## 1. Read (30 min)
1. [README.md](../../README.md): what exists.
2. [architecture/overview.md](../architecture/overview.md): diagram, ports, flows.
3. [AGENTS.md](../../AGENTS.md): device facts (IPs, users, serials) and the rules.
4. [ADRs](../adr/): why it is built this way.

## 2. Get access (owner gives it)
- Your SSH public key in both phones' `~/.ssh/authorized_keys` (runbook "SSH key refused" shows how).
- `~/.ssh/config` aliases `termux`, `termux-usb`, `a32`, `a32-usb` (copy from AGENTS.md).
- AWS profiles `s33ding` and `private-admin` on the PC for Lambda/IAM work. The phones keep their own limited keys.
- The Drive pattern (from the owner, in person). Never written down in the repo.

## 3. Hands-on (1 h)
```bash
./ssh_con.sh a9 'uptime'                  # SSH works (Wi-Fi, then USB)
./screen_wifi.sh a32                      # see the A32 screen
journalctl --user -u phone-keepalive -n 5 # watchdog is running
curl -sI https://galaxy.ops | head -1     # Drive behind Caddy
ssh a32 'SVDIR=$PREFIX/var/service sv status airflow'
```
Then log in to https://galaxy.ops, open the Airflow tile, and trigger `hello_phone`.

## 4. Make a change (1 h)
Follow [CONTRIBUTING.md](../../CONTRIBUTING.md): branch, run the checks, PR. A good first change: add a test to
`tests/unit/` for a module below 50% coverage (`python -m pytest --cov --cov-report=term-missing`).

## 5. Know the incidents
Read [runbooks](../operations/runbooks.md) once, especially "Phone rebooted", "Drive 502" and "Leaked secret".

## Glossary
| Term | Meaning |
|---|---|
| A9 / A32 | the two phones (Samsung SM-A910F / SM-A325M) |
| Drive | the file website on the A9 (`home_server/drive/`) |
| galaxy.ops | HTTPS names served by Caddy on the PC |
| Cofre | Drive vault: gpg-encrypted files, unlocked by a second drawing |
| binary-house | AES key in SSM that seals pattern records and derives the Cofre passphrase |
| data_eng | A32 workspace `Download/data_eng` for Airflow |
| termux-services | runit supervisor in Termux (`sv`, `sv-enable`) |
