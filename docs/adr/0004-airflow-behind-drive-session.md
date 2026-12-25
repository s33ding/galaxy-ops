# 0004: Airflow without its own login, behind the Drive session

- Status: Accepted (2026-12-14)
- Area: security, integrations

## Context
The owner wanted Airflow reachable from `galaxy.ops` without a second password. Airflow 3 has its own auth manager
(generated admin password) and the Drive already has a strong login (ADR 0003).

## Decision
- Airflow runs with `simple_auth_manager_all_admins = True` and listens on **127.0.0.1:8085 of the A32 only**.
- The PC reaches it through `airflow-tunnel.service` (SSH `-L 127.0.0.1:18085:127.0.0.1:8085 a32`).
- Caddy serves `/airflow/*` on `galaxy.ops` and first calls `forward_auth` to the Drive `/api/stores` with the
  browser's cookie: 200 → proxy to the tunnel; 401/403 → redirect to `/` (the Drive login).
- Airflow's `base_url` is `https://galaxy.ops/airflow`.

## Consequences
- One login for both. Logging out of the Drive locks Airflow again.
- The Drive session becomes the only gate: binding Airflow to `0.0.0.0` or adding another proxy route without
  `forward_auth` would give anyone on the LAN admin access. This is written in AGENTS.md and the install script.
- Anyone with a shell on the A32 or SSH to it has Airflow admin. Same trust level as the shell itself.
- Airflow is only reachable through the PC; if the PC is off, use `ssh -L 8085:127.0.0.1:8085 a32` from another machine.
