"""Phone telemetry for the Drive "SITREP" panel (Termux, no root).

Android 8+ blocks /proc/stat, /proc/loadavg and /proc/uptime for apps, so:
  - CPU "load" = average of current / max clock over all cores (sysfs cpufreq): how hard the phone is working.
  - Server CPU % = exact CPU time of this Termux user's own processes (/proc/<pid>/stat), between two samples,
    as a share of the whole phone (all cores).
  - Memory and swap from /proc/meminfo (allowed).
  - Temperatures from thermal zones, battery from /sys/class/power_supply/battery.
  - Services from termux-services (`sv status`), nginx and the Drive itself by process.
Results are cached for 2 s, so several open tabs do not multiply the work.
"""
import glob
import os
import subprocess
import threading
import time

CLK_TCK = os.sysconf("SC_CLK_TCK")
CORES = os.cpu_count() or 1
UID = os.getuid()
SVDIR = os.environ.get("SVDIR", os.path.join(os.environ.get("PREFIX", "/usr"), "var/service"))
SERVICES = ["sshd", "crond"]

_lock = threading.Lock()
_cache: dict = {"t": 0.0, "data": None}
_prev: dict = {"t": 0.0, "ticks": {}}   # pid -> cpu ticks at the previous sample


def _read(path: str, default: str = "") -> str:
    try:
        with open(path) as f:
            return f.read().strip()
    except OSError:
        return default


def _int(path: str, default: int = 0) -> int:
    try:
        return int(_read(path))
    except ValueError:
        return default


def cpu_freq() -> dict:
    cores = []
    for c in range(CORES):
        base = f"/sys/devices/system/cpu/cpu{c}/cpufreq/"
        cur, mx = _int(base + "scaling_cur_freq"), _int(base + "cpuinfo_max_freq")
        online = _read(f"/sys/devices/system/cpu/cpu{c}/online", "1") == "1"
        cores.append({"cur_mhz": cur // 1000, "max_mhz": mx // 1000, "online": online and cur > 0})
    active = [c for c in cores if c["online"] and c["max_mhz"]]
    load = sum(c["cur_mhz"] / c["max_mhz"] for c in active) / len(active) * 100 if active else 0
    return {"cores": cores, "load_pct": round(load, 1)}


def processes() -> tuple[list, float]:
    """Own processes with CPU % (delta since the last sample) and RSS."""
    now = time.monotonic()
    ticks, procs = {}, []
    for stat in glob.glob("/proc/[0-9]*/stat"):
        pid = int(stat.split("/")[2])
        try:
            if os.stat(stat).st_uid != UID:
                continue
            raw = _read(stat)
            name = raw[raw.index("(") + 1: raw.rindex(")")]
            fields = raw[raw.rindex(")") + 2:].split()
            t = int(fields[11]) + int(fields[12])          # utime + stime
            rss_kb = int(fields[21]) * 4                    # pages -> kB
        except (OSError, ValueError, IndexError):
            continue
        ticks[pid] = t
        procs.append({"pid": pid, "name": name, "ticks": t, "rss_mb": round(rss_kb / 1024, 1)})
    dt = now - _prev["t"] if _prev["t"] else 0
    total = 0.0
    for p in procs:
        before = _prev["ticks"].get(p["pid"])
        pct = ((p["ticks"] - before) / CLK_TCK / dt * 100 / CORES) if dt and before is not None else 0.0
        p["cpu_pct"] = round(max(pct, 0.0), 1)
        total += p["cpu_pct"]
        del p["ticks"]
    _prev.update(t=now, ticks=ticks)
    procs.sort(key=lambda p: (p["cpu_pct"], p["rss_mb"]), reverse=True)
    return procs, round(total, 1)


def memory() -> dict:
    info = {}
    for line in _read("/proc/meminfo").splitlines():
        k, _, v = line.partition(":")
        info[k] = int(v.split()[0]) if v.split() else 0
    total = info.get("MemTotal", 0)
    # Same "used" as htop. Old kernels (this phone: 3.10) have no MemAvailable: then buffers and page cache
    # count as free, like htop does: free + buffers + cached + SReclaimable - Shmem.
    cache = info.get("Cached", 0) + info.get("SReclaimable", 0) - info.get("Shmem", 0)
    avail = info.get("MemAvailable", info.get("MemFree", 0) + info.get("Buffers", 0) + cache)
    avail = max(0, min(avail, total))
    st, sf = info.get("SwapTotal", 0), info.get("SwapFree", 0)
    return {"total_mb": total // 1024, "used_mb": (total - avail) // 1024, "available_mb": avail // 1024,
            "swap_total_mb": st // 1024, "swap_used_mb": (st - sf) // 1024}


def temperatures() -> dict:
    cpu, board = [], None
    for z in glob.glob("/sys/class/thermal/thermal_zone*/"):
        kind, v = _read(z + "type"), _int(z + "temp", -1)
        if v < 0:
            continue
        c = v / 1000 if v > 1000 else float(v)              # some zones report m°C, others °C
        if kind.startswith("tsens"):
            cpu.append(c)
        elif kind == "xo_therm":
            board = c
    return {"cpu_c": round(max(cpu), 1) if cpu else None, "board_c": board}


def battery() -> dict:
    b = "/sys/class/power_supply/battery/"
    temp = _int(b + "temp", -1)
    return {"pct": _int(b + "capacity", -1), "status": _read(b + "status", "Unknown"),
            "temp_c": temp / 10 if temp >= 0 else None}


_svc: dict = {"t": 0.0, "data": None}


def services() -> list:
    """Service status costs two subprocesses (~100 ms on the phone): refreshed at most every 15 s."""
    now = time.monotonic()
    if _svc["data"] is None or now - _svc["t"] > 15:
        _svc.update(t=now, data=_services())
    drive = {"name": "drive", "up": True, "uptime_s": int(now - START)}
    return [s for s in _svc["data"] if s["name"] != "drive"] + [drive]


def _services() -> list:
    out = []
    env = dict(os.environ, SVDIR=SVDIR)
    try:
        res = subprocess.run(["sv", "status", *SERVICES], capture_output=True, text=True, timeout=3, env=env)
        lines = res.stdout.splitlines()
    except (OSError, subprocess.TimeoutExpired):
        lines = []
    for name, line in zip(SERVICES, lines + [""] * len(SERVICES)):
        up = line.startswith("run:")
        secs = 0
        if up:
            try:
                secs = int(line.split(")")[1].split("s")[0].strip())
            except (IndexError, ValueError):
                pass
        out.append({"name": name, "up": up, "uptime_s": secs})
    nginx = subprocess.run(["pgrep", "-f", "nginx: master"], capture_output=True).returncode == 0
    out.insert(1, {"name": "nginx", "up": nginx, "uptime_s": None})
    out.append({"name": "drive", "up": True, "uptime_s": int(time.monotonic() - START)})
    return out


START = time.monotonic()


def snapshot() -> dict:
    with _lock:
        if _cache["data"] and time.monotonic() - _cache["t"] < 2:
            return _cache["data"]
        procs, server_cpu = processes()
        data = {
            "time": int(time.time()),
            "cpu": {**cpu_freq(), "server_pct": server_cpu},
            "memory": memory(),
            "temperature": temperatures(),
            "battery": battery(),
            "services": services(),
            "top": procs[:6],
        }
        _cache.update(t=time.monotonic(), data=data)
        return data
