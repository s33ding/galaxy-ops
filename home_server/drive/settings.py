"""Drive settings in SQLite (drive.db, table settings): one row per key, e.g. theme = "midnight".
The profile picture lives in the same database (table profile, one row, JPEG BLOB).

Only known keys and values are accepted (THEMES), so the browser can never store arbitrary CSS or text here.
The one free-form value, "wallpaper", is a photo path in the local store that server.py checks before saving.
The picture is re-encoded by Pillow (square, 256 px, JPEG, no EXIF/GPS), so only clean pixels are stored.
"""
import io
import time

import sqlite_auth  # same database file and permissions (~/.config/drive/drive.db, mode 600)

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (
    key     TEXT PRIMARY KEY,
    value   TEXT NOT NULL,
    updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS profile (
    id      INTEGER PRIMARY KEY CHECK (id = 1),   -- one row: the Drive owner's picture
    avatar  BLOB    NOT NULL,                     -- 256x256 JPEG
    updated INTEGER NOT NULL
);
"""
AVATAR = 256
MAX_UPLOAD = 15 * 1024 * 1024

# id -> label shown in the picker. The colours live in style.css (html[data-theme="..."]).
THEMES = {
    "galaxy": "Galaxy (padrão)",
    "midnight": "Meia-noite",
    "amoled": "AMOLED",
    "forest": "Floresta",
    "violet": "Violeta",
    "light": "Claro",
    "redteam": "Red Team",
}
DEFAULTS = {"theme": "galaxy"}
ALLOWED = {"theme": set(THEMES)}


def _con():
    con = sqlite_auth._connect()
    con.executescript(SCHEMA)
    return con


def get_all() -> dict:
    with _con() as con:
        rows = dict(con.execute("SELECT key, value FROM settings").fetchall())
        wp = con.execute("SELECT value, updated FROM settings WHERE key = 'wallpaper'").fetchone()
        pic = con.execute("SELECT updated FROM profile WHERE id = 1").fetchone()
    out = dict(DEFAULTS)
    out.update({k: v for k, v in rows.items() if k in ALLOWED and v in ALLOWED[k]})
    out["avatar"] = pic[0] if pic else None   # timestamp, used by the page to bust the image cache
    out["wallpaper"] = wp[1] if wp and wp[0] else None   # same idea: ?v= for the image URL
    out["wallpaper_path"] = wp[0] if wp and wp[0] else None   # so the picker can mark the chosen photo
    ha = rows.get("home_anim", "radar")
    out["home_anim"] = ha if ha == "off" or HOME_ANIM.fullmatch(ha) else "radar"   # server.py keeps only one of the two on
    return out


def avatar():
    """(jpeg bytes, updated) or None."""
    with _con() as con:
        return con.execute("SELECT avatar, updated FROM profile WHERE id = 1").fetchone()


def set_avatar(data: bytes) -> int:
    from PIL import Image, ImageOps
    Image.MAX_IMAGE_PIXELS = 40_000_000   # refuse decompression bombs
    try:
        with Image.open(io.BytesIO(data)) as im:
            im = ImageOps.exif_transpose(im)
            im = ImageOps.fit(im.convert("RGB"), (AVATAR, AVATAR), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            im.save(buf, "JPEG", quality=85, optimize=True)   # new file: no EXIF, no GPS
    except Exception:
        raise ValueError("not an image")
    now = int(time.time())
    with _con() as con:
        con.execute("INSERT INTO profile (id, avatar, updated) VALUES (1, ?, ?) "
                    "ON CONFLICT (id) DO UPDATE SET avatar = excluded.avatar, updated = excluded.updated", (buf.getvalue(), now))
    return now


HOME_ANIM = __import__("re").compile(r"[a-z0-9-]{1,40}")   # id = file name in static/backgrounds


def set_home_anim(value: str) -> None:
    """'off' or an animation id (server.py checks that the file exists)."""
    if value != "off" and not HOME_ANIM.fullmatch(value):
        raise ValueError("invalid setting home_anim")
    with _con() as con:
        con.execute("DELETE FROM settings WHERE key = 'home_bg'")   # older setting (wallpaper OR animation)
        con.execute("INSERT INTO settings (key, value, updated) VALUES ('home_anim', ?, ?) "
                    "ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated = excluded.updated", (value, int(time.time())))


WALLPAPER_MAX = 2560   # longest side of the copy sent to the browser


def wallpaper_path():
    """Relative path of the home wallpaper in the local store, or None."""
    with _con() as con:
        row = con.execute("SELECT value FROM settings WHERE key = 'wallpaper'").fetchone()
    return row[0] if row and row[0] else None


def set_wallpaper(rel: str) -> None:
    """rel = photo path relative to the local store root, already checked by server.py ('' = no wallpaper)."""
    with _con() as con:
        if not rel:
            con.execute("DELETE FROM settings WHERE key = 'wallpaper'")
            return
        con.execute("INSERT INTO settings (key, value, updated) VALUES ('wallpaper', ?, ?) "
                    "ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated = excluded.updated", (rel, int(time.time())))


def wallpaper_jpeg(src, cache_dir) -> bytes:
    """JPEG copy of the wallpaper, at most WALLPAPER_MAX px, no EXIF; cached by path + mtime + size."""
    import hashlib
    from pathlib import Path

    from PIL import Image, ImageOps
    st = src.stat()
    key = hashlib.sha1(f"{src}|{st.st_mtime_ns}|{st.st_size}|{WALLPAPER_MAX}".encode()).hexdigest()
    out = Path(cache_dir) / f"{key}.jpg"
    if out.exists():
        return out.read_bytes()
    Image.MAX_IMAGE_PIXELS = 80_000_000
    with Image.open(src) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        im.thumbnail((WALLPAPER_MAX, WALLPAPER_MAX), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=84, optimize=True, progressive=True)
    out.parent.mkdir(parents=True, exist_ok=True)
    for old in out.parent.glob("*.jpg"):   # keep only the current one
        old.unlink(missing_ok=True)
    out.write_bytes(buf.getvalue())
    return buf.getvalue()


def delete_avatar() -> None:
    with _con() as con:
        con.execute("DELETE FROM profile WHERE id = 1")


def set_value(key: str, value: str) -> None:
    if key not in ALLOWED or value not in ALLOWED[key]:
        raise ValueError(f"invalid setting {key}")
    with _con() as con:
        con.execute("INSERT INTO settings (key, value, updated) VALUES (?, ?, ?) "
                    "ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated = excluded.updated",
                    (key, value, int(time.time())))
