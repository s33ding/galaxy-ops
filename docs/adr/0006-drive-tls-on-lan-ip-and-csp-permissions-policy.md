# 0006: TLS on Drive's direct-IP port, CSP and Permissions-Policy

- Status: Accepted (2026-12)
- Area: network, application security

## Context
A security review of `https://galaxy.ops` (Caddy, TLS, headers: `X-Content-Type-Options`, `X-Frame-Options`,
`Referrer-Policy`) found it sound, but two gaps surfaced once the review widened to Drive's other access path:

1. **Plaintext HTTP on the LAN.** Drive's nginx on the phone (A9) serves the whole app, including
   `POST /api/login`, on `192.168.15.51:8090` with no TLS at all. This port is reachable directly by any
   device on the Wi-Fi that passes the access list (`allowlist.conf`, `Drive > Configurações > Acesso`) — by
   design, so Drive keeps working from other devices even when the PC/Caddy is off. Confirmed with a packet
   capture: the login POST and its JSON body are fully readable in plaintext when sent straight to `:8090`.
   The `https://galaxy.ops` path was never affected (Caddy already terminates TLS there), but anyone who
   connects to the phone's IP directly instead — which the allowlist explicitly permits — gets no encryption.
2. **Missing `Content-Security-Policy` and `Permissions-Policy` response headers.** Confirmed with `nikto`
   against Drive on the phone: both headers were absent (along with HSTS, tracked separately since it only
   makes sense once `:8090` stops being plain HTTP). Their absence means a successful script injection into
   the page (XSS, dependency compromise in `vendor/`) would execute with no browser-side restriction on
   where it could load more script/data from, and the page carried no explicit opt-out of camera, microphone
   or geolocation access even though the app never asks for any of them.

Checked before changing anything: `static/*.js` has no `navigator.mediaDevices`, `getUserMedia` or
`geolocation` calls, so blocking those permissions outright carries no functional risk. `index.html` has
exactly two inline `<script>` tags (the theme switch reading `localStorage`, and the `importmap` for
`three.js`) and no inline `style="..."` anywhere, and no script or stylesheet is loaded from outside the
app's own origin (no CDN, no external fonts).

## Decision
- **TLS on the direct-IP path too.** Added a second `listen 8443 ssl` on the same nginx `server {}` block
  that already serves `:8090`, using a certificate for `192.168.15.51` issued by the same mkcert CA that
  signs `galaxy.ops` for Caddy. Port `:8090` (plain HTTP) was kept running in parallel rather than replaced:
  some devices on the allowlist may be bookmarked to `http://<phone-ip>:8090`, and migrating them was out of
  scope for this change. `:8443` is the encrypted alternative for anyone who wants it today; nothing that
  used `:8090` before had to change.
- **CSP via per-script SHA-256 hashes, not `'unsafe-inline'`.** `script-src 'self' 'sha256-...' 'sha256-...'`
  allow-lists the exact text of the two inline scripts instead of all inline script, so an attacker who
  manages to inject a third script still gets blocked. `style-src 'self'`, `img-src 'self'`, `font-src
  'self'`, `connect-src 'self'` match what the app actually loads (nothing external). `object-src 'none'`,
  `base-uri 'none'` and `form-action 'self'` close off plugin embeds, `<base>`-tag hijacking and form
  hijacking, none of which the app uses. `frame-ancestors 'none'` backs up the existing `X-Frame-Options:
  DENY`.
- **Permissions-Policy denies camera, microphone, geolocation, motion sensors, USB and payment for every
  origin.** `interest-cohort=()` opts out of FLoC/Topics-style tracking as well. Verified safe because the
  app never requests any of these.
- Both headers are set once via nginx `map`/`set` variables and repeated with `add_header ... always` in
  every `location` block, matching how the existing security headers in this file are already applied (nginx
  does not inherit `add_header` into a location that sets its own).

## Consequences
- `https://192.168.15.51:8443` shows a certificate warning on any device that hasn't installed the mkcert
  root CA (same situation `galaxy.ops` would be in on a fresh device); trusting the CA once covers every
  future cert from it, including this one (see `docs/operations/runbooks.md`).
- `:8090` stays plaintext by design (compatibility), so the LAN sniffing risk is only closed for traffic that
  actually uses `:8443`. `:8090` is tracked as residual risk in `docs/security/threat-model.md` until a
  follow-up decides whether to retire it (e.g. once every device that needs it has the mkcert CA installed
  and can move to `:8443`).
- The CSP hash values are tied to the exact byte content of the two inline `<script>` tags in `index.html`.
  Editing either one (even whitespace) changes its SHA-256 hash and the new hash must be recomputed and
  pasted into `nginx-drive.conf`, or the browser will block that script and the page/theme switch will break
  silently. The command to recompute is documented inline as a comment next to the CSP directive.
- No functional regression expected: verified via `nginx -t`, a live reload, and `curl` against both `:8090`
  and `:8443` (200 OK, correct headers, `/api/login` still 401 without credentials). CSP enforcement itself
  is client-side and still needs a manual check in an actual browser's console for both inline scripts and
  the `three.js` module import before this is considered fully verified.
- Deployed on the A9 on 2026-12-25 (it had stayed in the repo until then). Added `frame-src` for the fixed embed
  players in `media.js` (YouTube nocookie and the EMBED table), which `default-src 'self'` would have blocked.
  The cert file is now `drive.pem` (no IP in the name), made by `tools/drive_tls.sh` for all the phone's IPs.
  Chromium loaded the login page (inline scripts, three.js import, WebGL) on `:8090` and `:8443` with no CSP
  violation in the console. Pages behind the login still need the same check by the owner.
