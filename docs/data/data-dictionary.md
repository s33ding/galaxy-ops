# Data model and dictionary

## Stores
| Store | Engine | Location | Owner module |
|---|---|---|---|
| Drive DB | SQLite | A9 `~/.config/drive/drive.db` (mode 600) | `home_server/drive/*.py` |
| Airflow metadata | SQLite (WAL) | A32 `Download/data_eng/airflow/airflow.db` | Airflow (schema managed by `airflow db migrate`) |
| Login lockout | DynamoDB | `galaxy-ops-login-backoff` (account private) | Lambda |
| Alert log | DynamoDB | `galaxy-ops-alerts`, TTL 90 days | Lambda |
| Pattern history | DynamoDB | `draw-cipher-history` (account s33ding) | draw_cipher (PC) |
| Pattern verifiers | SSM SecureString | `/draw_cipher/<name>` | draw_cipher |
| Sensor data (course project) | S3 + DynamoDB | bucket `s33ding-termux` | `iot/` |

Schema changes: each Drive module creates its tables with `CREATE TABLE IF NOT EXISTS`; new columns are added with
`ALTER TABLE ... ADD COLUMN` guarded by a check. There are no destructive migrations; rollback = restore the backup
([backup-restore](../operations/backup-restore.md)). Airflow migrations: `airflow db migrate`, downgrade with
`airflow db downgrade --to-version <v>` or restore the backup.

## Drive DB (`drive.db`)
### auth (one row: Drive password)
| Column | Type | Meaning |
|---|---|---|
| id | INTEGER PK, CHECK id = 1 | single row |
| salt | TEXT | PBKDF2 salt |
| iterations | INTEGER | PBKDF2 iterations |
| hash | TEXT | PBKDF2 hash (secret: read as NULL in the SQLite browser) |
| updated_at | TEXT | datetime('now') |

### sessions
| Column | Type | Meaning |
|---|---|---|
| token_hash | TEXT PK | hash of the cookie token (the token itself is never stored) |
| created, expires | INTEGER | Unix seconds |

### login_backoff (password mode lockout, per IP)
| Column | Type | Meaning |
|---|---|---|
| ip | TEXT PK | client IP (from nginx `X-Real-IP`) |
| fails | INTEGER | wrong passwords since last success |
| level | INTEGER | lockouts so far (lock = 30 s × 3^level, max 6 h) |
| locked_until, last_fail | REAL | Unix seconds; forgotten after 24 h without failures |

### shares (temporary public links)
| Column | Type | Meaning |
|---|---|---|
| token | TEXT PK | `secrets.token_urlsafe(16)` |
| store, path | TEXT | shared file |
| created, expires | INTEGER | Unix seconds, max 7 days |

### access_devices (allow list)
| Column | Type | Meaning |
|---|---|---|
| ip | TEXT PK | IPv4 of the device |
| name | TEXT | UI label only, never written to a config file |
| browser, ssh | INTEGER (0/1) | allowed in nginx / sshd |
| updated | INTEGER | Unix seconds |

### settings / profile
| Table | Columns | Meaning |
|---|---|---|
| settings | key TEXT PK, value TEXT, updated INTEGER | theme, wallpaper, home animation, `access_on` |
| profile | id = 1, avatar BLOB (256×256 JPEG), updated | owner picture |

### folders (folder tiles)
store, path (PK together), parent, name, icon, hue, pos, hidden, inode, created, updated.

### net_hosts / net_scans (network inventory)
| Table | Columns |
|---|---|
| net_hosts | ip PK, mac, vendor, hostname, label, ports (JSON list), online, first_seen, last_seen |
| net_scans | id PK, profile, target, started, finished, status, hosts_up, error |

### yt_videos
id (YouTube id) PK, title, channel, duration (s), url, mp4, mp4_quality, mp3, mp3_quality, transcript, caption, created, updated.

## DynamoDB
| Table | Key | Attributes |
|---|---|---|
| galaxy-ops-login-backoff | name (S) | fails, level, locked_until, last_fail (N) |
| galaxy-ops-alerts | pk (S) = "alerts", ts (N) | text (S), sent (BOOL), expires (N, TTL) |
| draw-cipher-history | name (S), version (N) | changed_at, group, kms_key, encryption_key (no hashes) |

## Data handling and LGPD
- **Personal data stored**: IP addresses and user agents of login attempts (lockout, alerts), MAC addresses and
  hostnames of devices on the home network (inventory), the owner's photo, and whatever files the owner keeps.
- **Legal basis and scope**: private, household use by one person (LGPD art. 4, I: processing by a natural person
  for private, non-economic purposes is outside the law's scope). If the system is ever used for other people or a
  business, this section must be reviewed: purpose, consent, retention and a data controller.
- **Retention**: alerts 90 days (TTL), lockout rows forgotten after 24 h (Drive) / 60 days (Lambda), Lambda logs
  30 days, inventory until deleted from the UI.
- **Security**: see [threat model](../security/threat-model.md). Secrets are never in these tables in plain text.
- **Deletion**: the SQLite browser is read-only by design. Delete with the UI actions (revoke a share, clear a
  label) or with `sqlite3 ~/.config/drive/drive.db` over SSH.
