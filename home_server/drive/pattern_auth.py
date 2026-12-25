"""Drive login by drawn pattern, checked by Lambda galaxy-ops-login (account private).

The phone sends the pattern to the Lambda and gets yes/no back. It never sees the pattern hash, the
binary-house key or the Telegram bot token, so a shell on the phone cannot test patterns offline.
The Lambda also keeps its own lockout per pattern name and sends the Telegram alerts.
Code and IAM: tools/aws/galaxy_ops_login/ (deploy.sh). Phone profile "galaxy-ops" in ~/.aws/config
assumes role termux-galaxy-ops-login, which may only invoke the function.
"""
import json
import os
import subprocess
import tempfile

FUNCTION = "galaxy-ops-login"
PROFILE = "galaxy-ops"
REGION = "us-east-1"
MIN_DOTS, MAX_DOTS = 4, 64
GRID = 3


def invoke(event: dict) -> dict:
    """Call the Lambda through the aws CLI. The payload goes through a 600 file, never the command line."""
    tmp = os.environ.get("TMPDIR") or os.path.join(os.environ.get("PREFIX", "/tmp"), "tmp")
    fd_in, path_in = tempfile.mkstemp(dir=tmp if os.path.isdir(tmp) else None, suffix=".json")
    fd_out, path_out = tempfile.mkstemp(dir=tmp if os.path.isdir(tmp) else None, suffix=".json")
    try:
        with os.fdopen(fd_in, "w") as f:
            json.dump(event, f)
        os.close(fd_out)
        r = subprocess.run(["aws", "lambda", "invoke", "--profile", PROFILE, "--region", REGION,
                            "--function-name", FUNCTION, "--payload", f"file://{path_in}", path_out],
                           capture_output=True, text=True, timeout=40)
        if r.returncode:
            raise RuntimeError(f"lambda: {r.stderr.strip()[:160]}")
        if '"FunctionError"' in r.stdout:
            raise RuntimeError("lambda: function error")
        with open(path_out) as f:
            return json.load(f)
    finally:
        for p in (path_in, path_out):
            try:
                os.unlink(p)
            except OSError:
                pass


def valid_path(path, n: int = GRID) -> bool:
    return (isinstance(path, list) and MIN_DOTS <= len(path) <= MAX_DOTS
            and all(type(p) is int and 1 <= p <= n * n for p in path)
            and all(a != b for a, b in zip(path, path[1:])))


def check(name: str, path, ip: str = "", ua: str = "") -> dict:
    """{"ok": True} | {"ok": False, "remaining": n} | {"ok": False, "locked": seconds}.
    Malformed patterns are refused here without calling AWS."""
    if not valid_path(path):
        return {"ok": False}
    return invoke({"action": "login", "name": name, "pattern": path, "ip": ip, "ua": ua[:200]})


def notify(text: str) -> None:
    invoke({"action": "notify", "text": text})


def grid(name: str) -> int:
    return GRID
