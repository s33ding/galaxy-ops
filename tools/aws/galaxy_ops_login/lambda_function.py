"""galaxy-ops-login (account private): checks the Drive login pattern and sends the Telegram alerts.

The phone can only invoke this function. It never sees the pattern hash, the binary-house key
or the bot token, so a stolen phone or a shell on it cannot test patterns offline or read secrets.

Events:
  {"action": "login", "name": "galaxy-ops-login", "pattern": [1, 5, 9, 6], "ip": "...", "ua": "..."}
     -> {"ok": true} | {"ok": false, "remaining": 2} | {"ok": false, "locked": 90}
  {"action": "notify", "text": "..."}  -> {"ok": true}   (alerts from the phone: new device, etc.)
  {"action": "alerts", "limit": 50}    -> {"ok": true, "alerts": [{"ts": 1765..., "text": "...", "sent": true}, ...]}
     read-only: the Telegram messages this function sent, newest first (table galaxy-ops-alerts, kept 90 days)
  {"action": "locker_key", "name": "galaxy-ops-gpg", "pattern": [...], "item": "TESTE.jpg", "op": "lock"}
     -> {"ok": true, "key": "<gpg passphrase>"} | same failures as login
     The passphrase is HMAC-SHA256(binary-house, "galaxy-ops-locker|v1"): the same for every locked item, so
     any locked .gpg opens with gpg and this passphrase. It is only returned for the right drawing.

Lockout is per pattern name, not per IP (the caller could fake the IP). The 5th wrong pattern locks it for
5 min; every further failure locks longer: 30 min, 2 h, 1 day, then 1 month (and 1 month from then on).
Only a correct pattern clears it (failures are forgotten after 60 days without one).
Data: /draw_cipher/<name> in account s33ding (read through VERIFIER_ROLE), sealed with
binary-house (AES-256-GCM, AAD "draw_cipher|<name>"); bot token and chat id in this account's SSM.
"""
import base64
import hashlib
import hmac
import json
import os
import time
import urllib.parse
import urllib.request

import boto3
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ALLOWED = set(os.environ.get("ALLOWED_NAMES", "galaxy-ops-login").split(","))
LOCKER_NAMES = set(os.environ.get("LOCKER_NAMES", "galaxy-ops-gpg").split(","))
LOCKER_INFO = b"galaxy-ops-locker|v1"
VERIFIER_ROLE = os.environ["VERIFIER_ROLE"]
TABLE = os.environ.get("BACKOFF_TABLE", "galaxy-ops-login-backoff")
ALERTS = os.environ.get("ALERTS_TABLE", "galaxy-ops-alerts")
ALERTS_KEEP = 90 * 24 * 3600
SCRYPT = dict(n=2**15, r=8, p=1, maxmem=64 * 1024 * 1024, dklen=32)
FREE = 5                                            # wrong patterns before the first lock
LOCKS = [5 * 60, 30 * 60, 120 * 60, 24 * 3600, 30 * 24 * 3600]   # 5 min, 30 min, 2 h, 1 day, 1 month
FORGET = 60 * 24 * 3600                             # longer than the longest lock
MAX_TEXT = 1000

ssm = boto3.client("ssm")
ddb = boto3.client("dynamodb")
_cache: dict = {}


def _param(name: str) -> str:
    if name not in _cache:
        _cache[name] = ssm.get_parameter(Name=name, WithDecryption=True)["Parameter"]["Value"]
    return _cache[name]


def _verifier(name: str) -> dict:
    """Read and unseal /draw_cipher/<name>. Not cached, so a changed pattern applies at once."""
    c = boto3.client("sts").assume_role(RoleArn=VERIFIER_ROLE, RoleSessionName="galaxy-ops-login",
                                        DurationSeconds=900)["Credentials"]
    remote = boto3.client("ssm", aws_access_key_id=c["AccessKeyId"], aws_secret_access_key=c["SecretAccessKey"],
                          aws_session_token=c["SessionToken"])
    value = remote.get_parameter(Name=f"/draw_cipher/{name}", WithDecryption=True)["Parameter"]["Value"]
    if not value.startswith("bin:"):
        raise ValueError("verifier is not sealed with binary-house")
    key = base64.b64decode(_param("binary-house"))
    raw = base64.b64decode(value[4:])
    return json.loads(AESGCM(key).decrypt(raw[:12], raw[12:], f"draw_cipher|{name}".encode()))


def _valid_path(path, n: int) -> bool:
    return (isinstance(path, list) and 4 <= len(path) <= 64
            and all(type(p) is int and 1 <= p <= n * n for p in path)
            and all(a != b for a, b in zip(path, path[1:])))


def _matches(rec: dict, path) -> bool:
    n = int(rec["n"])
    if not _valid_path(path, n):
        return False
    canon = f"{n}:".encode() + ",".join(map(str, path)).encode()
    digest = hashlib.scrypt(canon, salt=base64.b64decode(rec["salt"]), **SCRYPT)
    return hmac.compare_digest(digest, base64.b64decode(rec["hash"]))


# ---- backoff (DynamoDB, one item per name) ----
def _state(name: str) -> dict:
    it = ddb.get_item(TableName=TABLE, Key={"name": {"S": name}}, ConsistentRead=True).get("Item")
    st = {k: float(it[k]["N"]) for k in ("fails", "level", "locked_until", "last_fail")} if it else {}
    if not st or time.time() - st["last_fail"] > FORGET:
        st = {"fails": 0, "level": 0, "locked_until": 0, "last_fail": 0}
    return st


def _save(name: str, st: dict):
    ddb.put_item(TableName=TABLE, Item={"name": {"S": name}, **{k: {"N": str(v)} for k, v in st.items()}})


def _telegram(text: str):
    text = text[:MAX_TEXT]
    data = urllib.parse.urlencode({"chat_id": _param("termux-tel-chat-id"), "text": text,
                                   "disable_web_page_preview": "true"}).encode()
    sent = True
    try:
        urllib.request.urlopen(f"https://api.telegram.org/bot{_param('termux-tel-bot-token')}/sendMessage",
                               data=data, timeout=10).read()
    except Exception as e:  # an alert must never break a login
        sent = False
        print(f"telegram: {type(e).__name__}")
    _log_alert(text, sent)


def _log_alert(text: str, sent: bool):
    now = time.time()
    try:
        ddb.put_item(TableName=ALERTS, Item={
            "pk": {"S": "alerts"}, "ts": {"N": f"{now:.6f}"}, "text": {"S": text},
            "sent": {"BOOL": sent}, "expires": {"N": str(int(now + ALERTS_KEEP))}})
    except Exception as e:
        print(f"alert log: {type(e).__name__}")


def alerts(ev: dict) -> dict:
    try:
        limit = max(1, min(int(ev.get("limit", 50)), 200))
    except (TypeError, ValueError):
        limit = 50
    r = ddb.query(TableName=ALERTS, KeyConditionExpression="pk = :p", ExpressionAttributeValues={":p": {"S": "alerts"}},
                  ScanIndexForward=False, Limit=limit)
    return {"ok": True, "alerts": [{"ts": float(i["ts"]["N"]), "text": i["text"]["S"], "sent": i.get("sent", {}).get("BOOL", True)}
                                   for i in r["Items"]]}


def _dur(s: int) -> str:
    if s >= 86400:
        d = round(s / 86400)
        return "1 mês" if d >= 30 else f"{d} dia{'s' if d > 1 else ''}"
    if s >= 3600:
        return f"{round(s / 3600)} h"
    return f"{round(s / 60)} min"


def _who(ev: dict) -> str:
    return f"IP: {str(ev.get('ip', '?'))[:64]} · {str(ev.get('ua', ''))[:80]}"


def login(ev: dict, allowed=None, what: str = "padrão") -> dict:
    name = ev.get("name")
    if name not in (ALLOWED if allowed is None else allowed):
        return {"ok": False, "error": "unknown name"}
    now = time.time()
    st = _state(name)
    if st["locked_until"] > now:
        return {"ok": False, "locked": int(st["locked_until"] - now + 0.999)}
    if _matches(_verifier(name), ev.get("pattern")):
        if st["fails"]:
            _save(name, {"fails": 0, "level": 0, "locked_until": 0, "last_fail": 0})
        return {"ok": True}
    st["fails"] += 1
    st["last_fail"] = now
    lock = 0
    if st["level"] > 0 or st["fails"] >= FREE:
        lock = LOCKS[min(int(st["level"]), len(LOCKS) - 1)]
        st["level"] += 1
        st["locked_until"] = now + lock
    _save(name, st)
    stamp = time.strftime("%d/%m %H:%M:%S", time.gmtime(now - 3 * 3600))
    if lock:
        nxt = LOCKS[min(int(st["level"]), len(LOCKS) - 1)]
        _telegram(f"🔒 Galaxy.ops: {what} bloqueado por {_dur(lock)}\n{_who(ev)}\n{stamp} · {int(st['fails'])} erros"
                  f"\nPróximo erro: {_dur(nxt)}")
        return {"ok": False, "locked": lock}
    _telegram(f"⚠ Galaxy.ops: {what} errado\n{_who(ev)}\n{stamp} · tentativa {int(st['fails'])}")
    return {"ok": False, "remaining": int(FREE - st["fails"])}


def locker_key(ev: dict) -> dict:
    r = login(ev, LOCKER_NAMES, "padrão do cofre")
    if not r.get("ok"):
        return r
    item = str(ev.get("item", "?"))[:120]
    op = "trancado" if ev.get("op") == "lock" else "aberto"
    _telegram(f"🔐 Galaxy.ops: cofre {op}\n{item}\n{_who(ev)}")
    key = hmac.new(base64.b64decode(_param("binary-house")), LOCKER_INFO, hashlib.sha256).digest()
    return {"ok": True, "key": base64.urlsafe_b64encode(key).decode().rstrip("=")}


def lambda_handler(event, context):
    action = (event or {}).get("action")
    if action == "login":
        return login(event)
    if action == "locker_key":
        return locker_key(event)
    if action == "alerts":
        return alerts(event)
    if action == "notify" and isinstance(event.get("text"), str) and event["text"].strip():
        _telegram(event["text"])
        return {"ok": True}
    return {"ok": False, "error": "bad request"}
