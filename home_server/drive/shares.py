"""Temporary public links (share by QR code) for single files, stored in SQLite (drive.db, table shares).

A share is a random 128-bit token bound to one store + path, with an expiry. GET /api/s/<token> serves that
file without login until it expires; nothing else is reachable with it.
"""
import io
import secrets
import socket
import time

import sqlite_auth  # same database file and permissions (~/.config/drive/drive.db, mode 600)

SCHEMA = """
CREATE TABLE IF NOT EXISTS shares (
    token   TEXT PRIMARY KEY,
    store   TEXT NOT NULL,
    path    TEXT NOT NULL,
    created INTEGER NOT NULL,
    expires INTEGER NOT NULL
);
"""
MAX_HOURS = 24 * 7


def _con():
    con = sqlite_auth._connect()
    con.executescript(SCHEMA)
    return con


def create(store: str, path: str, hours: float = 24) -> dict:
    hours = max(0.25, min(float(hours), MAX_HOURS))
    now = int(time.time())
    token = secrets.token_urlsafe(16)
    with _con() as con:
        con.execute("DELETE FROM shares WHERE expires < ?", (now,))
        con.execute("INSERT INTO shares (token, store, path, created, expires) VALUES (?, ?, ?, ?, ?)",
                    (token, store, path, now, now + int(hours * 3600)))
    return {"token": token, "expires": now + int(hours * 3600)}


def lookup(token: str):
    if not token or len(token) > 64:
        return None
    with _con() as con:
        row = con.execute("SELECT store, path, expires FROM shares WHERE token = ?", (token,)).fetchone()
    if not row or row[2] < time.time():
        return None
    return {"store": row[0], "path": row[1], "expires": row[2]}


def revoke(token: str):
    with _con() as con:
        con.execute("DELETE FROM shares WHERE token = ?", (token,))


def lan_ip() -> str:
    """The phone's address on the local network (no packet is sent: UDP connect only picks a route)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("192.168.0.1", 9))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def qr_svg(url: str):
    try:
        import segno
    except ImportError:
        return None
    buf = io.BytesIO()
    segno.make(url, error="m").save(buf, kind="svg", scale=8, border=2, dark="#1c2321", light="#ffffff",
                                    xmldecl=False, svgns=True, svgclass=None, lineclass=None)
    return buf.getvalue().decode()
