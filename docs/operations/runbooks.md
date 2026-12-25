# Runbooks

Each runbook: symptom → diagnose → fix → verify. Commands run on the PC unless marked. Device facts (IPs, users,
serials) are in [AGENTS.md](../../AGENTS.md). In SSH sessions to a phone, `sv` needs `SVDIR=$PREFIX/var/service`.

## Deploy and rollback per component
| Component | Deploy | Verify | Rollback |
|---|---|---|---|
| Drive (A9) | `D=/storage/emulated/0/Download/Scripts/termux-proj/drive; tar -C home_server/drive -cf - --exclude=draw_patterns.json --exclude=__pycache__ . \| ssh termux "tar -xf - -C $D && bash $D/setup_drive.sh"` | `curl -s https://galaxy.ops/api/login/mode` → 200 | `git checkout <previous> -- home_server/drive` and deploy again |
| Caddy site (PC) | `sudo install -m 644 home_server/galaxy_ops/galaxy.caddyfile /etc/caddy/Caddyfile.d/ && sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile && sudo systemctl reload caddy` | `curl -sI https://galaxy.ops` | copy back `/etc/caddy/Caddyfile.d/galaxy.caddyfile.bak-<time>`, reload |
| Airflow (A32) | `scp termux/install_airflow.sh a32:termux-setup/ && ssh a32 'bash termux-setup/install_airflow.sh'` | health 4× healthy | `AIRFLOW_VERSION=<old> bash install_airflow.sh`; restore `airflow.db` ([backup](backup-restore.md)) if a migration ran |
| DAGs (A32) | copy into `Download/data_eng/dags/` | DAG appears in the UI within 1 min | delete or restore the file |
| Login Lambda | `tools/aws/galaxy_ops_login/deploy.sh` | log in to the Drive | `git checkout <previous> -- tools/aws/galaxy_ops_login && deploy.sh` |
| keepalive / tunnel (PC) | `tools/keepalive/install.sh`; `systemctl --user enable --now airflow-tunnel` | `systemctl --user status ...` | `install.sh --uninstall`; `systemctl --user disable --now airflow-tunnel` |
| galaxy.ops from scratch | `home_server/galaxy_ops/setup_galaxy_ops.sh`, `lan_share.sh` | URLs in the README | both scripts have `--uninstall` |

## Phone rebooted
- Symptom: keepalive logs "SSH not answering", Drive 502, `adb devices` misses `:5555`.
- Fix: open the Termux app once on the phone (bashrc starts sshd, nginx, Drive; termux-services starts Airflow).
  With the USB cable plugged in, keepalive does this by itself (opens Termux, types `sshd`) and re-enables adb over
  Wi-Fi (`adb tcpip 5555`). Without a cable adb over Wi-Fi stays off until the next USB connection.
- Verify: `journalctl --user -u phone-keepalive -n 5`, `curl -sI https://galaxy.ops`.

## Phone not reachable over Wi-Fi (ARP)
- Symptom: `ssh termux` times out, `ip neigh` shows `INCOMPLETE` for the phone.
- Cause: Wi-Fi power saving stops answering ARP while idle.
- Fix: `adb -s <serial> shell ping -c2 192.168.15.13` (any packet from the phone). `ssh_con.sh` and keepalive do it.
- If the IP changed (DHCP): `./ssh_con.sh a9` finds it by MAC and prints it; update `~/.ssh/config`,
  `galaxy.caddyfile`, AGENTS.md, and reserve the IP in the router.

## SSH key refused
- Symptom: `Permission denied (publickey)`.
- Fix: `./ssh_con.sh a9` re-adds the PC key by typing into Termux over adb (cable or adb over Wi-Fi). sshd is key-only
  (`$PREFIX/etc/ssh/sshd_config.d/00-keys-only.conf`), so a password does not work. Without adb: in Termux,
  `rm $PREFIX/etc/ssh/sshd_config.d/00-keys-only.conf && pkill -HUP sshd`, add the key, then put the file back.

## Drive returns 502 on galaxy.ops
1. `curl -s -o /dev/null -w '%{http_code}' http://192.168.15.51:8090/api/login/mode` (direct to the phone).
2. Not 200: `ssh termux 'pgrep -f "nginx: master"; pgrep -f server.py'`; restart with `ssh termux drive-restart`
   and `ssh termux 'nginx -s reload || nginx'`.
3. 200 directly but 502 via Caddy: `journalctl -u caddy -n 30`; check `PHONE_IP` in the Caddy site.

## Drive over HTTPS on the LAN (direct IP, port 8443)
- `https://<phone-ip>:8443` serves the same Drive as `:8090`, but with TLS (mkcert cert for the phone's IPs,
  same CA as Caddy's `galaxy.ops`). Port `8090` (plain HTTP) is unchanged and still open for the same
  allowlisted devices; `8443` is an additional, encrypted option for direct-IP access on the LAN.
- Browsers on devices that don't have the mkcert CA installed will show a certificate warning on `:8443`
  (expected; see "Trust the mkcert CA on a LAN device" below). `galaxy.ops`/Caddy already trusts it and is
  unaffected either way.
- Cert/key: A9 `~/.config/drive/tls/drive.pem` and `drive-key.pem` (644/600), referenced in
  `$PREFIX/etc/nginx/conf.d/drive.conf`. Today it covers 192.168.15.51, 192.168.68.106, 127.0.0.1 and localhost.
- Phone IP changed: with the A9 on the USB cable, run `tools/drive_tls.sh` on the PC (or pass the IPs:
  `tools/drive_tls.sh <ip> ...`). It signs a new cert with the same mkcert CA, copies it to the phone over ssh
  and reloads nginx. The key is never printed or kept on the PC.
- Trust the mkcert CA on a LAN device (optional, removes the browser warning on `:8443`; does nothing for
  `:8090` or for `galaxy.ops`, which already works without it on the PC):
  1. Get the CA root cert from the PC: `mkcert -CAROOT` points to a folder containing `rootCA.pem`.
  2. Android: copy `rootCA.pem` to the device, Settings > Security > Encryption & credentials > Install a
     certificate > CA certificate, select the file. (Android 7+ shows a persistent "network may be monitored"
     notice for user-installed CAs; expected for a self-managed CA.)
  3. Desktop (Linux/mac/Windows): import only `rootCA.pem` into the OS or browser trust store. Never copy
     `rootCA-key.pem` to another machine: anyone with it can make certificates those devices trust for any site.
  4. This only needs to be done once per device, regardless of how many mkcert certs it later needs to trust.


## Drive CSP breaks the page after editing index.html
- Symptom: after changing anything in the two inline `<script>` tags in `index.html` (the theme switch or
  the `importmap`), the page loads with a blank/broken state and the browser console (F12) shows a
  `Content-Security-Policy` violation naming a `sha256-...` value that doesn't match.
- Cause: the CSP in `nginx-drive.conf` (`$drive_csp`) allow-lists those two scripts by the exact SHA-256 hash
  of their text; any edit, including whitespace, changes the hash.
- Fix: recompute the hash for the edited script and paste it into the `script-src` directive in
  `nginx-drive.conf`, then redeploy and `nginx -s reload`:
  ```bash
  sed -n '10p' index.html | sed 's#.*<script>\(.*\)</script>.*#\1#' | openssl dgst -sha256 -binary | openssl base64
  ```
  (adjust the line number/selector for the importmap script if that one changed instead).
- A third inline script (new feature, injected content) needs a third hash added the same way, or it will
  always be blocked regardless of whether it's legitimate — that's the point of not using `'unsafe-inline'`.

## Login locked or AWS down
- Locked pattern: wait, or unlock early from the PC:
  `aws dynamodb delete-item --profile private-admin --region us-east-1 --table-name galaxy-ops-login-backoff --key '{"name":{"S":"galaxy-ops-login"}}'`.
- Locked password (per IP): delete the row from `login_backoff` in A9 `drive.db`.
- AWS unreachable: switch to password mode: remove `auth_mode` from A9 `~/.config/drive/config.json`, `drive-restart`;
  `drive-passwd` sets a new password if needed.

## Airflow down or /airflow/ returns 502
1. `systemctl --user is-active airflow-tunnel` → if not, `systemctl --user restart airflow-tunnel`.
2. `ssh a32 'SVDIR=$PREFIX/var/service sv status airflow; tail -30 $PREFIX/var/log/sv/airflow/current'`.
3. Restart: `ssh a32 'SVDIR=$PREFIX/var/service sv restart airflow'` (takes about 1 min to be healthy).
4. A task failed with "Executor reported that the task instance ... [queued]": the worker was killed or ran out of
   memory; check `free -m` on the A32, lower `AIRFLOW__CORE__PARALLELISM` in `airflow-run`, rerun the task.

## Livros chat (librarian) does not answer
1. PC: `pg1`, then `systemctl --user is-active kb-api kb-tunnel` (restart the one that is not active).
2. `curl -s 127.0.0.1:8765/health` on the PC and `ssh termux 'curl -s 127.0.0.1:8765/health'` must both answer.
3. Logs: `journalctl --user -u kb-api -u kb-tunnel -n 50`. Answers take 1-3 min on the PC CPU.
4. Add books: `cd ~/levav-it/crewai/knowledge_base && .venv/bin/python -m crew.main library [--limit N] [filter]`.
Install/undo: `tools/kb/install.sh [--uninstall]`.

## Leaked secret
1. **Rotate first**: AWS key → `aws iam create-access-key --user-name termux --profile s33ding` piped to the phone
   file, then `aws iam delete-access-key` for the old one. Telegram token → BotFather `/revoke`, new value in SSM.
   Drive password → `drive-passwd`. Airflow fernet key → `airflow rotate-fernet-key` with old and new keys.
2. Check use: CloudTrail (AWS), Telegram alert history.
3. Remove from git history (`git filter-repo`), force-push only with the owner, and tell GitHub support for cached views.
4. Record it in CHANGELOG under "Security".

## Monthly maintenance
- `for h in termux a32; do ssh $h 'pkg upgrade -y -o Dpkg::Options::=--force-confnew'; done` (the `update` alias only exists in interactive shells); reopen Termux afterwards.
- Merge Dependabot PRs; check the CI weekly run.
- Backup ([backup-restore](backup-restore.md)).
- Remove old Airflow logs: `ssh a32 'find /storage/emulated/0/Download/data_eng/airflow/logs -mtime +30 -delete'`.
