# Architecture decision records

One file per decision: context, decision, consequences. Add a new file `NNNN-title.md` for every decision that is
hard to reverse (storage, network exposure, authentication, runtime). Never edit an accepted ADR: write a new one
that supersedes it.

| # | Decision | Status |
|---|---|---|
| [0001](0001-sqlite-on-the-phones.md) | SQLite instead of PostgreSQL on the phones | Accepted |
| [0002](0002-proot-debian-for-glibc-workloads.md) | proot Debian for Airflow and crewai | Accepted |
| [0003](0003-pattern-check-in-lambda.md) | Drive pattern checked by an AWS Lambda, not on the phone | Accepted |
| [0004](0004-airflow-behind-drive-session.md) | Airflow without its own login, behind the Drive session | Accepted |
| [0005](0005-lan-only-no-internet-exposure.md) | LAN only: Caddy on the PC, no router port forwarding | Accepted |
