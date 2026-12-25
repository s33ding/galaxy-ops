# 0005: LAN only: Caddy on the PC, no router port forwarding

- Status: Accepted (2026-12)
- Area: network

## Context
The phones cannot bind ports below 1024 (no root), and HTTPS needs a certificate. Publishing to the internet
(port forwarding, Cloudflare Tunnel) would put a phone with no OS updates (A9: Android 8) in front of attackers.

## Decision
- Caddy on the Fedora PC terminates HTTPS on 127.0.0.1 and the PC's LAN IP, with a mkcert certificate for
  `galaxy.ops` and `*.galaxy.ops` (`.ops` is not a real TLD). dnsmasq answers those names on the LAN.
- firewalld allows 53/80/443 from 192.168.15.0/24 only.
- No router port forwarding. Remote access, if ever needed, goes through a VPN (Tailscale on the PC), decided in a new ADR.

## Consequences
- Devices on the Wi-Fi need DNS 192.168.15.13 and the mkcert root CA (never the CA key).
- The PC must be on for `galaxy.ops`; the phones stay reachable directly on the LAN (`:8090`).
- The mkcert CA key in `~/.local/share/mkcert` can sign any certificate for this PC's browsers: never copy or commit it.
