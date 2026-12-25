# galaxy.ops: HTTPS names for the phone server (on the Fedora PC)

| URL | Goes to (phone) |
|---|---|
| https://galaxy.ops | **main site**: Drive (login, file manager, three.js background), `192.168.15.51:8090` |
| https://drive.galaxy.ops | same Drive site (alias) |
| https://hello.galaxy.ops | nginx hello world, `192.168.15.51:8080` |
| https://galaxy.ops/airflow/ | Airflow on the **A32**, only after the Drive login (pattern) |

### Airflow (`/airflow/`)
```
browser ─► Caddy ─forward_auth (cookie)─► Drive /api/stores on the A9 ── 200 ─► tunnel 127.0.0.1:18085 ─ssh─► A32 127.0.0.1:8085
                                                                        401 ─► redirect to / (Drive login)
```
Airflow has no password of its own (`simple_auth_manager_all_admins`): the Drive login is the only gate, so Airflow
listens on the A32 loopback and the PC reaches it over SSH. Tunnel: `airflow-tunnel.service` (systemd `--user`):
```
install -D -m 644 airflow-tunnel.service ~/.config/systemd/user/ && systemctl --user enable --now airflow-tunnel
```
`502` on /airflow/: tunnel down (`systemctl --user status airflow-tunnel`) or Airflow down on the A32 (`sv status airflow`).

```
browser ──https──► Caddy on 127.0.0.1:443 (this PC, mkcert certificate) ──http──► phone 192.168.15.51:8080 / :8090
```

Why it is built like this:
- `.ops` is not a real TLD (checked against the IANA list), so the names cannot clash with a real website.
  `/etc/hosts` maps them to `127.0.0.1`.
- The phone cannot use ports 80/443 (no root), so Caddy on the PC takes 443 and forwards to the phone ports.
- mkcert creates a local CA that this PC's browsers trust, so HTTPS shows no warning. The CA key stays in
  `~/.local/share/mkcert`: never copy or commit it.
- Caddy listens on 127.0.0.1 and on the PC's wired LAN IP (192.168.15.13). `lan_share.sh` adds dnsmasq (DNS for
  `galaxy.ops`) and firewalld rules limited to 192.168.15.0/24, so other devices on the Wi-Fi can use the site.

## Set up (or repeat on a new PC)
```
./setup_galaxy_ops.sh                 # safe to re-run, needs sudo
PHONE_IP=192.168.15.40 ...            # if the phone IP changes, edit galaxy.caddyfile or set PHONE_IP in the caddy service
```
Steps the script does:
1. `dnf install caddy mkcert nss-tools`
2. `mkcert -install`, then a certificate for `galaxy.ops` and `*.galaxy.ops` in `/etc/caddy/certs` (root:caddy, 640)
3. Backs up `/etc/caddy/Caddyfile`, comments out Fedora's default `http://` site (it served a welcome page on port 80
   to the whole network), and adds `auto_https disable_redirects` (otherwise Caddy opens port 80 on all interfaces)
4. Installs `galaxy.caddyfile` as `/etc/caddy/Caddyfile.d/galaxy.caddyfile` and validates the config
5. Adds `127.0.0.1 galaxy.ops drive.galaxy.ops hello.galaxy.ops` to `/etc/hosts` (backup `/etc/hosts.bak-<time>`)
6. `systemctl enable` and `restart caddy`, then checks both URLs

## Add a new name
Add a block to `galaxy.caddyfile`, add the name to `/etc/hosts` and to `NAMES` in the script. `*.galaxy.ops` is already
in the certificate. Then `sudo install -m 644 galaxy.caddyfile /etc/caddy/Caddyfile.d/ && sudo systemctl reload caddy`.
Example for SeaweedFS S3 (on the phone it listens on localhost only, so it would also need an SSH tunnel or a change on the phone):
```
s3.galaxy.ops {
	import galaxy_tls
	reverse_proxy 127.0.0.1:8333     # with: ssh -N -L 8333:localhost:8333 termux
}
```

## Check / troubleshoot
```
systemctl status caddy
journalctl -u caddy -n 50
ss -ltn | grep -E ':(80|443) '        # must show 127.0.0.1 only
curl -I https://galaxy.ops
```
- `502 Bad Gateway`: the phone is unreachable (Wi-Fi power saving, see `termux/README.md`) or nginx is down on the phone.
- Certificate warning in a browser: that browser does not use the system or NSS store (for example a Flatpak browser).
  Run `mkcert -CAROOT` and import `rootCA.pem` in that browser.
## Other devices on the Wi-Fi (`lan_share.sh`)
The Vivo router has no local DNS, so each device needs two settings (the PC must be on):
1. DNS: set the Wi-Fi network's DNS to `192.168.15.13` (Android: Wi-Fi > network > Advanced > IP settings: Static, DNS 1 = 192.168.15.13).
   Or set it as the DNS server in the router's DHCP page, if it allows that.
2. Certificate: install `rootCA.pem` (from `mkcert -CAROOT`, never `rootCA-key.pem`) as a CA certificate, or accept the warning.
Undo: `./lan_share.sh --uninstall`.

## Undo
```
./setup_galaxy_ops.sh --uninstall     # stops caddy, removes the site, certificate and /etc/hosts line
sudo cp /etc/caddy/Caddyfile.bak-<time> /etc/caddy/Caddyfile   # optional: original Caddyfile
mkcert -uninstall                     # optional: remove the local CA from the trust stores
sudo dnf remove caddy                 # optional
```
