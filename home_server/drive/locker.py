"""Cofre (locker): lock a file or folder into a GPG file; only the drawn galaxy-ops-gpg pattern opens it.

  lock    TESTE.jpg     -> TESTE.jpg.gpg            (gpg --symmetric, AES-256)
          TESTE_FOLDER  -> TESTE_FOLDER.tar.gpg     (folder streamed as tar into gpg)
  unlock  reverses it.

The gpg passphrase comes from Lambda galaxy-ops-login (action locker_key) and only for the right drawing
of galaxy-ops-gpg (own lockout, Telegram alert on every open). The phone never stores it. Any locked file
also opens on the PC with plain gpg and that passphrase.

Everything is streamed (files of many GB, with constant memory): the phone has 3.5 GB of RAM and Android
kills Termux when it runs out. Safe order: encrypt to <name>.part, decrypt it again and compare SHA-256
with what was encrypted, check free space first, and only then replace the original. Unlock extracts into
a temp folder first and refuses links and paths outside it.

Jobs run one at a time in a background thread (start / status), so a big folder does not hit the HTTP timeout.

CLI (for tests):  python locker.py lock|unlock PATH  (asks for the pattern as e.g. 7,4,1,5,9)
"""
import hashlib
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
from pathlib import Path

PATTERN_NAME = "galaxy-ops-gpg"
DIR_SUFFIX = ".tar.gpg"
FILE_SUFFIX = ".gpg"
CHUNK = 1024 * 1024
SPACE_MARGIN = 200 * 1024 * 1024
GPG = ["gpg", "--batch", "--yes", "--quiet", "--no-tty", "--pinentry-mode", "loopback"]
SYM = ["--symmetric", "--cipher-algo", "AES256", "--s2k-mode", "3", "--s2k-digest-algo", "SHA512",
       "--s2k-count", "65011712", "--compress-algo", "none"]


class LockerError(Exception):
    pass


class _Gpg:
    """gpg as a stream: passphrase on a private pipe (never argv or disk), own temp homedir."""

    def __init__(self, args: list[str], key: str, stdin=subprocess.PIPE, stdout=subprocess.PIPE):
        self.home = tempfile.mkdtemp(prefix="locker-gnupg-")
        os.chmod(self.home, 0o700)
        rfd, wfd = os.pipe()
        os.write(wfd, key.encode())
        os.close(wfd)
        try:
            self.p = subprocess.Popen(GPG + ["--homedir", self.home, "--passphrase-fd", str(rfd)] + args,
                                      stdin=stdin, stdout=stdout, stderr=subprocess.PIPE, pass_fds=(rfd,))
        finally:
            os.close(rfd)

    def kill(self):
        self.p.kill()
        self.p.wait()
        shutil.rmtree(self.home, ignore_errors=True)

    def wait(self):
        err = self.p.stderr.read()
        code = self.p.wait()
        shutil.rmtree(self.home, ignore_errors=True)
        if code:
            raise LockerError("gpg: " + err.decode(errors="replace").strip()[:200])


class _HashWriter:
    """File-like that hashes what goes through it (tar -> gpg stdin)."""

    def __init__(self, f):
        self.f, self.h, self.n = f, hashlib.sha256(), 0

    def write(self, b):
        self.h.update(b)
        self.n += len(b)
        return self.f.write(b)

    def flush(self):
        self.f.flush()


def _sha_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(CHUNK):
            h.update(chunk)
    return h.hexdigest()


def _sha_decrypt(path: Path, key: str) -> str:
    g = _Gpg(["--decrypt", str(path)], key, stdin=subprocess.DEVNULL)
    h = hashlib.sha256()
    while chunk := g.p.stdout.read(CHUNK):
        h.update(chunk)
    g.wait()
    return h.hexdigest()


def _size(path: Path) -> int:
    if path.is_file():
        return path.stat().st_size
    return sum(f.stat().st_size for f in path.rglob("*") if f.is_file() and not f.is_symlink())


def _check_space(where: Path, need: int):
    free = shutil.disk_usage(where).free
    if free < need + SPACE_MARGIN:
        raise LockerError(f"not enough free space: needs {need // 2**20} MB, has {free // 2**20} MB")


def is_locked(path: Path) -> bool:
    return path.is_file() and path.name.endswith(FILE_SUFFIX)


def lock(path: Path, key: str) -> Path:
    path = Path(path)
    if path.is_symlink() or not path.exists():
        raise LockerError("not found")
    if is_locked(path):
        raise LockerError("already locked")
    out = path.with_name(path.name + (DIR_SUFFIX if path.is_dir() else FILE_SUFFIX))
    if out.exists():
        raise LockerError(f"{out.name} already exists")
    _check_space(path.parent, _size(path))
    part = out.with_name(out.name + ".part")
    try:
        if path.is_dir():
            g = _Gpg(SYM + ["--set-filename", path.name + ".tar", "-o", str(part)], key, stdout=subprocess.DEVNULL)
            w = _HashWriter(g.p.stdin)
            try:
                with tarfile.open(fileobj=w, mode="w|") as t:
                    t.add(path, arcname=path.name, recursive=True)
                g.p.stdin.close()
            except BaseException:
                g.kill()
                raise
            g.wait()
            expected = w.h.hexdigest()
        else:
            g = _Gpg(SYM + ["--set-filename", path.name, "-o", str(part), str(path)], key,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
            g.wait()
            expected = _sha_file(path)
        if _sha_decrypt(part, key) != expected:   # check before anything is removed
            raise LockerError("verification failed, nothing changed")
        part.replace(out)
    finally:
        part.unlink(missing_ok=True)
    if path.is_dir():
        shutil.rmtree(path)
    else:
        path.unlink()
    return out


def unlock(path: Path, key: str) -> Path:
    path = Path(path)
    if not is_locked(path):
        raise LockerError("not a locked .gpg file")
    _check_space(path.parent, path.stat().st_size)
    if path.name.endswith(DIR_SUFFIX):
        stage = Path(tempfile.mkdtemp(prefix=".unlock-", dir=path.parent))
        try:
            g = _Gpg(["--decrypt", str(path)], key, stdin=subprocess.DEVNULL)
            tops = set()
            try:
                with tarfile.open(fileobj=g.p.stdout, mode="r|") as t:
                    for m in t:
                        target = (stage / m.name).resolve()
                        if not (m.isfile() or m.isdir()) or stage.resolve() not in target.parents:
                            raise LockerError(f"refusing tar entry {m.name!r}")
                        tops.add(m.name.split("/", 1)[0])
                        t.extract(m, stage, filter="data")
            except BaseException:
                g.kill()
                raise
            g.wait()   # gpg checks the integrity (MDC) at the end: a damaged file fails here, stage is dropped
            if len(tops) != 1:
                raise LockerError("tar must hold one folder")
            top = tops.pop()
            out = path.with_name(top)
            if out.exists():
                raise LockerError(f"{out.name} already exists")
            (stage / top).rename(out)
        finally:
            shutil.rmtree(stage, ignore_errors=True)
    else:
        out = path.with_name(path.name[: -len(FILE_SUFFIX)])
        if out.exists():
            raise LockerError(f"{out.name} already exists")
        part = out.with_name("." + out.name + ".part")
        try:
            _Gpg(["-o", str(part), "--decrypt", str(path)], key,
                 stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL).wait()
            part.replace(out)
        finally:
            part.unlink(missing_ok=True)
    path.unlink()
    return out


# ---- background jobs (one at a time) ----
_job_lock = threading.Lock()
job: dict = {"state": "idle"}   # idle | running | done | error ; item, op, started, finished, result, error


def start(op: str, target: Path, key: str) -> dict:
    with _job_lock:
        if job.get("state") == "running":
            raise LockerError(f"busy with {job.get('item')}")
        job.clear()
        job.update(state="running", op=op, item=target.name, started=time.time(), size=_size(target))

    def run():
        try:
            out = (lock if op == "lock" else unlock)(target, key)
            job.update(state="done", result=out.name, finished=time.time())
        except Exception as e:
            job.update(state="error", error=str(e)[:300], finished=time.time())

    threading.Thread(target=run, daemon=True, name="locker").start()
    return dict(job)


def status() -> dict:
    return dict(job)


def get_key(pattern, item: str, op: str, ip: str = "", ua: str = "") -> dict:
    """Ask the Lambda for the passphrase. Returns its answer: {"ok", "key"} or {"ok": False, "remaining"/"locked"}."""
    import pattern_auth
    if not pattern_auth.valid_path(pattern):
        return {"ok": False}
    return pattern_auth.invoke({"action": "locker_key", "name": PATTERN_NAME, "pattern": pattern,
                                "item": item, "op": op, "ip": ip, "ua": ua[:200]})


if __name__ == "__main__":
    import getpass
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    op, target = sys.argv[1], Path(sys.argv[2])
    dots = [int(x) for x in getpass.getpass("pattern (e.g. 7,4,1,5,9): ").split(",")]
    r = get_key(dots, target.name, op, "cli", "locker.py")
    if not r.get("ok"):
        sys.exit(f"refused: {r}")
    print((lock if op == "lock" else unlock)(target, r["key"]))
