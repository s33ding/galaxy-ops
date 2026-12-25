"""YouTube on the Vídeos page (and links from other sites, saved per domain in Vídeos/<domain> / Música/<domain>): download as MP4 (into Vídeos), MP3 (into Música) or a transcript (.txt).
Quality: MP4 up to 360p / 480p / 720p / 1080p / best available; MP3 at 128 / 192 / 320 kbit/s.

Runs yt-dlp (and ffmpeg for merging / MP3) as a subprocess, one job at a time in a background thread, so a big
download never blocks the server or the HTTP request. Only a validated 11-character video id is ever passed to
yt-dlp, always inside a fixed https://www.youtube.com/watch?v=<id> URL, and arguments are a list (no shell).

Every video touched here is registered in SQLite (drive.db, table yt_videos): id, title, channel, duration and
where its MP4 / MP3 / transcript were saved. Transcripts go to Documents/VIDEOS/<normalized title>_<id>.txt
(lowercase ASCII, words joined by "_"), not next to the videos, so Documents keeps the text and Vídeos the media.

Transcript: YouTube's own captions (manual first, then the automatic ones), one track only:
the original language if YouTube marks it, else Portuguese, else English, else the first one. The VTT is turned
into readable text with a [mm:ss] mark about every 30 s. Videos without any captions cannot be transcribed here.
"""
import glob
import ipaddress
import json
import re
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import unicodedata
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

YT_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
OPS = ("mp4", "mp3", "text")
# quality the page may ask for (anything else is refused): video height, or MP3 bitrate in kbit/s
QUALITY = {"mp4": ("360", "480", "720", "1080", "best"), "mp3": ("128", "192", "320"), "text": ("",)}
DEFAULT_Q = {"mp4": "720", "mp3": "192", "text": ""}
FOLDERS = {"mp4": ("Vídeos", "Videos", "Cinema"), "mp3": ("Música", "Musica", "Music"), "text": ("Documents",)}
SUBDIR = {"text": "VIDEOS"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS yt_videos (
    id          TEXT PRIMARY KEY,     -- YouTube video id (11 chars)
    title       TEXT NOT NULL,
    channel     TEXT NOT NULL DEFAULT '',
    duration    INTEGER,              -- seconds
    url         TEXT NOT NULL,
    mp4         TEXT,                 -- paths relative to Downloads
    mp4_quality TEXT,
    mp3         TEXT,
    mp3_quality TEXT,
    transcript  TEXT,
    caption     TEXT,                 -- caption track used, e.g. "en" or "pt (automática)"
    created     INTEGER NOT NULL,
    updated     INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS saved_links (   -- video links from other sites kept to watch later ("Guardar link")
    id      INTEGER PRIMARY KEY,
    url     TEXT NOT NULL UNIQUE,           -- checked by check_url (http/https, public host)
    host    TEXT NOT NULL,
    created INTEGER NOT NULL
);
"""


def normalize(name: str) -> str:
    """"Me at the Zoo: Ação!" -> "me_at_the_zoo_acao" (ASCII, lowercase, words joined by _)."""
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "_", s).strip("_")[:90] or "video"


def _db():
    import sqlite_auth  # same drive.db and permissions as the rest of the Drive
    con = sqlite_auth._connect()
    con.executescript(SCHEMA)
    return con


def register(vid: str, info: dict, url: str = "", **paths) -> None:
    now = int(time.time())
    cols = {k: v for k, v in paths.items() if k in ("mp4", "mp4_quality", "mp3", "mp3_quality", "transcript", "caption")}
    with _db() as con:
        con.execute("INSERT INTO yt_videos (id, title, channel, duration, url, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?) "
                    "ON CONFLICT (id) DO UPDATE SET title = excluded.title, channel = excluded.channel, "
                    "duration = excluded.duration, updated = excluded.updated",
                    (vid, info.get("title") or vid, info.get("channel") or info.get("uploader") or "",
                     int(info["duration"]) if info.get("duration") else None, url or f"https://youtu.be/{vid}", now, now))
        for k, v in cols.items():   # column names come from the fixed list above, never from the request
            con.execute(f"UPDATE yt_videos SET {k} = ? WHERE id = ?", (v, vid))


def registered(limit: int = 200) -> list[dict]:
    with _db() as con:
        con.row_factory = __import__("sqlite3").Row
        return [dict(r) for r in con.execute("SELECT * FROM yt_videos ORDER BY updated DESC LIMIT ?", (limit,))]


def save_link(url: str) -> dict:
    url = canonical(check_url(url))
    host = (urlsplit(url).hostname or "").removeprefix("www.")
    with _db() as con:
        con.execute("INSERT INTO saved_links (url, host, created) VALUES (?, ?, ?) ON CONFLICT (url) DO NOTHING",
                    (url, host, int(time.time())))
        row = con.execute("SELECT id, url, host, created FROM saved_links WHERE url = ?", (url,)).fetchone()
    return dict(zip(("id", "url", "host", "created"), row))


def saved_links(limit: int = 200) -> list[dict]:
    with _db() as con:
        rows = con.execute("SELECT id, url, host, created FROM saved_links ORDER BY created DESC LIMIT ?", (limit,)).fetchall()
    return [{**dict(zip(("id", "url", "host", "created"), r)), "domain": domain(r[1])} for r in rows]


def delete_link(link_id: int) -> bool:
    with _db() as con:
        return con.execute("DELETE FROM saved_links WHERE id = ?", (int(link_id),)).rowcount > 0


MIN_FREE = 500 * 1024 * 1024
TIMEOUT = 3 * 3600
NAME = "%(title).120B [%(id)s].%(ext)s"

_lock = threading.Lock()
job: dict = {"state": "idle"}   # idle | running | done | error ; op, id, title, progress, started, result, error


def _url(vid: str) -> str:
    if not YT_ID.fullmatch(vid or ""):
        raise ValueError("bad video id")
    return f"https://www.youtube.com/watch?v={vid}"


def check_url(url: str) -> str:
    """A link to another site (Pornhub, Vimeo, ...) that yt-dlp may fetch: http(s) only, default port, no login in the
    address, and the host must resolve only to public IPs, so the phone is never pointed at the home network or itself."""
    url = (url or "").strip()
    if not url or len(url) > 2000 or re.search(r"[\s\x00-\x1f\x7f]", url):
        raise ValueError("bad url")
    u = urlsplit(url)
    try:
        port = u.port
    except ValueError:
        raise ValueError("bad url") from None
    if u.scheme not in ("http", "https") or not u.hostname or u.username or u.password or port not in (None, 80, 443):
        raise ValueError("bad url")
    try:
        addrs = {a[4][0] for a in socket.getaddrinfo(u.hostname, port or 443, type=socket.SOCK_STREAM)}
    except OSError:
        raise ValueError("bad url") from None
    if not addrs or not all(ipaddress.ip_address(a.split("%")[0]).is_global for a in addrs):
        raise ValueError("bad url")
    return url


_LANG_SUB = re.compile(r"^(www|m|[a-z]{2}(-[a-z]{2})?)\.")


def domain(url: str) -> str:
    """Folder name for a link: "https://pt.pornhub.com/..." -> "pornhub.com" (www / m / language prefix dropped)."""
    host = (urlsplit(url).hostname or "").lower().rstrip(".")
    parts = host.split(".")
    while len(parts) > 2 and _LANG_SUB.match(parts[0] + ".") and not (len(parts) == 3 and len(parts[-1]) == 2 and len(parts[-2]) <= 3):
        parts = parts[1:]
    name = ".".join(parts)
    if not re.fullmatch(r"[a-z0-9.-]{1,100}", name) or name.strip(".") != name:
        raise ValueError("bad url")
    return name


_VIEWKEY = re.compile(r"^[A-Za-z0-9]{1,40}$")


def canonical(url: str) -> str:
    """Links that yt-dlp does not read, turned into the video page it does: Pornhub's
    /interstitial?viewkey=X (and other pages carrying ?viewkey=) -> /view_video.php?viewkey=X."""
    u = urlsplit(url)
    if re.search(r"(^|\.)pornhub\.com$", u.hostname or "") and u.path != "/view_video.php":
        key = next((v for k, v in parse_qsl(u.query) if k == "viewkey"), "")
        if _VIEWKEY.fullmatch(key):
            return f"https://www.pornhub.com/view_video.php?viewkey={key}"
    return url


def _site(url: str) -> list[str]:
    """yt-dlp options for a link to another site: only that site's own extractor, never the generic one (which
    would fetch and scrape any page). The "--" ends the options, so the address cannot be read as one."""
    return ["--use-extractors", "default,-generic", "--"]


def target_dir(root: Path, op: str) -> Path:
    base = next((root / n for n in FOLDERS[op] if (root / n).is_dir()), root)
    d = base / SUBDIR[op] if op in SUBDIR else base
    d.mkdir(exist_ok=True)
    return d


def _run(args: list[str], on_line=None) -> str:
    p = subprocess.Popen(["yt-dlp", "--no-playlist", "--newline", "--no-colors", *args],
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
    out, deadline = [], time.time() + TIMEOUT
    for line in p.stdout:
        out.append(line)
        del out[:-200]
        if on_line:
            on_line(line)
        if time.time() > deadline:
            p.kill()
            raise RuntimeError("took too long")
    if p.wait():
        err = next((l for l in reversed(out) if l.startswith("ERROR")), out[-1] if out else "yt-dlp failed")
        raise RuntimeError(err.replace("ERROR: ", "").strip()[:300])
    return "".join(out)


_PCT = re.compile(r"\[download\]\s+([\d.]+)%")


def _progress(line: str):
    m = _PCT.search(line)
    if m:
        job["progress"] = float(m.group(1))
    elif line.startswith(("[Merger]", "[ExtractAudio]")):
        job["progress"] = 100.0
        job["stage"] = "convertendo"


def _info(vid: str, url: str = "") -> dict:
    p = subprocess.run(["yt-dlp", "--no-playlist", "-J", "--skip-download", *(_site(url) if url else []), url or _url(vid)],
                       capture_output=True, text=True, timeout=120)
    if p.returncode:
        raise RuntimeError((p.stderr.strip().splitlines() or ["yt-dlp failed"])[-1].replace("ERROR: ", "")[:300])
    return json.loads(p.stdout)


def _download(op: str, vid: str, folder: Path, quality: str, url: str = "") -> Path:
    before = set(folder.iterdir())
    if op == "mp4":
        cap = "" if quality == "best" else f"[height<={quality}]"
        fmt = ["-f", f"bv*[ext=mp4]{cap}+ba[ext=m4a]/b[ext=mp4]{cap}/bv*{cap}+ba/b{cap}/b", "--merge-output-format", "mp4"]
    else:
        fmt = ["-f", "ba/b", "-x", "--audio-format", "mp3", "--audio-quality", f"{quality}K"]
    _run([*fmt, "-o", str(folder / NAME), *(_site(url) if url else []), url or _url(vid)], _progress)
    new = [f for f in folder.iterdir() if f not in before and f.suffix == f".{op}"]
    if not new:   # already there from an earlier download: yt-dlp skips it
        new = [f for f in folder.glob(f"*[[]{glob.escape(vid)}[]].{op}")]
    if not new:
        raise RuntimeError("download finished but no file was found")
    return max(new, key=lambda f: f.stat().st_mtime)


def _pick_track(info: dict):
    """(lang, automatic?) of one caption track, or None."""
    manual, auto = info.get("subtitles") or {}, info.get("automatic_captions") or {}
    manual = {k: v for k, v in manual.items() if k != "live_chat"}
    orig = next((k for k in auto if k.endswith("-orig")), None)
    lang = (info.get("language") or "").split("-")[0]
    for pool, is_auto in ((manual, False), (auto, True)):
        if not pool:
            continue
        if is_auto and orig:
            return orig, True
        for want in (lang, "pt", "pt-BR", "en"):
            hit = next((k for k in pool if want and (k == want or k.startswith(want + "-"))), None)
            if hit:
                return hit, is_auto
        if not is_auto:
            return next(iter(pool)), False
    return None


_TS = re.compile(r"^(\d+):(\d\d):(\d\d)[.,]\d+\s+-->|^(\d\d):(\d\d)[.,]\d+\s+-->")
_TAG = re.compile(r"<[^>]+>")


def vtt_to_text(vtt: str, every: int = 30) -> str:
    """Plain text from a VTT: tags removed, the rolling duplicates of automatic captions dropped, [mm:ss] marks."""
    out, last, mark, t = [], "", -every, 0
    for line in vtt.splitlines():
        m = _TS.match(line)
        if m:
            h, mi, s = (m.group(1), m.group(2), m.group(3)) if m.group(1) else ("0", m.group(4), m.group(5))
            t = int(h) * 3600 + int(mi) * 60 + int(s)
            continue
        line = _TAG.sub("", line).replace("&amp;", "&").replace("&gt;", ">").replace("&lt;", "<").replace("&nbsp;", " ").strip()
        if not line or line == "WEBVTT" or line.startswith(("Kind:", "Language:", "NOTE", "STYLE")) or line.isdigit():
            continue
        if line == last or (out and out[-1].endswith(line)):
            continue
        last = line
        if t - mark >= every:
            mark = t
            out.append(f"\n[{t // 60:02d}:{t % 60:02d}] {line}")
        else:
            out.append(line)
    return " ".join(out).replace(" \n", "\n").strip() + "\n"


def _transcribe(vid: str, folder: Path, info: dict) -> Path:
    track = _pick_track(info)
    if not track:
        raise RuntimeError("este vídeo não tem legendas no YouTube, então não dá para transcrever aqui")
    lang, is_auto = track
    job["stage"] = f"legenda {lang}{' automática' if is_auto else ''}"
    with tempfile.TemporaryDirectory() as tmp:
        _run(["--skip-download", "--write-auto-subs" if is_auto else "--write-subs", "--sub-langs", lang,
              "--sub-format", "vtt", "-o", str(Path(tmp) / "sub"), _url(vid)])
        vtt = next(Path(tmp).glob("*.vtt"), None)
        if not vtt:
            raise RuntimeError("YouTube não entregou a legenda (tente de novo em alguns minutos)")
        text = vtt_to_text(vtt.read_text(encoding="utf-8", errors="replace"))
    out = folder / f"{normalize(info.get('title', vid))}_{vid}.txt"
    header = (f"{info.get('title', '')}\nhttps://youtu.be/{vid}\n{info.get('channel') or info.get('uploader') or ''}\n"
              f"Legenda: {lang}{' (automática do YouTube)' if is_auto else ''}\n\n")
    out.write_text(header + text, encoding="utf-8")
    job["caption"] = f"{lang}{' (automática)' if is_auto else ''}"
    return out


def start(op: str, vid: str, root: Path, quality: str = "", url: str = "") -> dict:
    """vid: a YouTube id; or url: a link to another site (then op "text" is refused, there are no YouTube captions)."""
    if op not in OPS:
        raise ValueError("op must be mp4, mp3 or text")
    quality = quality or DEFAULT_Q[op]
    if quality not in QUALITY[op]:
        raise ValueError("unknown quality")
    if url:
        if op == "text":
            raise ValueError("transcription only works for YouTube")
        url = canonical(check_url(url))
        vid = ""
    else:
        _url(vid)
    if not shutil.which("yt-dlp"):
        raise RuntimeError("yt-dlp is not installed on the phone")
    folder = target_dir(root, op)
    if url:   # other sites: one folder per domain, e.g. Vídeos/pornhub.com
        folder = folder / domain(url)
        folder.mkdir(exist_ok=True)
    if op != "text" and shutil.disk_usage(folder).free < MIN_FREE:
        raise RuntimeError("not enough free space (needs 500 MB)")
    with _lock:
        if job.get("state") == "running":
            raise RuntimeError(f"busy with {job.get('op')} of {job.get('title') or job.get('id')}")
        job.clear()
        job.update(state="running", op=op, id=vid or url, quality=quality, title="", progress=0.0, stage="", started=time.time())

    vid0 = vid

    def run():
        vid = vid0
        try:
            job["stage"] = "lendo o vídeo"
            info = _info(vid0, url)
            if url:   # key in the table: the site and its own id for the video
                site = str(info.get("extractor_key") or "site").lower()
                if site == "generic" or not info.get("id"):
                    raise RuntimeError("este site não é suportado")
                vid, key = str(info["id"]), f"{site}:{info['id']}"
            else:
                vid, key = vid0, vid0
            job["title"] = info.get("title", vid)
            job["stage"] = ""
            out = _transcribe(vid, folder, info) if op == "text" else _download(op, vid, folder, quality, url)
            rel = str(out.relative_to(root))
            if op == "text":
                register(key, info, transcript=rel, caption=job.get("caption", ""))
            else:
                register(key, info, url=info.get("webpage_url") or url, **{op: rel, f"{op}_quality": quality})
            job.update(state="done", result=rel, finished=time.time())
        except Exception as e:
            job.update(state="error", error=str(e)[:300], finished=time.time())

    threading.Thread(target=run, daemon=True, name="ytdl").start()
    return dict(job)


def status() -> dict:
    return dict(job)
