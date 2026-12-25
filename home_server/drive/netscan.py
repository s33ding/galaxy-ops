"""Network scanner backend (nmap) for the Drive: inventory of the devices on the HOME network, kept in SQLite.

Scope and safety (this is a tool for your own network):
  - Only the subnet the phone is connected to can be scanned (e.g. 192.168.15.0/24). Any other address, a hostname,
    or a range that is not inside that subnet is refused. Optional extra ranges: "net_allow" in config.json, private
    ranges only.
  - Four fixed profiles. Options are built here, never taken from the user: no --script, no -A, no raw packets,
    no output files. The target is validated with the ipaddress module and passed after "--".
  - One scan at a time, at least 5 s between scans, hard timeouts, results capped.
Tables in drive.db: net_hosts (the inventory) and net_scans (history).
"""
import ipaddress
import json
import os
import re
import shutil
import subprocess
import threading
import time
import xml.etree.ElementTree as ET
from pathlib import Path

import sqlite_auth

NMAP = shutil.which("nmap")
MAX_PORT_ITEMS = 50
MIN_GAP = 5            # seconds between two scan starts
SCHEMA = """
CREATE TABLE IF NOT EXISTS net_hosts (
    ip         TEXT PRIMARY KEY,
    mac        TEXT,
    vendor     TEXT,
    hostname   TEXT,
    label      TEXT,
    ports      TEXT NOT NULL DEFAULT '[]',   -- JSON: [{"port":22,"proto":"tcp","service":"ssh","product":"..."}]
    online     INTEGER NOT NULL DEFAULT 1,
    first_seen INTEGER NOT NULL,
    last_seen  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS net_scans (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    profile  TEXT NOT NULL,
    target   TEXT NOT NULL,
    started  INTEGER NOT NULL,
    finished INTEGER,
    status   TEXT NOT NULL,
    hosts_up INTEGER NOT NULL DEFAULT 0,
    error    TEXT
);
"""
# profile -> (nmap flags, timeout s, max addresses, single host only)
PROFILES = {
    "discover": (["-sn"], 90, 1024, False),                                       # who is on the network
    "quick": (["-F", "--open"], 300, 256, False),                                 # top 100 ports
    "ports": (["--open"], 300, 64, False),                                        # your own list of ports
    "services": (["-sV", "--version-light", "-F", "--open"], 300, 1, True),       # service names, one device
}
COMMON = ["-T4", "--max-retries", "1", "--host-timeout", "60s"]

_lock = threading.Lock()
_job: dict = {}
_last_start = 0.0


def _con():
    con = sqlite_auth._connect()
    con.executescript(SCHEMA)
    return con


# ---------------------------------------------------------------- the local network
def local_network() -> ipaddress.IPv4Network:
    """The IPv4 network the phone is connected to (wlan0), at most a /22."""
    for cmd in (["ip", "-4", "addr", "show", "wlan0"], ["ifconfig", "wlan0"]):
        try:
            out = subprocess.run(cmd, capture_output=True, text=True, timeout=5).stdout
        except (OSError, subprocess.TimeoutExpired):
            continue
        m = re.search(r"inet (\d+\.\d+\.\d+\.\d+)/(\d+)", out)
        if m:
            net = ipaddress.ip_interface(f"{m.group(1)}/{m.group(2)}").network
        else:
            m = re.search(r"inet (\d+\.\d+\.\d+\.\d+)\s+netmask (\d+\.\d+\.\d+\.\d+)", out)
            if not m:
                continue
            net = ipaddress.ip_interface(f"{m.group(1)}/{m.group(2)}").network
        if net.is_private and net.prefixlen >= 22:
            return net
    raise RuntimeError("could not find the home network (is the phone on Wi-Fi?)")


def allowed_networks(extra=()):
    nets = [local_network()]
    for n in extra:
        net = ipaddress.ip_network(n, strict=False)
        if net.version == 4 and net.is_private and net.prefixlen >= 22:
            nets.append(net)
    return nets


def check_target(target: str, extra=(), max_addresses=1024) -> str:
    try:
        net = ipaddress.ip_network(str(target).strip(), strict=False)   # an IP is a /32; hostnames fail here
    except ValueError:
        raise ValueError("target must be an IP address or a range like 192.168.15.0/24")
    if net.version != 4 or not any(net.subnet_of(a) for a in allowed_networks(extra)):
        raise ValueError("target outside the home network: only the network this phone is on can be scanned")
    if net.num_addresses > max_addresses:
        raise ValueError(f"too many addresses for this profile (max {max_addresses})")
    return str(net.network_address) if net.num_addresses == 1 else str(net)


def check_ports(spec: str) -> str:
    spec = (spec or "").replace(" ", "")
    if not re.fullmatch(r"\d{1,5}([,-]\d{1,5}){0,%d}" % (MAX_PORT_ITEMS - 1), spec):
        raise ValueError("ports: use numbers, commas and ranges, e.g. 22,80,443 or 8000-8100")
    span = 0
    for part in spec.split(","):
        a, _, b = part.partition("-")
        lo, hi = int(a), int(b or a)
        if not (1 <= lo <= hi <= 65535):
            raise ValueError("ports must be between 1 and 65535")
        span += hi - lo + 1
    if span > 2000:
        raise ValueError("too many ports (max 2000)")
    return spec


# ---------------------------------------------------------------- MAC addresses and vendors
_oui = None


def vendor(mac: str) -> str:
    global _oui
    if not mac:
        return ""
    first = int(mac[:2], 16)
    if first & 0x02:   # locally administered: phones randomize their MAC per network
        return "MAC privado (aleatório)"
    if _oui is None:
        _oui = {}
        prefix = Path(os.environ.get("PREFIX", "/usr"))
        for f in (prefix / "share/nmap/nmap-mac-prefixes", Path("/usr/share/nmap/nmap-mac-prefixes")):
            try:
                for line in f.read_text(errors="ignore").splitlines():
                    if line and not line.startswith("#"):
                        k, _, v = line.partition(" ")
                        _oui[k.upper()] = v.strip()
                break
            except OSError:
                continue
    return _oui.get(mac.replace(":", "")[:6].upper(), "")


def arp_table() -> dict:
    """ip -> mac for neighbours the phone has talked to (flags 0x2 = complete). Readable without root."""
    out = {}
    try:
        for line in Path("/proc/net/arp").read_text().splitlines()[1:]:
            parts = line.split()
            if len(parts) >= 4 and parts[2] == "0x2" and parts[3] != "00:00:00:00:00:00":
                out[parts[0]] = parts[3].lower()
    except OSError:
        pass
    return out


# ---------------------------------------------------------------- running a scan
def _parse(xml_text: str) -> list:
    hosts = []
    for h in ET.fromstring(xml_text).findall("host"):
        st = h.find("status")
        if st is None or st.get("state") != "up":
            continue
        ip = next((a.get("addr") for a in h.findall("address") if a.get("addrtype") == "ipv4"), None)
        if not ip:
            continue
        name = next((n.get("name") for n in h.findall("hostnames/hostname")), "")
        ports = []
        for p in h.findall("ports/port"):
            if p.find("state") is not None and p.find("state").get("state") == "open":
                svc = p.find("service")
                ports.append({"port": int(p.get("portid")), "proto": p.get("protocol"),
                              "service": svc.get("name", "") if svc is not None else "",
                              "product": " ".join(filter(None, [svc.get("product"), svc.get("version")])) if svc is not None else ""})
        hosts.append({"ip": ip, "hostname": name[:120], "ports": ports, "has_ports": h.find("ports") is not None})
    return hosts


def _run(job_id: int, profile: str, target: str, ports: str, extra, notify):
    flags, timeout, _, _ = PROFILES[profile]
    cmd = [NMAP, "-oX", "-", "--no-stylesheet", *COMMON, *flags]
    if profile == "ports":
        cmd += ["-p", ports]
    cmd += ["--", target]
    status, error, found = "done", None, []
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        if res.returncode != 0 and not res.stdout.strip():
            raise RuntimeError((res.stderr or "nmap failed").strip()[:200])
        found = _parse(res.stdout)
    except subprocess.TimeoutExpired:
        status, error = "error", f"scan stopped after {timeout} s"
    except Exception as e:
        status, error = "error", str(e)[:200]
    new = []
    if status == "done":
        new = _store(target, profile, found, notify)
    now = int(time.time())
    with _con() as con:
        con.execute("UPDATE net_scans SET finished = ?, status = ?, hosts_up = ?, error = ? WHERE id = ?",
                    (now, status, len(found), error, job_id))
    with _lock:
        if _job.get("id") == job_id:
            _job.update(status=status, error=error, finished=now, new=new, hosts=hosts_list())


def _store(target: str, profile: str, found: list, notify) -> list:
    """Merge a scan into the inventory. Returns the IPs seen for the first time (after a first baseline scan)."""
    now = int(time.time())
    net = ipaddress.ip_network(target, strict=False)
    arp = arp_table()
    seen = {h["ip"]: h for h in found}
    for ip, mac in arp.items():   # devices that answered ARP while we probed them, even with every port closed
        if ipaddress.ip_address(ip) in net and ip not in seen:
            seen[ip] = {"ip": ip, "hostname": "", "ports": [], "has_ports": False}
    new = []
    with _con() as con:
        baseline = con.execute("SELECT count(*) FROM net_hosts").fetchone()[0] > 0
        for ip, h in seen.items():
            mac = arp.get(ip, "")
            row = con.execute("SELECT mac, hostname, ports FROM net_hosts WHERE ip = ?", (ip,)).fetchone()
            ports = json.dumps(h["ports"]) if h["has_ports"] else (row[2] if row else "[]")
            if row:
                con.execute("UPDATE net_hosts SET mac = ?, vendor = ?, hostname = ?, ports = ?, online = 1, last_seen = ? WHERE ip = ?",
                            (mac or row[0], vendor(mac or row[0] or ""), h["hostname"] or row[1] or "", ports, now, ip))
            else:
                con.execute("INSERT INTO net_hosts (ip, mac, vendor, hostname, ports, online, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
                            (ip, mac, vendor(mac), h["hostname"], ports, now, now))
                new.append(ip)
        if profile in ("discover", "quick"):   # a sweep of the network: whoever did not answer is offline now
            for (ip,) in con.execute("SELECT ip FROM net_hosts WHERE online = 1").fetchall():
                if ipaddress.ip_address(ip) in net and ip not in seen:
                    con.execute("UPDATE net_hosts SET online = 0 WHERE ip = ?", (ip,))
    if baseline and notify:
        for ip in new[:5]:
            try:
                notify(ip, arp.get(ip, ""), vendor(arp.get(ip, "")), seen[ip]["hostname"])
            except Exception:
                pass
    return new if baseline else []


def start(profile: str, target: str = "", ports: str = "", extra=(), notify=None) -> dict:
    global _last_start
    if not NMAP:
        raise RuntimeError("nmap is not installed (pkg install nmap)")
    if profile not in PROFILES:
        raise ValueError("unknown profile: " + ", ".join(PROFILES))
    _, _, max_addr, single = PROFILES[profile]
    target = check_target(target or str(local_network()), extra, max_addr)
    if single and "/" in target:
        raise ValueError("this profile scans one device: give a single IP")
    ports = check_ports(ports) if profile == "ports" else ""
    with _lock:
        if _job.get("status") == "running":
            raise RuntimeError("a scan is already running")
        wait = MIN_GAP - (time.time() - _last_start)
        if wait > 0:
            raise RuntimeError(f"wait {int(wait) + 1} s before the next scan")
        _last_start = time.time()
        with _con() as con:
            job_id = con.execute("INSERT INTO net_scans (profile, target, started, status) VALUES (?, ?, ?, 'running')",
                                 (profile, target, int(time.time()))).lastrowid
        _job.clear()
        _job.update(id=job_id, profile=profile, target=target, status="running", started=int(time.time()), error=None, new=[])
        out = dict(_job)
    threading.Thread(target=_run, args=(job_id, profile, target, ports, extra, notify), daemon=True, name="nmap").start()
    return out


def status(job_id: int = 0) -> dict:
    with _lock:
        if _job and (not job_id or _job.get("id") == job_id):
            return dict(_job)
    with _con() as con:
        r = con.execute("SELECT id, profile, target, started, finished, status, hosts_up, error FROM net_scans WHERE id = ?", (job_id,)).fetchone()
    if not r:
        raise FileNotFoundError
    return dict(zip(("id", "profile", "target", "started", "finished", "status", "hosts_up", "error"), r), new=[])


# ---------------------------------------------------------------- reading the inventory
def hosts_list() -> list:
    with _con() as con:
        rows = con.execute("SELECT ip, mac, vendor, hostname, label, ports, online, first_seen, last_seen FROM net_hosts").fetchall()
    out = [{"ip": r[0], "mac": r[1] or "", "vendor": r[2] or "", "hostname": r[3] or "", "label": r[4] or "",
            "ports": json.loads(r[5] or "[]"), "online": bool(r[6]), "first_seen": r[7], "last_seen": r[8]} for r in rows]
    out.sort(key=lambda h: ipaddress.ip_address(h["ip"]))
    return out


def history(limit: int = 15) -> list:
    with _con() as con:
        rows = con.execute("SELECT id, profile, target, started, finished, status, hosts_up FROM net_scans ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    return [dict(zip(("id", "profile", "target", "started", "finished", "status", "hosts_up"), r)) for r in rows]


def set_label(ip: str, label: str):
    ipaddress.ip_address(ip)
    label = re.sub(r"[\x00-\x1f<>]", "", label or "").strip()[:60]
    with _con() as con:
        if not con.execute("UPDATE net_hosts SET label = ? WHERE ip = ?", (label, ip)).rowcount:
            raise FileNotFoundError
