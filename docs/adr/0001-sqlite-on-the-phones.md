# 0001: SQLite instead of PostgreSQL on the phones

- Status: Accepted (2026-12)
- Area: data

## Context
PostgreSQL 18 ran on the A9 for the Drive password and settings. Each phone has 3.6 GB of RAM, already shared with
nginx, sshd, the Drive and (on the A32) Airflow. Postgres needed its own service, tuning and dumps, and one
backend for a single user does not need a server.

## Decision
Use SQLite files: `~/.config/drive/drive.db` (Drive, mode 600) and `Download/data_eng/airflow/airflow.db`
(Airflow metadata, WAL mode). PostgreSQL was uninstalled; `termux/install_postgres.sh` stays to reinstall it, and
the last dump is in `~/backups/postgres-*.sql.gz` on the A9. The PC's PostgreSQL is still reachable with `pgt`.

## Consequences
- No database service to supervise; backup is a file copy with the SQLite backup API ([backup-restore](../operations/backup-restore.md)).
- One writer at a time. Fine for one user and a few DAGs; tested: 4 parallel writers, 800 commits, no loss, WAL on shared storage.
- Airflow on SQLite is documented by Airflow as "not for production". Accepted here: one machine, LocalExecutor, low parallelism.
  If DAG volume grows, move the metadata DB to the PC's PostgreSQL (new ADR).
