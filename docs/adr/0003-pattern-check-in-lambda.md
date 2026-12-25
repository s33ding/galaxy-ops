# 0003: Drive pattern checked by an AWS Lambda, not on the phone

- Status: Accepted (2026-12)
- Area: security

## Context
A drawn pattern on a 3×3 grid has a small search space. If the phone held the hash, anyone with a shell on it (or a
stolen phone) could try every pattern offline in seconds.

## Decision
The phone never sees the hash. `pattern_auth.py` invokes Lambda `galaxy-ops-login` (account private) with a role
that may only invoke it. The Lambda reads `/draw_cipher/<name>` from SSM in account s33ding (sealed with
AES-256-GCM, key `binary-house`), compares scrypt hashes, keeps the lockout in DynamoDB per pattern name (5 free
errors, then 5 min, 30 min, 2 h, 1 day, 1 month), and sends Telegram alerts. The same function returns the Cofre
gpg passphrase only for the right `galaxy-ops-gpg` drawing.

## Consequences
- Offline guessing is not possible from the phone; online guessing is limited by the lockout.
- The login needs the internet and AWS. If AWS is down, switch the Drive back to password mode
  (remove `auth_mode`, `drive-restart`; [runbook](../operations/runbooks.md)).
- Lockout is per name, not per IP (the caller could fake the IP), so an attacker can lock the owner out for a while;
  unlocking early means deleting the DynamoDB item from the PC.
- Cost: a few Lambda invocations per day, within the free tier.
