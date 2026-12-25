#!/usr/bin/env python3
"""Drive backend: password-protected file API (stdlib only) for two storages:

  local    the phone's Downloads folder ("root" in config.json)
  seaweed  optional: SeaweedFS through its filer HTTP API, when config.json has "seaweed_filer"
           (e.g. "http://127.0.0.1:8888"), including the S3 buckets under /buckets.

Runs behind nginx, which serves the static site and proxies /api/ here.

Endpoints (all under /api, all except /api/login need the session cookie).
Every file endpoint takes store=local|seaweed (default local) and path relative to the store root.
  POST   /api/login                         {"password": "..."} or {"pattern": [1, 5, 9, 6]}  -> sets session cookie
  GET    /api/login/mode                    PUBLIC: {"mode": "password"|"pattern", "grid": 3}
  POST   /api/logout
  GET    /api/stores                        available storages
  GET    /api/theme                         PUBLIC: the theme id only (the login screen uses it)
  GET    /api/access                        allow list: master switch + 2 devices (IP, browser, ssh); POST saves and applies it
  GET    /api/settings                      settings from SQLite (drive.db, table settings): theme + the theme list
  POST   /api/settings?theme=midnight       change a setting (known keys / values only)
  GET    /api/avatar                        profile picture (JPEG from SQLite, table profile)
  PUT    /api/avatar                        raw image body -> square 256 px JPEG; DELETE /api/avatar removes it
  POST   /api/settings?wallpaper=dir/f.jpg  home wallpaper: a photo of the local store (empty value = none)
  GET    /api/wallpaper                     that photo as a JPEG of at most 2560 px (cached in ~/.cache/drive-wallpaper)
  GET    /api/backgrounds                   three.js animations in static/backgrounds/*.js: [{id, label, v}]
  POST   /api/settings?home_anim=radar      home animation: an id from that list, or "off". One background at a time:
                                            choosing an animation removes the wallpaper, choosing a wallpaper sets "off"
  GET    /api/system                        phone telemetry: CPU, memory, temperature, battery, services
  POST   /api/private?path=f                 move a file into the private folder (lock icon, e.g. Private), keeping its sub-folder
  GET    /api/links                          saved video links from other sites; POST ?url= saves one, DELETE ?id= removes it
  POST   /api/compress?path=f                compress a video to 720p H.264 next to it ("<name> (comprimido).mp4"); GET = job status
  GET    /api/thumb?path=f                  320 px square JPEG thumbnail of an image or video (local store)
  GET    /api/db/tables?path=f.db           SQLite browser (read-only): tables, columns, row counts
                                            store=app: the Drive's own drive.db (hashes and tokens read as NULL)
  GET    /api/db/rows?path=f.db&table=t&offset=0&limit=100&order=col&desc=1
  POST   /api/db/query?path=f.db            {"sql": "SELECT ..."}  max 500 rows, 3 s
  POST   /api/share?path=f&hours=24         temporary public link + QR code (SVG) for one file
  GET    /api/s/<token>                     PUBLIC: download a shared file until the link expires
  GET    /api/address                       the Drive's own LAN address + QR code (status bar button)
  POST   /api/ai                            {"messages": [...]} -> {"reply": "..."}  AI chat (Bedrock, bedrock.py)
  GET    /api/epub/<b64 path>/!toc|<entry>  online EPUB reader: reading order, chapters, images
  GET    /api/cover?path=f.pdf              300x450 book cover (PDF first page, EPUB cover image)
  GET    /api/media?kind=video|audio|db|book  every video / audio / SQLite file / book (books: + title, author) under the storage root (Cinema and Music pages)
  GET    /api/files?path=dir                list a folder
  GET    /api/download?path=f[&inline=1]    download (inline=1: preview safe types; supports Range)
  PUT    /api/upload?path=dir&name=f        raw request body = file content (an existing name gets " (1)", " (2)"...)
         &replace=1                         overwrite the existing file f instead (photo crop); written to a temp file first
  POST   /api/mkdir?path=dir&name=d
  POST   /api/rename?path=f&name=new        rename inside the same folder
  DELETE /api/files?path=f                  delete a file or folder (local: only empty folders)

Config: ~/.config/drive/config.json  (created by set_password.py)
Login: "auth_mode": "pattern" uses the drawn pattern named in "patterns": {"login": "galaxy-ops-login"},
       checked by Lambda galaxy-ops-login (pattern_auth.py). Otherwise a password:
Password hash: SQLite ~/.config/drive/drive.db when "auth_store" is "sqlite" (sqlite_auth.py),
               PostgreSQL drive.auth for "postgres" (pg_auth.py), or config.json for "file"
"""
import hashlib
import hmac
import http.client
import json
import mimetypes
import os
import posixpath
import re
import secrets
import shutil
import sys
import threading
import time
import unicodedata
import urllib.parse
from datetime import datetime
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

CONFIG_PATH = Path(os.environ.get("DRIVE_CONFIG", Path.home() / ".config/drive/config.json"))
SESSION_TTL = 7 * 24 * 3600
COOKIE = "drive_session"
CHUNK = 1024 * 1024

config = json.loads(CONFIG_PATH.read_text())
lock = threading.Lock()


class Sessions:
    """Login sessions in SQLite (drive.db, table sessions): only sha256(token) and the expiry are stored,
    so a restart keeps you logged in and a leaked database cannot be used as a cookie."""
    SCHEMA = """
    CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        created    INTEGER NOT NULL,
        expires    INTEGER NOT NULL
    );
    """

    @staticmethod
    def key(token: str) -> str:
        return hashlib.sha256(token.encode()).hexdigest()

    def _con(self):
        import sqlite_auth  # same database file and permissions as the password hash
        con = sqlite_auth._connect()
        con.executescript(self.SCHEMA)
        return con

    def __init__(self):
        self.memo: dict[str, int] = {}   # token_hash -> expires, so most requests skip the database

    def add(self, token: str, exp: float):
        self.memo[self.key(token)] = int(exp)
        now = int(time.time())
        with self._con() as con:
            con.execute("DELETE FROM sessions WHERE expires < ?", (now,))
            con.execute("INSERT INTO sessions (token_hash, created, expires) VALUES (?, ?, ?)", (self.key(token), now, int(exp)))

    def valid(self, token: str) -> bool:
        k = self.key(token)
        exp = self.memo.get(k)
        if exp is None:
            with self._con() as con:
                row = con.execute("SELECT expires FROM sessions WHERE token_hash = ?", (k,)).fetchone()
            if not row:
                return False
            exp = self.memo[k] = row[0]
        if exp > time.time():
            return True
        self.memo.pop(k, None)
        return False

    def drop(self, token: str):
        self.memo.pop(self.key(token), None)
        with self._con() as con:
            con.execute("DELETE FROM sessions WHERE token_hash = ?", (self.key(token),))


sessions = Sessions()

for ext, mime in ((".md", "text/markdown"), (".log", "text/plain"), (".yaml", "text/yaml"),
                  (".yml", "text/yaml"), (".webp", "image/webp"), (".mkv", "video/x-matroska")):
    mimetypes.add_type(mime, ext)


class Unavailable(Exception):
    """Storage backend not reachable."""


# ---------------------------------------------------------------- auth
def load_auth() -> dict:
    """Password hash: SQLite (auth_store = "sqlite"), PostgreSQL ("postgres") or config.json ("file")."""
    store = config.get("auth_store")
    if store == "sqlite":
        import sqlite_auth  # next to this file
        return sqlite_auth.load()
    if store == "postgres":
        import pg_auth
        return pg_auth.load()
    return config


def pattern_name() -> str:
    return (config.get("patterns") or {}).get("login", "galaxy-ops-login")


LOGIN_MODES = ("pattern", "password")


def login_info() -> dict:
    """What Configurações shows about the login (no secrets)."""
    return {"mode": "pattern" if config.get("auth_mode") == "pattern" else "password",
            "patterns": dict(config.get("patterns") or {"login": pattern_name()})}


def set_login_mode(mode: str) -> None:
    """Switch config.json auth_mode. Password mode needs a stored password hash, so you cannot lock yourself out."""
    if mode not in LOGIN_MODES:
        raise ValueError("unknown login mode")
    if mode == "password":
        auth = load_auth()   # raises if the store has no password
        if not (auth.get("hash") and auth.get("salt")):
            raise ValueError("no password set: run drive-passwd first")
    with lock:
        disk = json.loads(CONFIG_PATH.read_text())
        disk["auth_mode"] = mode
        disk.setdefault("patterns", {"login": "galaxy-ops-login", "gpg": "galaxy-ops-gpg"})
        tmp = CONFIG_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(disk, indent=2))
        tmp.chmod(0o600)
        tmp.replace(CONFIG_PATH)
        config["auth_mode"], config["patterns"] = mode, disk["patterns"]


PASSWORD_ITERATIONS = 300_000


def set_password(password: str) -> None:
    """Change the Drive password from Configurações. Stores only a PBKDF2 hash, in the same store as before."""
    if not isinstance(password, str) or not 8 <= len(password) <= 256:
        raise ValueError("password must have 8 to 256 characters")
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PASSWORD_ITERATIONS)
    store = config.get("auth_store")
    if store == "sqlite":
        import sqlite_auth
        sqlite_auth.save(salt.hex(), PASSWORD_ITERATIONS, digest.hex())
    elif store == "postgres":
        import pg_auth
        pg_auth.save(salt.hex(), PASSWORD_ITERATIONS, digest.hex())
    else:
        with lock:
            disk = json.loads(CONFIG_PATH.read_text())
            disk.update(salt=salt.hex(), iterations=PASSWORD_ITERATIONS, hash=digest.hex())
            tmp = CONFIG_PATH.with_suffix(".tmp")
            tmp.write_text(json.dumps(disk, indent=2))
            tmp.chmod(0o600)
            tmp.replace(CONFIG_PATH)
            config.update(salt=disk["salt"], iterations=disk["iterations"], hash=disk["hash"])


def check_login(data: dict, ip: str = "", ua: str = "") -> dict:
    """{"ok": bool} plus, for patterns, the Lambda's "locked" seconds when it has locked the pattern."""
    if config.get("auth_mode") == "pattern":
        import pattern_auth
        try:
            return pattern_auth.check(pattern_name(), data.get("pattern"), ip, ua)
        except Exception as e:  # Lambda unreachable: refuse, keep serving the rest
            sys.stderr.write(f"pattern auth error: {e}\n")
            return {"ok": False}
    return {"ok": check_password(str(data.get("password", "")))}


def check_password(password: str) -> bool:
    try:
        auth = load_auth()  # read on every login, so a new password works without a restart
    except Exception as e:  # database down: refuse logins, keep serving the rest
        sys.stderr.write(f"auth store error: {e}\n")
        return False
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode(), bytes.fromhex(auth["salt"]), auth["iterations"]
    )
    return hmac.compare_digest(digest.hex(), auth["hash"])


# ---------------------------------------------------------------- helpers
def safe_name(name: str) -> str:
    name = os.path.basename(name.replace("\\", "/")).strip()
    if name in ("", ".", "..") or "\x00" in name:
        raise ValueError("bad name")
    return name


def clean_name(name: str) -> str:
    """Name typed by the user for a new folder / a rename: strict, and the error says what is wrong."""
    name = unicodedata.normalize("NFC", name or "").strip()   # one spelling for accents (ú as one character)
    if not name or name in (".", ".."):
        raise ValueError("O nome não pode ficar vazio")
    if "/" in name or "\\" in name:
        raise ValueError("O nome não pode ter / nem \\")
    if any(ord(c) < 32 or ord(c) == 127 for c in name):
        raise ValueError("O nome tem caracteres inválidos")
    if name.startswith("."):
        raise ValueError("Nomes que começam com ponto ficam ocultos: use outro nome")
    if len(name.encode()) > 255:
        raise ValueError("Nome muito longo (máximo 255 bytes)")
    return name


def with_suffix_number(name: str, i: int) -> str:
    stem, dot, ext = name.rpartition(".")
    if not dot or not stem:
        return f"{name} ({i})"
    return f"{stem} ({i}).{ext}"


def sniff_media(mime: str, head: bytes) -> str:
    """Audio/video with the wrong extension (e.g. a WebM saved as .mp3) gets the type of its real container, so the
    browser can play it (we send nosniff, so it would not guess). Only audio/video types are ever returned."""
    audio = mime.startswith("audio/")
    if head[:4] == b"\x1aE\xdf\xa3":
        return "audio/webm" if audio else "video/webm"
    if head[4:8] == b"ftyp":
        return "audio/mp4" if audio else "video/mp4"
    if head[:4] == b"OggS":
        return "audio/ogg" if audio else "video/ogg"
    if head[:4] == b"fLaC":
        return "audio/flac"
    if head[:3] == b"ID3" or (len(head) > 1 and head[0] == 0xFF and head[1] & 0xE0 == 0xE0):
        return "audio/mpeg"
    if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        return "audio/wav"
    return mime


def content_headers(name: str, inline: bool, head: bytes = b"") -> dict:
    """Content-Type / Disposition for a download. Inline previews only for types that cannot run
    script on this origin: images (not SVG), audio, video, PDF; any text is sent as text/plain."""
    mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
    if head and mime.startswith(("audio/", "video/")):
        mime = sniff_media(mime, head)
    csp = "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'"
    if inline:
        if mime.startswith("text/") or mime in ("application/json", "application/xml", "application/x-sh",
                                                 "application/javascript", "image/svg+xml"):
            mime = "text/plain; charset=utf-8"
        elif mime == "application/pdf":
            csp = None  # Chrome's PDF viewer refuses sandboxed documents; PDF cannot reach the page
        elif not mime.startswith(("image/", "video/", "audio/")):
            inline = False
    if not inline:
        mime = "application/octet-stream"
    quoted = urllib.parse.quote(name)
    headers = {
        "Content-Type": mime,
        "Content-Disposition": f"{'inline' if inline else 'attachment'}; filename*=UTF-8''{quoted}",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-cache",
    }
    if csp:
        headers["Content-Security-Policy"] = csp
    return headers


def parse_range(header: str | None, size: int):
    """Single 'bytes=a-b' range -> (start, end) inclusive, or None for the whole file."""
    m = re.fullmatch(r"bytes=(\d*)-(\d*)", (header or "").strip())
    if not m or size == 0:
        return None
    a, b = m.groups()
    if a == "":
        start, end = max(0, size - int(b or 0)), size - 1
    else:
        start, end = int(a), min(int(b) if b else size - 1, size - 1)
    if start > end or start >= size:
        raise ValueError("range not satisfiable")
    return start, end


# ---------------------------------------------------------------- local folder
class LocalStore:
    def __init__(self, root: str, id: str = "local", label: str = "Downloads", view: str = "auto"):
        self.root = Path(os.path.expanduser(root)).resolve()
        self.id, self.label, self.view = id, label, view   # view: "auto" (list or grid) or "gallery"

    def resolve(self, rel: str) -> Path:
        p = (self.root / rel.lstrip("/")).resolve()
        if p != self.root and self.root not in p.parents:
            raise PermissionError("path outside root")
        return p

    def list(self, rel: str) -> dict:
        folder = self.resolve(rel)
        if not folder.is_dir():
            raise FileNotFoundError
        items = []
        for entry in os.scandir(folder):
            if entry.name.startswith(".") and entry.name.endswith(".part"):
                continue
            try:
                st = entry.stat()
            except OSError:
                continue
            items.append({"name": entry.name, "dir": entry.is_dir(),
                          "size": 0 if entry.is_dir() else st.st_size, "mtime": int(st.st_mtime)})
        usage = shutil.disk_usage(self.root)
        return {"items": items, "disk": {"total": usage.total, "free": usage.free}}

    def download(self, h: "Handler", rel: str, inline: bool):
        f = self.resolve(rel)
        if not f.is_file():
            raise FileNotFoundError
        size = f.stat().st_size
        rng = parse_range(h.headers.get("Range"), size)
        start, end = rng or (0, size - 1)
        length = max(0, end - start + 1)
        h.send_response(HTTPStatus.PARTIAL_CONTENT if rng else HTTPStatus.OK)
        with f.open("rb") as fh:
            head = fh.read(16)
        for k, v in content_headers(f.name, inline, head).items():
            h.send_header(k, v)
        h.send_header("Accept-Ranges", "bytes")
        h.send_header("Content-Length", str(length))
        if rng:
            h.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        h.end_headers()
        with f.open("rb") as fh:
            fh.seek(start)
            remaining = length
            while remaining > 0:
                chunk = fh.read(min(CHUNK, remaining))
                if not chunk:
                    break
                h.wfile.write(chunk)
                remaining -= len(chunk)

    def upload(self, h: "Handler", rel: str, name: str, length: int, replace: bool = False) -> str:
        folder = self.resolve(rel)
        if not folder.is_dir():
            raise FileNotFoundError
        if length > shutil.disk_usage(self.root).free - 200 * 1024 * 1024:
            raise OSError("not enough free space")
        name, i = safe_name(name), 0
        target = folder / name
        if replace:   # only an existing file can be replaced; the swap below is atomic (old file until the end)
            if not target.is_file():
                raise FileNotFoundError
        while not replace and target.exists():
            i += 1
            target = folder / with_suffix_number(name, i)
        tmp = target.with_name(f".{target.name}.part")
        try:
            with tmp.open("wb") as out:
                remaining = length
                while remaining > 0:
                    chunk = h.rfile.read(min(CHUNK, remaining))
                    if not chunk:
                        raise ValueError("upload interrupted")
                    out.write(chunk)
                    remaining -= len(chunk)
            os.replace(tmp, target)
        finally:
            tmp.unlink(missing_ok=True)
        return target.name

    def mkdir(self, rel: str, name: str):
        (self.resolve(rel) / clean_name(name)).mkdir()

    def rename(self, rel: str, name: str) -> str:
        src = self.resolve(rel)
        if src == self.root or not src.exists():
            raise FileNotFoundError
        dst = src.with_name(clean_name(name))
        # Android storage is case-insensitive: "books" "exists" when "Books" is there. If the destination is the
        # very same file or folder (only the capital letters change), the rename is allowed.
        if dst.exists() and not dst.samefile(src):
            raise FileExistsError
        src.rename(dst)
        return dst.name

    def move(self, rel: str, dest: str) -> str:
        """Move a file or folder INTO the folder `dest` (same store). Returns the new path relative to the root."""
        src, folder = self.resolve(rel), self.resolve(dest)
        if src == self.root or not src.exists():
            raise FileNotFoundError
        if not folder.is_dir():
            raise ValueError("A pasta de destino não existe")
        if src.is_dir() and (folder == src or src in folder.parents):
            raise ValueError("Não dá para mover uma pasta para dentro dela mesma")
        target = folder / src.name
        if folder == src.parent:
            return str(target.relative_to(self.root))   # already there: nothing to do
        if target.exists():
            raise FileExistsError
        try:
            src.rename(target)
        except OSError:                 # different file system: copy then remove
            shutil.move(str(src), str(target))
        return str(target.relative_to(self.root))

    def delete(self, rel: str):
        p = self.resolve(rel)
        if p == self.root:
            raise PermissionError
        if p.is_dir():
            try:
                p.rmdir()
            except OSError:
                raise ValueError("folder is not empty (delete its files first)")
        else:
            p.unlink()


# ---------------------------------------------------------------- SeaweedFS filer
class SeaweedStore:
    id, label, view = "seaweed", "SeaweedFS", "auto"
    HIDDEN = {"etc", "topics"}      # filer internals at "/": hidden and blocked
    PROTECTED = {"/buckets"}        # cannot be deleted or renamed

    def __init__(self, url: str):
        u = urllib.parse.urlparse(url)
        self.host, self.port = u.hostname or "127.0.0.1", u.port or 8888

    def norm(self, rel: str) -> str:
        p = posixpath.normpath("/" + rel.lstrip("/"))
        if p.startswith("//"):
            p = p[1:]
        top = p.strip("/").split("/", 1)[0]
        if top in self.HIDDEN:
            raise PermissionError("internal SeaweedFS folder")
        return p

    def request(self, method: str, path: str, query: dict | None = None, headers: dict | None = None,
                body: bytes | None = None, timeout: int = 60):
        url = urllib.parse.quote(path) + ("?" + urllib.parse.urlencode(query) if query else "")
        conn = http.client.HTTPConnection(self.host, self.port, timeout=timeout)
        try:
            conn.request(method, url, body=body, headers=headers or {})
            return conn, conn.getresponse()
        except OSError as e:
            conn.close()
            raise Unavailable(f"SeaweedFS filer not reachable ({e})")

    def call(self, method: str, path: str, query: dict | None = None, ok=(200, 201, 204)) -> bytes:
        conn, resp = self.request(method, path, query)
        try:
            data = resp.read()
        finally:
            conn.close()
        if resp.status == 404:
            raise FileNotFoundError
        if resp.status not in ok:
            raise Unavailable(f"SeaweedFS {method} {path}: HTTP {resp.status}")
        return data

    def exists(self, path: str) -> bool:
        conn, resp = self.request("HEAD", path)
        resp.read()
        conn.close()
        return resp.status != 404

    @staticmethod
    def mtime(s: str) -> int:
        m = re.match(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)", s or "")
        return int(datetime.fromisoformat(m.group(1) + "+00:00").timestamp()) if m else 0

    def list(self, rel: str) -> dict:
        path = self.norm(rel)
        items, last = [], ""
        while True:
            conn, resp = self.request("GET", path.rstrip("/") + "/", {"limit": 1000, "lastFileName": last},
                                      {"Accept": "application/json"})
            raw = resp.read()
            conn.close()
            if resp.status == 404:
                raise FileNotFoundError
            if resp.status != 200 or not raw.lstrip().startswith(b"{"):
                raise FileNotFoundError  # a file, not a folder
            data = json.loads(raw)
            for e in data.get("Entries") or []:
                name = posixpath.basename(e["FullPath"])
                if path == "/" and name in self.HIDDEN:
                    continue
                is_dir = bool(int(e.get("Mode", 0)) & 0x80000000)
                items.append({"name": name, "dir": is_dir, "size": 0 if is_dir else int(e.get("FileSize", 0)),
                              "mtime": self.mtime(e.get("Mtime", ""))})
            if not data.get("ShouldDisplayLoadMore"):
                break
            last = data.get("LastFileName", "")
        return {"items": items, "disk": None}

    def download(self, h: "Handler", rel: str, inline: bool):
        path = self.norm(rel)
        fwd = {"Range": h.headers["Range"]} if h.headers.get("Range") else {}
        conn, resp = self.request("GET", path, headers=fwd, timeout=3600)
        try:
            if resp.status == 404:
                raise FileNotFoundError
            if resp.status not in (200, 206) or "text/html" in (resp.getheader("Content-Type") or ""):
                raise FileNotFoundError  # folders answer with an HTML listing
            h.send_response(resp.status)
            for k, v in content_headers(posixpath.basename(path), inline).items():
                h.send_header(k, v)
            h.send_header("Accept-Ranges", "bytes")
            for k in ("Content-Length", "Content-Range"):
                if resp.getheader(k):
                    h.send_header(k, resp.getheader(k))
            h.end_headers()
            while chunk := resp.read(CHUNK):
                h.wfile.write(chunk)
        finally:
            conn.close()

    def upload(self, h: "Handler", rel: str, name: str, length: int, replace: bool = False) -> str:
        folder = self.norm(rel)
        name, i = safe_name(name), 0
        target = posixpath.join(folder, name)
        while not replace and self.exists(target):   # the filer overwrites on PUT, so replace = same name
            i += 1
            target = posixpath.join(folder, with_suffix_number(name, i))
        conn = http.client.HTTPConnection(self.host, self.port, timeout=3600)
        try:
            conn.putrequest("PUT", urllib.parse.quote(target))
            conn.putheader("Content-Length", str(length))
            conn.putheader("Content-Type", mimetypes.guess_type(name)[0] or "application/octet-stream")
            conn.endheaders()
            remaining = length
            while remaining > 0:   # stream: nothing is buffered in memory
                chunk = h.rfile.read(min(CHUNK, remaining))
                if not chunk:
                    raise ValueError("upload interrupted")
                conn.send(chunk)
                remaining -= len(chunk)
            resp = conn.getresponse()
            resp.read()
            if resp.status not in (200, 201):
                raise Unavailable(f"SeaweedFS upload: HTTP {resp.status}")
        except OSError as e:
            raise Unavailable(f"SeaweedFS filer not reachable ({e})")
        finally:
            conn.close()
        return posixpath.basename(target)

    def mkdir(self, rel: str, name: str):
        target = posixpath.join(self.norm(rel), clean_name(name))
        if self.exists(target):
            raise FileExistsError
        self.call("POST", target.rstrip("/") + "/")

    def rename(self, rel: str, name: str) -> str:
        src = self.norm(rel)
        if src == "/" or src in self.PROTECTED:
            raise PermissionError
        dst = posixpath.join(posixpath.dirname(src), clean_name(name))
        if self.exists(dst):
            raise FileExistsError
        self.call("POST", dst, {"mv.from": src})
        return posixpath.basename(dst)

    def delete(self, rel: str):
        path = self.norm(rel)
        if path == "/" or path in self.PROTECTED:
            raise PermissionError
        self.call("DELETE", path, {"recursive": "true"})


# SeaweedFS is optional: only offered when config.json has "seaweed_filer" (e.g. "http://127.0.0.1:8888")
# Extra folders as tabs: "stores": [{"id": "prn", "label": "Prn", "root": "~/prn", "view": "gallery"}]
_extra = [LocalStore(s["root"], s["id"], s.get("label", s["id"]), s.get("view", "auto"))
          for s in config.get("stores", []) if s.get("id") not in ("local", "seaweed")]
STORES = {s.id: s for s in [LocalStore(config["root"])] + _extra
          + ([SeaweedStore(config["seaweed_filer"])] if config.get("seaweed_filer") else [])}


# ---------------------------------------------------------------- HTTP
BACKGROUNDS_DIR = Path(__file__).resolve().parent / "static" / "backgrounds"


def backgrounds() -> list:
    """Animations for the home screen: static/backgrounds/<id>.js with `export const label = "..."`.
    v = short hash of the file, so the browser can cache each version (nginx: long cache when ?v= is set)."""
    out = []
    for f in sorted(BACKGROUNDS_DIR.glob("*.js")):
        if not re.fullmatch(r"[a-z0-9-]{1,40}", f.stem):
            continue
        data = f.read_bytes()
        m = re.search(rb'export\s+const\s+label\s*=\s*"([^"\n]{1,40})"', data)
        out.append({"id": f.stem, "label": m.group(1).decode("utf-8", "replace") if m else f.stem,
                    "v": hashlib.sha1(data).hexdigest()[:10]})
    return out


class Handler(BaseHTTPRequestHandler):
    server_version = "drive"
    sys_version = ""

    def client_ip(self) -> str:
        return self.headers.get("X-Real-IP") or self.client_address[0]

    def query(self) -> dict[str, str]:
        q = urllib.parse.urlparse(self.path).query
        return {k: v[0] for k, v in urllib.parse.parse_qs(q, keep_blank_values=True).items()}

    def route(self) -> str:
        return urllib.parse.urlparse(self.path).path

    def store(self):
        s = STORES.get(self.query().get("store", "local"))
        if not s:
            raise ValueError("unknown store")
        return s

    def send_json(self, status: int, data, headers: dict | None = None):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def error(self, status: int, msg: str):
        self.send_json(status, {"error": msg})

    def drain(self):
        """Read an unused request body before answering, so the client sees the reply."""
        n = int(self.headers.get("Content-Length") or 0)
        while n > 0:
            chunk = self.rfile.read(min(CHUNK, n))
            if not chunk:
                break
            n -= len(chunk)

    def authed(self) -> bool:
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        token = cookie[COOKIE].value if COOKIE in cookie else ""
        with lock:
            if token and sessions.valid(token):
                return True
        return False

    def _session_token(self) -> str:
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        return cookie[COOKIE].value if COOKIE in cookie else self.client_ip()

    def dispatch(self, method: str):
        route = self.route()
        try:
            if route == "/api/login" and method == "POST":
                return self.login()
            if route == "/api/theme" and method == "GET":   # public: only the theme id, so the login page matches
                import settings
                return self.send_json(HTTPStatus.OK, {"theme": settings.get_all()["theme"]})
            if route == "/api/login/mode" and method == "GET":   # public: which login form to show
                mode = "pattern" if config.get("auth_mode") == "pattern" else "password"
                grid = 3
                if mode == "pattern":
                    import pattern_auth
                    grid = pattern_auth.grid(pattern_name())
                return self.send_json(HTTPStatus.OK, {"mode": mode, "grid": grid})
            if route.startswith("/api/s/") and method == "GET":   # public share links: no login
                return self.shared(route[len("/api/s/"):])
            if not self.authed():
                self.drain()
                return self.error(HTTPStatus.UNAUTHORIZED, "login required")
            if route.startswith("/api/epub/") and method == "GET":   # online EPUB reader
                return self.epub(route[len("/api/epub/"):])
            handler = {
                ("GET", "/api/access"): self.access_get,
                ("POST", "/api/access"): self.access_set,
                ("POST", "/api/logout"): self.logout,
                ("GET", "/api/stores"): self.stores,
                ("GET", "/api/settings"): self.settings_get,
                ("POST", "/api/settings"): self.settings_set,
                ("POST", "/api/password"): self.password_set,
                ("POST", "/api/locker"): self.locker_op,
                ("GET", "/api/locker"): self.locker_status,
                ("GET", "/api/alerts"): self.alerts_list,
                ("POST", "/api/youtube"): self.youtube_start,
                ("GET", "/api/youtube"): self.youtube_status,
                ("GET", "/api/links"): self.links_list,
                ("POST", "/api/private"): self.to_private,
                ("POST", "/api/links"): self.links_add,
                ("DELETE", "/api/links"): self.links_delete,
                ("POST", "/api/compress"): self.compress_start,
                ("GET", "/api/compress"): self.compress_status,
                ("GET", "/api/avatar"): self.avatar_get,
                ("GET", "/api/wallpaper"): self.wallpaper_get,
                ("GET", "/api/backgrounds"): self.backgrounds_list,
                ("PUT", "/api/avatar"): self.avatar_put,
                ("DELETE", "/api/avatar"): self.avatar_delete,
                ("GET", "/api/system"): self.system,
                ("GET", "/api/thumb"): self.thumb,
                ("GET", "/api/cover"): self.cover,
                ("GET", "/api/db/tables"): self.db_tables,
                ("GET", "/api/db/rows"): self.db_rows,
                ("POST", "/api/db/query"): self.db_query,
                ("POST", "/api/share"): self.share,
                ("GET", "/api/address"): self.address,
                ("POST", "/api/ai"): self.ai_chat,
                ("GET", "/api/ai/models"): self.ai_models,
                ("GET", "/api/media"): self.media,
                ("GET", "/api/files"): self.list_files,
                ("GET", "/api/download"): self.download,
                ("PUT", "/api/upload"): self.upload,
                ("POST", "/api/mkdir"): self.mkdir,
                ("POST", "/api/rename"): self.rename,
                ("POST", "/api/move"): self.move_item,
                ("GET", "/api/folders"): self.folders_list,
                ("POST", "/api/folders/style"): self.folders_style,
                ("POST", "/api/folders/order"): self.folders_order,
                ("GET", "/api/net/hosts"): self.net_hosts,
                ("POST", "/api/net/scan"): self.net_scan,
                ("GET", "/api/net/scan"): self.net_status,
                ("POST", "/api/net/label"): self.net_label,
                ("DELETE", "/api/files"): self.delete,
            }.get((method, route))
            if not handler:
                self.drain()
                return self.error(HTTPStatus.NOT_FOUND, "not found")
            return handler()
        except PermissionError:
            self.error(HTTPStatus.FORBIDDEN, "forbidden")
        except FileNotFoundError:
            self.error(HTTPStatus.NOT_FOUND, "not found")
        except FileExistsError:
            self.error(HTTPStatus.CONFLICT, "a file or folder with that name already exists")
        except Unavailable as e:
            sys.stderr.write(f"{e}\n")
            self.error(HTTPStatus.SERVICE_UNAVAILABLE, "storage unavailable, try again later")
        except (ValueError, KeyError) as e:
            self.error(HTTPStatus.BAD_REQUEST, str(e) or "bad request")
        except (BrokenPipeError, ConnectionResetError):
            pass  # client went away (closed a preview, cancelled a download)
        except OSError as e:
            self.error(HTTPStatus.INSUFFICIENT_STORAGE if "space" in str(e) else HTTPStatus.INTERNAL_SERVER_ERROR,
                       str(e))

    do_GET = lambda self: self.dispatch("GET")  # noqa: E731
    do_POST = lambda self: self.dispatch("POST")  # noqa: E731
    do_PUT = lambda self: self.dispatch("PUT")  # noqa: E731
    do_DELETE = lambda self: self.dispatch("DELETE")  # noqa: E731

    # ---------- endpoints ----------
    def login(self):
        import backoff  # exponential lockout per IP, stored in SQLite
        ip = self.client_ip()
        length = int(self.headers.get("Content-Length", 0))
        if length > 4096:
            return self.error(HTTPStatus.BAD_REQUEST, "body too large")
        raw = self.rfile.read(length) if length else b""
        wait = backoff.retry_after(ip)
        if wait:
            return self.send_json(HTTPStatus.TOO_MANY_REQUESTS, {"error": "locked", "retry_after": wait},
                                  {"Retry-After": str(wait)})
        data = json.loads(raw or b"{}")
        if not isinstance(data, dict):
            data = {}
        result = check_login(data, ip, self.headers.get("User-Agent", ""))
        if not result.get("ok"):
            lock_s = max(backoff.failure(ip), int(result.get("locked") or 0))
            # Telegram alert (never the password). In pattern mode the Lambda already sent it.
            if config.get("notify", True) and config.get("auth_mode") != "pattern":
                import notify
                ua = self.headers.get("User-Agent", "")
                notify.failed_login(ip, ua)
                if lock_s:
                    notify.locked_out(ip, ua, lock_s)
            time.sleep(1)
            if lock_s:
                return self.send_json(HTTPStatus.TOO_MANY_REQUESTS, {"error": "locked", "retry_after": lock_s},
                                      {"Retry-After": str(lock_s)})
            return self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "wrong password", "remaining": backoff.remaining_free(ip)})
        backoff.success(ip)
        token = secrets.token_urlsafe(32)
        with lock:
            sessions.add(token, time.time() + SESSION_TTL)
        cookie = f"{COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={SESSION_TTL}"
        self.send_json(HTTPStatus.OK, {"ok": True}, {"Set-Cookie": cookie})

    def logout(self):
        cookie = SimpleCookie(self.headers.get("Cookie", ""))
        if COOKIE in cookie:
            with lock:
                sessions.drop(cookie[COOKIE].value)
        self.send_json(HTTPStatus.OK, {"ok": True},
                       {"Set-Cookie": f"{COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0"})

    def access_get(self):
        import access
        self.send_json(HTTPStatus.OK, {**access.get(), "you": self.client_ip()})   # "you": mark this device in the list

    def access_set(self):
        """POST /api/access {"on": true, "devices": [{"id": "fedora", "ip": "...", "browser": true, "ssh": true}]}"""
        import access
        length = int(self.headers.get("Content-Length", 0))
        if length > 10_000:
            return self.error(HTTPStatus.BAD_REQUEST, "body too large")
        data = json.loads(self.rfile.read(length) or b"{}")
        try:
            state = access.save(bool(data.get("on")), list(data.get("devices", []))[:access.MAX_DEVICES],
                                self.client_ip(), force=bool(data.get("force")))
        except access.SelfLockout as e:
            return self.send_json(HTTPStatus.CONFLICT, {"error": str(e), "lockout": True})
        self.send_json(HTTPStatus.OK, state)

    def settings_get(self):
        import settings
        self.send_json(HTTPStatus.OK, {**settings.get_all(), "themes": settings.THEMES, "login": login_info()})

    def settings_set(self):
        """POST /api/settings?theme=midnight (only known keys and values, see settings.py)."""
        import settings
        for key, value in self.query().items():
            if key == "login_mode":   # config.json, not drive.db: pattern (Lambda) or password
                set_login_mode(value)
            elif key == "wallpaper":
                settings.set_wallpaper(self.wallpaper_rel(value) if value else "")
                if value:
                    settings.set_home_anim("off")
            elif key == "home_anim":
                if value != "off" and value not in {b["id"] for b in backgrounds()}:
                    raise ValueError("unknown animation")
                settings.set_home_anim(value)
                if value != "off":
                    settings.set_wallpaper("")
            elif key != "store":
                settings.set_value(key, value)
        self.send_json(HTTPStatus.OK, {**settings.get_all(), "login": login_info()})

    def locker_op(self):
        """POST /api/locker?store=local&path=<item>&op=lock|unlock {"pattern": [...]}: Cofre (locker.py).
        The gpg passphrase comes from the Lambda only for the right galaxy-ops-gpg drawing."""
        import locker
        q = self.query()
        op = q.get("op")
        if op not in ("lock", "unlock"):
            raise ValueError("op must be lock or unlock")
        store = self.store()
        if not isinstance(store, LocalStore):
            raise ValueError("the locker works on the phone storage only")
        target = store.resolve(q.get("path", ""))
        if target == store.root.resolve() or not target.exists():
            raise FileNotFoundError
        length = int(self.headers.get("Content-Length", 0))
        if not 0 < length <= 4096:
            raise ValueError("bad body size")
        data = json.loads(self.rfile.read(length))
        if op == "unlock" and not locker.is_locked(target):
            raise ValueError("not a locked .gpg file")
        r = locker.get_key((data or {}).get("pattern") if isinstance(data, dict) else None, target.name, op,
                           self.client_ip(), self.headers.get("User-Agent", ""))
        if not r.get("ok"):
            if r.get("locked"):
                return self.send_json(HTTPStatus.TOO_MANY_REQUESTS, {"error": "locked", "retry_after": r["locked"]},
                                      {"Retry-After": str(r["locked"])})
            return self.send_json(HTTPStatus.UNAUTHORIZED, {"error": "wrong pattern", "remaining": r.get("remaining")})
        try:   # background job, one at a time: big folders take minutes
            started = locker.start(op, target, r["key"])
        except locker.LockerError as e:
            return self.send_json(HTTPStatus.CONFLICT, {"error": str(e)})
        self.send_json(HTTPStatus.ACCEPTED, started)

    def youtube_start(self):
        """POST /api/youtube?op=mp4|mp3|text&id=<11-char id>&q=720|192...: download into Vídeos / Música, or a transcript (ytdl.py).
        &url=<link> instead of id: a video from another site (public hosts only, mp4 / mp3)."""
        import ytdl
        q = self.query()
        self.drain()
        try:
            started = ytdl.start(q.get("op", ""), q.get("id", ""), STORES["local"].root, q.get("q", ""), q.get("url", ""))
        except RuntimeError as e:
            return self.send_json(HTTPStatus.CONFLICT, {"error": str(e)})
        self.send_json(HTTPStatus.ACCEPTED, started)

    def youtube_status(self):
        """GET /api/youtube: the current job; GET /api/youtube?list=1: the videos registered in SQLite (yt_videos)."""
        import ytdl
        if self.query().get("list"):
            return self.send_json(HTTPStatus.OK, {"videos": ytdl.registered()})
        self.send_json(HTTPStatus.OK, ytdl.status())

    def to_private(self):
        """POST /api/private?path=Vídeos/pornhub.com/x.mp4 -> Private/pornhub.com/x.mp4. The private folder is the top
        folder with the lock icon (left out of Vídeos / Música), else "Private", created if missing."""
        import folders
        q = self.query()
        self.drain()
        store = self.store()
        if not isinstance(store, LocalStore):
            raise ValueError("Só funciona no armazenamento do celular")
        rel = q.get("path", "").strip("/")
        src = store.resolve(rel)
        if not src.is_file():
            raise FileNotFoundError
        locked = folders.with_icon(store.id, store.root, "lock")
        private = next((p for p in locked if p.lower() in ("private", "privado")), locked[0] if locked else "Private")
        parts = rel.split("/")
        if parts[0] == private:
            raise ValueError("Já está na pasta privada")
        sub = parts[1:-1]   # keep the folder inside its section: Vídeos/<domain>/x -> Private/<domain>/x
        dest = store.resolve("/".join([private, *sub]))
        dest.mkdir(parents=True, exist_ok=True)
        new = store.move(rel, str(dest.relative_to(store.root)))
        self.send_json(HTTPStatus.OK, {"path": new, "from": "/".join(parts[:-1])})

    def links_list(self):
        """GET /api/links: video links from other sites saved to watch later (drive.db, saved_links)."""
        import ytdl
        self.send_json(HTTPStatus.OK, {"links": ytdl.saved_links()})

    def links_add(self):
        """POST /api/links?url=<link>: keep the link only (no download). Same checks as the download (public http/https)."""
        import ytdl
        q = self.query()
        self.drain()
        self.send_json(HTTPStatus.CREATED, ytdl.save_link(q.get("url", "")))

    def links_delete(self):
        """DELETE /api/links?id=<n>"""
        import ytdl
        q = self.query()
        self.drain()
        if not ytdl.delete_link(int(q.get("id", ""))):
            raise FileNotFoundError
        self.send_json(HTTPStatus.OK, {"ok": True})

    def compress_start(self):
        """POST /api/compress?store=local&path=<video>: H.264 720p copy "<name> (comprimido).mp4" next to it (vcompress.py)."""
        import vcompress
        q = self.query()
        self.drain()
        store = STORES["local"]
        try:
            started = vcompress.start(store.resolve(q.get("path", "")), store.root)
        except PermissionError:
            return self.send_json(HTTPStatus.FORBIDDEN, {"error": "path outside root"})
        except ValueError as e:
            return self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(e)})
        except RuntimeError as e:
            return self.send_json(HTTPStatus.CONFLICT, {"error": str(e)})
        self.send_json(HTTPStatus.ACCEPTED, started)

    def compress_status(self):
        """GET /api/compress: the current compression job."""
        import vcompress
        self.send_json(HTTPStatus.OK, vcompress.status())

    def alerts_list(self):
        """GET /api/alerts?limit=50: the Telegram alerts the Lambda sent (read-only, newest first)."""
        import pattern_auth
        try:
            limit = max(1, min(int(self.query().get("limit", 50)), 200))
        except ValueError:
            limit = 50
        try:
            r = pattern_auth.invoke({"action": "alerts", "limit": limit})
        except Exception as e:
            sys.stderr.write(f"alerts: {e}\n")
            return self.error(HTTPStatus.SERVICE_UNAVAILABLE, "alerts unavailable, try again later")
        self.send_json(HTTPStatus.OK, {"alerts": r.get("alerts", [])})

    def locker_status(self):
        """GET /api/locker: the current / last Cofre job (state idle|running|done|error)."""
        import locker
        self.send_json(HTTPStatus.OK, locker.status())

    def password_set(self):
        """POST /api/password {"password": "..."}: new Drive password (used when Login = Senha)."""
        length = int(self.headers.get("Content-Length", 0))
        if not 0 < length <= 4096:
            raise ValueError("bad body size")
        data = json.loads(self.rfile.read(length))
        set_password(data.get("password") if isinstance(data, dict) else None)
        if config.get("notify", True):   # alert, never the password
            import notify
            notify._push(f"🔑 Galaxy.ops: senha do Drive alterada\nIP: {self.client_ip()} · "
                         f"{time.strftime('%d/%m %H:%M:%S')}")
        self.send_json(HTTPStatus.OK, {"ok": True})

    def backgrounds_list(self):
        self.send_json(HTTPStatus.OK, {"backgrounds": backgrounds()})

    WALLPAPER_EXT = {".jpg", ".jpeg", ".png", ".webp"}

    @staticmethod
    def wallpaper_rel(value: str) -> str:
        """A photo inside the local store, as a clean relative path (anything else is refused)."""
        store = STORES["local"]
        f = store.resolve(value)
        if not f.is_file() or f.suffix.lower() not in Handler.WALLPAPER_EXT:
            raise ValueError("not a photo")
        return str(f.relative_to(store.root))

    def wallpaper_get(self):
        import settings
        rel = settings.wallpaper_path()
        if not rel:
            raise FileNotFoundError
        f = STORES["local"].resolve(rel)
        if not f.is_file():
            raise FileNotFoundError
        data = settings.wallpaper_jpeg(f, Path.home() / ".cache/drive-wallpaper")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "private, max-age=31536000")   # the page adds ?v=<updated>
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def avatar_get(self):
        import settings
        row = settings.avatar()
        if not row:
            raise FileNotFoundError
        data, updated = row
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "private, max-age=31536000")   # the page adds ?v=<updated>
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def avatar_put(self):
        """PUT /api/avatar, raw image as the body (max 15 MB). Re-encoded to a 256 px JPEG, stored in SQLite."""
        import settings
        length = int(self.headers.get("Content-Length", 0))
        if not 0 < length <= settings.MAX_UPLOAD:
            self.drain()
            return self.error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "image too large (max 15 MB)")
        updated = settings.set_avatar(self.rfile.read(length))
        self.send_json(HTTPStatus.OK, {"avatar": updated})

    def avatar_delete(self):
        import settings
        settings.delete_avatar()
        self.send_json(HTTPStatus.OK, {"avatar": None})

    def stores(self):
        self.send_json(HTTPStatus.OK, [{"id": s.id, "label": s.label, "view": s.view} for s in STORES.values()])

    def address(self):
        import shares
        host = config.get("public_host") or shares.lan_ip()
        port = config.get("public_port", 8090)
        url = f"http://{host}:{port}/"
        self.send_json(HTTPStatus.OK, {"url": url, "host": f"{host}:{port}", "qr": shares.qr_svg(url)})

    # AI chat (bedrock.py): per-session cooldown and small caps, since every call spends on a paid key.
    AI_COOLDOWN = 2.0        # seconds between messages, per session
    AI_MAX_CHARS = 4000      # one message
    AI_MAX_TURNS = 20        # messages kept from the client-sent history
    _ai_last: dict = {}

    def ai_models(self):
        import bedrock
        bedrock.set_extra_models(config.get("ai_models", {}))
        bedrock.set_ollama_url(config.get("ollama_url", ""))
        self.send_json(HTTPStatus.OK, {"default": bedrock.MODEL_ID,
                                       "models": [{"id": k, "label": v} for k, v in bedrock.MODELS.items()]})

    def ai_chat(self):
        import bedrock
        bedrock.set_extra_models(config.get("ai_models", {}))
        bedrock.set_ollama_url(config.get("ollama_url", ""))
        bedrock.set_kb_url(config.get("kb_url", ""))
        token = self._session_token()
        now = time.monotonic()
        last = self._ai_last.get(token, 0.0)
        if now - last < self.AI_COOLDOWN:
            return self.error(HTTPStatus.TOO_MANY_REQUESTS, "devagar: espere um instante entre mensagens")
        length = int(self.headers.get("Content-Length", 0))
        if length > 200_000:
            self.drain()
            return self.error(HTTPStatus.BAD_REQUEST, "mensagem grande demais")
        try:
            data = json.loads(self.rfile.read(length) or b"{}")
            messages = data.get("messages")
            if not isinstance(messages, list) or not messages:
                raise ValueError("'messages' vazio")
            clean = []
            for m in messages[-self.AI_MAX_TURNS:]:
                role, content = m.get("role"), str(m.get("content", ""))[:self.AI_MAX_CHARS]
                if role not in ("user", "assistant") or not content.strip():
                    raise ValueError("mensagem inválida")
                clean.append({"role": role, "content": content})
            if clean[-1]["role"] != "user":
                raise ValueError("a última mensagem deve ser do usuário")
            model = data.get("model") or None
            if model is not None and model not in bedrock.MODELS:
                raise ValueError("modelo desconhecido")
        except (json.JSONDecodeError, AttributeError, TypeError) as e:
            raise ValueError(str(e) or "corpo inválido")
        self._ai_last[token] = now
        if model == "kb:livros" and data.get("stream"):
            return self.ai_kb_stream(clean)
        system = ("Você é o agente do Galaxy.ops, um servidor doméstico num Samsung Galaxy A9 2016 rodando Termux. "
                  "Responda em português do Brasil, de forma direta e curta.")
        try:
            reply = bedrock.chat(clean, system=system, model=model)
        except Exception as e:
            sys.stderr.write(f"ai_chat: {e}\n")
            if any(w in str(e).lower() for w in ("accessdenied", "not authorized", "access denied")):
                return self.error(HTTPStatus.FORBIDDEN, "esse modelo não está liberado para a chave da AI (a política da conta AWS do agente precisa permitir)")
            if "Ollama" in str(e):
                return self.error(HTTPStatus.BAD_GATEWAY, "o Llama do PC não respondeu (PC ligado e túnel ativo?)")
            if "Livros" in str(e):
                return self.error(HTTPStatus.BAD_GATEWAY, "o bibliotecário do PC não respondeu (PC ligado, pg1, kb-api e kb-tunnel ativos?)")
            return self.error(HTTPStatus.BAD_GATEWAY, "o Bedrock não respondeu; tente de novo em instantes")
        self.send_json(HTTPStatus.OK, {"reply": reply})

    def ai_kb_stream(self, messages: list):
        """Librarian answer as server-sent events, relayed line by line from the PC (kb_api.py /ask/stream), so the
        text shows up while llama writes it. Events: data: {"t": text} ... data: {"sources": [...]} | {"error": "..."}."""
        import itertools

        import bedrock
        try:
            upstream = bedrock.kb_stream(messages)
            first = next(upstream)
        except Exception as e:
            sys.stderr.write(f"ai_kb_stream: {e}\n")
            return self.error(HTTPStatus.BAD_GATEWAY, "o bibliotecário do PC não respondeu (PC ligado, pg1, kb-api e kb-tunnel ativos?)")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        try:
            for line in itertools.chain([first], upstream):
                self.wfile.write(line)
                self.wfile.flush()
        except Exception as e:  # PC went away mid-answer: tell the page instead of cutting silently
            sys.stderr.write(f"ai_kb_stream: {e}\n")
            if not isinstance(e, (BrokenPipeError, ConnectionResetError)):
                self.wfile.write(b'data: {"error": "a conex\\u00e3o com o PC caiu no meio da resposta"}\n\n')

    def share(self):
        import shares
        q = self.query()
        store = self.store()
        if not isinstance(store, LocalStore):
            raise FileNotFoundError
        f = store.resolve(q["path"])
        if not f.is_file():
            raise FileNotFoundError
        s = shares.create(store.id, q["path"], q.get("hours", 24))
        port = config.get("public_port", 8090)
        url = f"http://{config.get('public_host') or shares.lan_ip()}:{port}/api/s/{s['token']}"
        self.send_json(HTTPStatus.OK, {"url": url, "expires": s["expires"], "name": f.name, "qr": shares.qr_svg(url)})

    def shared(self, token: str):
        import shares
        s = shares.lookup(token.split("?")[0])
        store = STORES.get(s["store"]) if s else None
        if not s or not isinstance(store, LocalStore):
            return self.error(HTTPStatus.NOT_FOUND, "link expired or invalid")
        store.download(self, s["path"], self.query().get("inline") == "1")

    # The Drive's own database (?store=app): readable in the browser, secrets hidden (they read as NULL)
    APP_DB_HIDDEN = frozenset({("auth", "salt"), ("auth", "hash"), ("sessions", "token_hash"), ("shares", "token")})

    def db_hidden(self) -> frozenset:
        return self.APP_DB_HIDDEN if self.query().get("store") == "app" else frozenset()

    def db_file(self):
        if self.query().get("store") == "app":
            import sqlite_auth
            return sqlite_auth.DB
        store = self.store()
        if not isinstance(store, LocalStore):
            raise FileNotFoundError
        f = store.resolve(self.query()["path"])
        if not f.is_file():
            raise FileNotFoundError
        return f

    def db_tables(self):
        import dbview
        self.send_json(HTTPStatus.OK, dbview.tables(self.db_file(), self.db_hidden()))

    def db_rows(self):
        import dbview
        q = self.query()
        self.send_json(HTTPStatus.OK, dbview.rows(self.db_file(), q["table"], q.get("offset", 0), q.get("limit", 100),
                                                  q.get("order", ""), q.get("desc") == "1", self.db_hidden()))

    def db_query(self):
        import dbview
        length = int(self.headers.get("Content-Length", 0))
        if length > 100_000:
            return self.error(HTTPStatus.BAD_REQUEST, "query too large")
        sql = json.loads(self.rfile.read(length) or b"{}").get("sql", "")
        self.send_json(HTTPStatus.OK, dbview.query(self.db_file(), sql, self.db_hidden()))

    def cover(self):
        """2:3 book cover (PDF first page / EPUB cover image) for the Library page."""
        import books
        store = self.store()
        if not isinstance(store, LocalStore):
            raise FileNotFoundError
        f = store.resolve(self.query()["path"])
        if not f.is_file():
            raise FileNotFoundError
        c = books.cover(f)
        if c is None:
            raise FileNotFoundError   # the page draws a typographic cover instead
        etag = f'"{c.stem}"'
        if self.headers.get("If-None-Match") == etag:
            self.send_response(HTTPStatus.NOT_MODIFIED)
            self.send_header("ETag", etag)
            self.end_headers()
            return
        data = c.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "private, max-age=604800")
        self.send_header("ETag", etag)
        self.end_headers()
        self.wfile.write(data)

    def epub(self, rest: str):
        """Online EPUB reader. /api/epub/<urlsafe-base64 of the file path>/!toc is the reading order (JSON);
        /api/epub/<same>/<entry in the zip> is one chapter, image, style or font. The book id sits in the URL
        path (not the query) so the relative links inside a chapter keep working. Chapters are shown in a
        same-origin iframe whose CSP forbids scripts, so a hostile book cannot run code."""
        import base64
        import zipfile
        from xml.etree import ElementTree as ET

        import books
        enc, _, entry = rest.partition("/")
        try:
            rel = base64.urlsafe_b64decode(enc + "=" * (-len(enc) % 4)).decode()
        except ValueError:
            raise ValueError("bad book id") from None
        store = STORES["local"]
        f = store.resolve(rel)
        if f.suffix.lower() != ".epub" or not f.is_file():
            raise FileNotFoundError
        try:
            if entry == "!toc":
                return self.send_json(HTTPStatus.OK, books.epub_toc(f))
            data, ctype = books.epub_entry(f, urllib.parse.unquote(entry))
        except (zipfile.BadZipFile, ET.ParseError, AttributeError):
            raise FileNotFoundError from None
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "private, no-cache")
        self.send_header("Content-Security-Policy", "sandbox allow-same-origin; default-src 'none'; img-src 'self' data:; "
                         "style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'self'")
        self.end_headers()
        self.wfile.write(data)

    def thumb(self):
        import thumbs  # next to this file
        store = self.store()
        if not isinstance(store, LocalStore):
            raise FileNotFoundError
        f = store.resolve(self.query()["path"])
        if not f.is_file() or not thumbs.supported(f):
            raise FileNotFoundError
        try:
            t = thumbs.thumbnail(f)
        except Exception as e:  # corrupt or half-written file: the page shows the icon instead
            sys.stderr.write(f"thumb {f.name}: {e}\n")
            raise FileNotFoundError
        etag = f'"{t.stem}"'
        if self.headers.get("If-None-Match") == etag:
            self.send_response(HTTPStatus.NOT_MODIFIED)
            self.send_header("ETag", etag)
            self.end_headers()
            return
        data = t.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "private, max-age=604800")
        self.send_header("ETag", etag)
        self.end_headers()
        self.wfile.write(data)

    def system(self):
        import sysinfo  # next to this file
        self.send_json(HTTPStatus.OK, sysinfo.snapshot())

    MEDIA_EXT = {
        "video": {".mp4", ".webm", ".mkv", ".mov", ".m4v", ".3gp"},
        "audio": {".mp3", ".ogg", ".wav", ".m4a", ".flac", ".opus", ".aac"},
        "db": {".db", ".sqlite", ".sqlite3", ".db3"},
        "book": {".pdf", ".epub", ".mobi", ".azw3", ".djvu", ".cbz", ".fb2"},
    }

    def media(self):
        """Recursive list of videos, songs or SQLite files, for the Cinema, Music and SQLite pages (dot folders skipped)."""
        q = self.query()
        exts = self.MEDIA_EXT.get(q.get("kind", ""))
        store = self.store()
        if exts is None or not isinstance(store, LocalStore):
            raise FileNotFoundError
        # Cinema / Music read the folders with the film / music icon (they follow a rename). Without one, the
        # whole storage is used, minus private folders (lock icon, e.g. PORN).
        import folders
        section = {"video": "film", "audio": "music", "book": "book"}.get(q.get("kind"))
        only = set(folders.with_icon(store.id, store.root, section)) if section else set()
        skip = set(folders.with_icon(store.id, store.root, "lock"))
        items = []
        for dirpath, dirs, files in os.walk(store.root):
            top = dirpath == str(store.root)
            if top and only:
                files = []   # loose files in Downloads are not part of a section folder
            dirs[:] = [d for d in dirs if not d.startswith(".") and not (top and (d in skip or (only and d not in only)))]
            for name in files:
                ext = os.path.splitext(name)[1].lower()
                in_music = section == "music" and only and not top
                if name.startswith(".") or (ext not in exts and not (in_music and ext in self.MEDIA_EXT["video"])):
                    continue   # inside a music folder, .webm / .mp4 count as songs (often audio only)
                try:
                    st = os.stat(os.path.join(dirpath, name))
                except OSError:
                    continue
                rel = os.path.relpath(os.path.join(dirpath, name), store.root)
                item = {"path": rel, "name": name, "size": st.st_size, "mtime": int(st.st_mtime)}
                if q.get("kind") == "book":   # title / author from EPUB metadata or the file name
                    import books
                    item.update(books.meta(Path(dirpath, name), st))
                items.append(item)
                if len(items) >= 5000:
                    break
        items.sort(key=lambda i: i["mtime"], reverse=True)
        self.send_json(HTTPStatus.OK, {"items": items})

    def list_files(self):
        q = self.query()
        data = self.store().list(q.get("path", ""))
        data["items"].sort(key=lambda i: (not i["dir"], i["name"].lower()))
        data["path"] = q.get("path", "").strip("/")
        self.send_json(HTTPStatus.OK, data)

    def download(self):
        q = self.query()
        self.store().download(self, q["path"], q.get("inline") == "1")

    def upload(self):
        q = self.query()
        name = self.store().upload(self, q.get("path", ""), q["name"], int(self.headers["Content-Length"]), replace=q.get("replace") == "1")
        self.send_json(HTTPStatus.CREATED, {"name": name})

    def mkdir(self):
        q = self.query()
        self.store().mkdir(q.get("path", ""), q["name"])
        self.send_json(HTTPStatus.CREATED, {"ok": True})

    def rename(self):
        q = self.query()
        store = self.store()
        name = store.rename(q["path"], q["name"])
        if isinstance(store, LocalStore):   # keep the folder registry (icons, colours, order) in step with the disk
            try:
                import folders
                parent = q["path"].strip("/").rpartition("/")[0]
                folders.renamed(store.id, q["path"].strip("/"), f"{parent}/{name}" if parent else name)
            except Exception as e:   # the folder IS renamed on disk: never report failure; the next sync repairs the row
                sys.stderr.write(f"folder registry after rename: {e}\n")
        self.send_json(HTTPStatus.OK, {"name": name})

    def move_item(self):
        """POST /api/move?store=&path=<item>&to=<destination folder>: drag and drop in Arquivos."""
        q = self.query()
        self.drain()
        store = self.store()
        if not isinstance(store, LocalStore):
            raise ValueError("Mover não está disponível neste armazenamento")
        old = q["path"].strip("/")
        new = store.move(old, q.get("to", "").strip("/"))
        if (store.root / new).is_dir():
            try:
                import folders
                folders.renamed(store.id, old, new)   # icon, colour and sub-folder rows follow the folder
            except Exception as e:
                sys.stderr.write(f"folder registry after move: {e}\n")
        self.send_json(HTTPStatus.OK, {"path": new, "name": new.rpartition("/")[2]})

    # ---------- folder registry (SQLite, folders.py) ----------
    def _folder_store(self):
        store = self.store()
        if not isinstance(store, LocalStore):
            raise FileNotFoundError
        return store

    def folders_list(self):
        import folders
        store, q = self._folder_store(), self.query()
        parent = q.get("path", "").strip("/")
        if not store.resolve(parent).is_dir():
            raise FileNotFoundError
        self.send_json(HTTPStatus.OK, {"parent": parent, "folders": folders.sync(store.id, store.root, parent)})

    def folders_style(self):
        import folders
        store, q = self._folder_store(), self.query()
        path = q["path"].strip("/")
        if not store.resolve(path).is_dir():
            raise FileNotFoundError
        folders.sync(store.id, store.root, path.rpartition("/")[0])   # make sure the row exists
        folders.style(store.id, path, q.get("icon"), q.get("hue"),
                      None if "hidden" not in q else q["hidden"] == "1")
        self.send_json(HTTPStatus.OK, {"ok": True})

    # ---------- network scanner (nmap, netscan.py): the home network only ----------
    def net_hosts(self):
        import netscan
        try:
            net = str(netscan.local_network())
        except RuntimeError:
            net = ""
        self.send_json(HTTPStatus.OK, {"network": net, "nmap": bool(netscan.NMAP), "profiles": list(netscan.PROFILES),
                                       "hosts": netscan.hosts_list(), "scans": netscan.history(), "job": netscan.status() if netscan._job else None})

    def net_scan(self):
        import netscan
        import notify
        q = self.query()
        self.drain()
        try:
            job = netscan.start(q.get("profile", "discover"), q.get("target", ""), q.get("ports", ""),
                                extra=config.get("net_allow", []), notify=notify.new_device if config.get("notify", True) else None)
        except RuntimeError as e:
            return self.error(HTTPStatus.CONFLICT, str(e))
        sys.stderr.write(f"{time.strftime('%F %T')} netscan: {job['profile']} {job['target']} by {self.client_ip()}\n")
        self.send_json(HTTPStatus.ACCEPTED, job)

    def net_status(self):
        import netscan
        self.send_json(HTTPStatus.OK, netscan.status(int(self.query().get("id", 0) or 0)))

    def net_label(self):
        import netscan
        q = self.query()
        self.drain()
        netscan.set_label(q["ip"], q.get("label", ""))
        self.send_json(HTTPStatus.OK, {"ok": True})

    def folders_order(self):
        import folders
        store = self._folder_store()
        length = int(self.headers.get("Content-Length", 0))
        if length > 100_000:
            return self.error(HTTPStatus.BAD_REQUEST, "body too large")
        data = json.loads(self.rfile.read(length) or b"{}")
        parent = str(data.get("parent", "")).strip("/")
        paths = [str(p).strip("/") for p in data.get("paths", [])][:500]
        for p in paths:
            store.resolve(p)   # refuses anything outside the root
        folders.order(store.id, parent, paths)
        self.send_json(HTTPStatus.OK, {"ok": True})

    def delete(self):
        self.store().delete(self.query()["path"])
        self.send_json(HTTPStatus.OK, {"ok": True})

    def log_message(self, fmt, *args):
        sys.stderr.write(f"{time.strftime('%F %T')} {self.client_ip()} {fmt % args}\n")


if __name__ == "__main__":
    host = config.get("bind", "127.0.0.1")
    port = int(config.get("port", 5000))
    print(f"drive: local={STORES['local'].root} seaweed={config.get('seaweed_filer') or 'off'} "
          f"on {host}:{port}", flush=True)
    ThreadingHTTPServer((host, port), Handler).serve_forever()
