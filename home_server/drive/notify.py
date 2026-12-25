"""Telegram alerts for the Drive (galaxy.ops): wrong passwords and lockouts.

Messages go through Lambda galaxy-ops-login (account private, pattern_auth.notify), which holds the bot
token and chat id. The phone never reads them. Messages are sent from a background thread, so a slow network never delays a login.
At most one message per IP per minute: attempts in between are counted and reported in the next message.
The password that was tried is never included.
"""
import ipaddress
import queue
import sys
import threading
import time

COOLDOWN = 60          # seconds between messages for the same IP
_q: queue.Queue = queue.Queue(maxsize=50)
_lock = threading.Lock()
_state: dict = {}      # ip -> {"last": ts of last message, "pending": attempts since}
_creds: dict = {}


def _send(text: str):
    import pattern_auth
    if not pattern_auth.invoke({"action": "notify", "text": text}).get("ok"):
        raise RuntimeError("lambda refused the message")


def _worker():
    while True:
        text = _q.get()
        for attempt in range(3):
            try:
                _send(text)
                sys.stderr.write(f"{time.strftime('%F %T')} notify: sent\n")
                break
            except Exception as e:
                sys.stderr.write(f"{time.strftime('%F %T')} notify: {e}\n")
                time.sleep(5 * (attempt + 1))


threading.Thread(target=_worker, daemon=True, name="notify").start()


def _where(ip: str) -> str:
    try:
        a = ipaddress.ip_address(ip)
        return "rede local" if a.is_private or a.is_loopback else "internet"
    except ValueError:
        return "?"


def _agent(ua: str) -> str:
    ua = ua or ""
    browser = next((b for k, b in (("Edg/", "Edge"), ("OPR/", "Opera"), ("Firefox/", "Firefox"), ("Chrome/", "Chrome"),
                                   ("Safari/", "Safari"), ("curl/", "curl"), ("python", "script")) if k in ua), "navegador")
    system = next((s for k, s in (("Android", "Android"), ("iPhone", "iPhone"), ("iPad", "iPad"), ("Windows", "Windows"),
                                  ("Mac OS", "Mac"), ("Linux", "Linux")) if k in ua), "")
    return f"{browser} no {system}" if system else browser


def _push(text: str):
    try:
        _q.put_nowait(text)
    except queue.Full:
        pass


def failed_login(ip: str, user_agent: str):
    now = time.time()
    with _lock:
        st = _state.setdefault(ip, {"last": 0.0, "pending": 0})
        st["pending"] += 1
        if now - st["last"] < COOLDOWN:
            return
        n, st["pending"], st["last"] = st["pending"], 0, now
    count = "1ª tentativa errada" if n == 1 else f"{n} tentativas erradas no último minuto"
    _push(f"⚠️ Galaxy.ops: senha errada\n"
          f"IP: {ip} ({_where(ip)}) · {_agent(user_agent)}\n"
          f"{time.strftime('%d/%m %H:%M:%S')} · {count}")


def _dur(seconds: int) -> str:
    if seconds < 90:
        return f"{seconds} s"
    if seconds < 5400:
        return f"{seconds / 60:.1f} min".replace(".0 ", " ")
    return f"{seconds / 3600:.1f} h".replace(".0 ", " ")


def locked_out(ip: str, user_agent: str, seconds: int):
    _push(f"🔒 Galaxy.ops: acesso bloqueado por {_dur(seconds)}\n"
          f"IP: {ip} ({_where(ip)}) · {_agent(user_agent)}\n"
          f"Muitas senhas erradas · {time.strftime('%d/%m %H:%M:%S')}\n"
          f"Próximo erro: bloqueio 3x maior.")


def new_device(ip: str, mac: str, vendor: str, hostname: str):
    """A device showed up on the home network that the inventory had never seen (rate: the scanner sends at most 5)."""
    who = " · ".join(x for x in (hostname, vendor) if x) or "sem nome"
    _push(f"📡 Galaxy.ops: novo dispositivo na rede\n"
          f"{ip} · {who}\n"
          f"MAC {mac or '?'} · {time.strftime('%d/%m %H:%M:%S')}\n"
          f"Não reconhece? Troque a senha do Wi-Fi.")
