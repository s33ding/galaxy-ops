"""Folder registry in SQLite (drive.db, table folders): mirrors the real folders of a store and remembers, for each
one, the icon, colour, order and visibility chosen in the Drive.

The file system is the source of truth for which folders exist and what they are called. SQLite adds the extras:
  - sync()   lists the folders on disk and brings the table in line: new folders get a default icon, vanished ones
             are dropped, and a folder renamed outside the Drive (Termux, a file manager) keeps its icon because the
             phone keeps the same inode when a folder is renamed.
  - rename() renames on disk and in the table (the folder and everything below it) in one step.
  - style() / order() save icon, colour, hidden flag and position.
"""
import os
import re
import time
import unicodedata
from pathlib import Path

import sqlite_auth  # same database file as the login (~/.config/drive/drive.db, mode 600)

SCHEMA = """
CREATE TABLE IF NOT EXISTS folders (
    store   TEXT NOT NULL,
    path    TEXT NOT NULL,                 -- relative to the store root, e.g. 'BOOKS' or 'BOOKS/Novels'
    parent  TEXT NOT NULL,                 -- parent path ('' = top level)
    name    TEXT NOT NULL,
    icon    TEXT NOT NULL DEFAULT 'folder',
    hue     TEXT NOT NULL DEFAULT 'orange',
    pos     INTEGER NOT NULL DEFAULT 0,
    hidden  INTEGER NOT NULL DEFAULT 0,
    inode   INTEGER,
    created INTEGER NOT NULL,
    updated INTEGER NOT NULL,
    PRIMARY KEY (store, path)
);
CREATE INDEX IF NOT EXISTS folders_parent ON folders (store, parent, pos);
"""

ICONS = {"folder", "book", "photos", "film", "music", "game", "code", "terminal", "lock", "shield", "star", "heart",
         "house", "cloud", "file", "camera", "briefcase", "cart", "mail", "gift", "download", "globe", "settings", "db"}
HUES = ["orange", "sky", "green", "violet", "amber", "sage", "red", "pink", "slate"]
_BAD_EMOJI = re.compile(r"[\x00-\x1f<>&\"'`\\]")

# default icon guessed from the folder name
GUESS = [
    (("book", "livro", "ebook", "pdf", "doc", "estud"), "book"), (("foto", "photo", "pic", "imag", "camera", "space"), "photos"),
    (("film", "movie", "video", "cinema", "serie"), "film"), (("music", "musica", "mus", "audio", "podcast"), "music"),
    (("game", "jogo"), "game"), (("code", "dev", "src", "proj"), "code"), (("down",), "download"),
    (("work", "trab", "job"), "briefcase"), (("backup", "cloud", "nuvem"), "cloud"), (("priv", "secret", "lock", "cofre", "porn", "prn", "xxx", "nsfw", "+18"), "lock"),
]


def _con():
    con = sqlite_auth._connect()
    con.executescript(SCHEMA)
    return con


def _guess(name: str):
    low = "".join(c for c in unicodedata.normalize("NFD", name.lower()) if unicodedata.category(c) != "Mn")   # "Música" -> "musica"
    icon = next((i for keys, i in GUESS if any(k in low for k in keys)), "folder")
    return icon, HUES[sum(map(ord, low)) % len(HUES)]


def _join(parent: str, name: str) -> str:
    return f"{parent}/{name}" if parent else name


def _disk_dirs(root: Path, parent: str):
    base = root / parent if parent else root
    out = []
    try:
        with os.scandir(base) as it:
            for e in it:
                if e.name.startswith(".") or not e.is_dir(follow_symlinks=False):
                    continue
                try:
                    out.append((e.name, e.stat().st_ino))
                except OSError:
                    continue
    except FileNotFoundError:
        pass
    return out


def valid_icon(icon: str) -> str:
    if icon in ICONS:
        return icon
    if icon.startswith("emoji:") and 1 <= len(icon) - 6 <= 12 and not _BAD_EMOJI.search(icon):
        return icon
    raise ValueError("unknown icon")


def with_icon(store: str, root: Path, icon: str) -> list:
    """Top-level folders that have this icon. The Cinema page reads the "film" folders, Music the "music" ones and
    everything leaves out "lock" (private). The icon stays with the folder when it is renamed."""
    return [f["path"] for f in sync(store, root) if f["icon"] == icon]


def sync(store: str, root: Path, parent: str = "") -> list:
    """Bring the table in line with the disk for one level and return the rows (ordered, hidden ones included)."""
    now = int(time.time())
    disk = {n: ino for n, ino in _disk_dirs(root, parent)}
    with _con() as con:
        rows = {r[0]: r for r in con.execute(
            "SELECT name, path, icon, hue, pos, hidden, inode FROM folders WHERE store = ? AND parent = ?", (store, parent))}
        gone = [r for n, r in rows.items() if n not in disk]
        taken = {r[6] for n, r in rows.items() if n in disk}
        maxpos = max([r[4] for r in rows.values()] + [-1])
        for name, ino in sorted(disk.items(), key=lambda kv: kv[0].lower()):
            path = _join(parent, name)
            if name in rows:
                if rows[name][6] != ino:
                    con.execute("UPDATE folders SET inode = ?, updated = ? WHERE store = ? AND path = ?", (ino, now, store, path))
                continue
            moved = next((g for g in gone if g[6] == ino and ino not in taken), None)   # renamed outside the Drive
            if moved:
                gone.remove(moved)
                _repath(con, store, moved[1], path, name, now)
                continue
            icon, hue = _guess(name)
            maxpos += 1
            con.execute("INSERT INTO folders (store, path, parent, name, icon, hue, pos, hidden, inode, created, updated) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)", (store, path, parent, name, icon, hue, maxpos, ino, now, now))
        for g in gone:   # vanished: drop the row and everything below it
            con.execute("DELETE FROM folders WHERE store = ? AND (path = ? OR path LIKE ? ESCAPE '\\')",
                        (store, g[1], g[1].replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "/%"))
        out = con.execute("SELECT path, name, icon, hue, pos, hidden FROM folders WHERE store = ? AND parent = ? "
                          "ORDER BY pos, lower(name)", (store, parent)).fetchall()
    return [{"path": p, "name": n, "icon": i, "hue": h, "pos": s, "hidden": bool(x)} for p, n, i, h, s, x in out]


def _repath(con, store: str, old: str, new: str, name: str, now: int):
    """Move a row and all rows below it from path `old` to `new`."""
    con.execute("UPDATE folders SET path = ?, name = ?, parent = ?, updated = ? WHERE store = ? AND path = ?",
                (new, name, new.rsplit("/", 1)[0] if "/" in new else "", now, store, old))
    for path, in con.execute("SELECT path FROM folders WHERE store = ? AND path LIKE ? ESCAPE '\\'",
                             (store, old.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "/%")).fetchall():
        child = new + path[len(old):]
        con.execute("UPDATE folders SET path = ?, parent = ?, updated = ? WHERE store = ? AND path = ?",
                    (child, child.rsplit("/", 1)[0], now, store, path))


def renamed(store: str, old: str, new: str):
    """Call after a folder was renamed on disk by the Drive: keeps its row (icon, colour, order) and its subfolders."""
    name = new.rsplit("/", 1)[-1]
    with _con() as con:
        if con.execute("SELECT 1 FROM folders WHERE store = ? AND path = ?", (store, old)).fetchone():
            con.execute("DELETE FROM folders WHERE store = ? AND path = ? AND path != ?", (store, new, old))   # case-only: same row
            _repath(con, store, old, new, name, int(time.time()))


def style(store: str, path: str, icon: str = None, hue: str = None, hidden: bool = None):
    sets, args = [], []
    if icon is not None:
        sets.append("icon = ?"); args.append(valid_icon(icon))
    if hue is not None:
        if hue not in HUES:
            raise ValueError("unknown colour")
        sets.append("hue = ?"); args.append(hue)
    if hidden is not None:
        sets.append("hidden = ?"); args.append(1 if hidden else 0)
    if not sets:
        return
    with _con() as con:
        cur = con.execute(f"UPDATE folders SET {', '.join(sets)}, updated = ? WHERE store = ? AND path = ?", (*args, int(time.time()), store, path))
        if not cur.rowcount:
            raise FileNotFoundError


def order(store: str, parent: str, paths: list):
    with _con() as con:
        for pos, path in enumerate(paths):
            con.execute("UPDATE folders SET pos = ? WHERE store = ? AND parent = ? AND path = ?", (pos, store, parent, path))
