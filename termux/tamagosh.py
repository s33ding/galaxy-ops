#!/usr/bin/env python3
"""Tamagosh: a tiny ASCII pet for the Termux screen. Standard library only.

The pet shows up when the phone is idle (no key pressed in Termux for --idle seconds) and the battery is above
--min percent. Any key hides it again. Mood comes from the battery (termux-battery-status, Termux:API):
  charging -> sleeping, above --min -> happy, 30..--min -> neutral, below 30 -> tired.
Run:   python tamagosh.py            (q or Ctrl-C quits)
Test:  python tamagosh.py --once     (print the pet once for the current battery and exit)
"""
import argparse
import json
import select
import subprocess
import sys
import termios
import time
import tty

FACES = {
    "happy":   ["  /\\_/\\  ", " ( ^.^ ) ", "  > ~ <  ", " (  ♥  ) "],
    "neutral": ["  /\\_/\\  ", " ( o.o ) ", "  > - <  ", " (     ) "],
    "tired":   ["  /\\_/\\  ", " ( -.- ) ", "  > _ <  ", " (  z  ) "],
    "sleep":   ["  /\\_/\\  ", " ( u.u ) ", "  > _ <  ", " (zZz  ) "],
}


def battery():
    """(percent, charging) from Termux:API; (None, False) when it is not available."""
    try:
        out = subprocess.run(["termux-battery-status"], capture_output=True, text=True, timeout=20).stdout
        data = json.loads(out)
        return int(data["percentage"]), data.get("status") == "CHARGING"
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        return None, False


def mood(pct, charging, minimum):
    if pct is None:
        return "neutral"
    if charging:
        return "sleep"
    if pct > minimum:
        return "happy"
    return "neutral" if pct >= 30 else "tired"


def draw(pct, charging, minimum, frame):
    state = mood(pct, charging, minimum)
    face = FACES[state]
    bounce = "" if (frame % 2 == 0 or state != "happy") else "\n"
    label = "?" if pct is None else f"{pct}%{' (carregando)' if charging else ''}"
    return f"\033[2J\033[H{bounce}\n" + "\n".join("    " + line for line in face) + f"\n\n    energia: {label}   [{state}]\n"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--idle", type=int, default=10, help="seconds without a key before the pet appears")
    ap.add_argument("--min", type=int, default=85, help="battery percent above which the pet is happy and shown")
    ap.add_argument("--once", action="store_true", help="print the pet once and exit")
    args = ap.parse_args()

    if args.once:
        pct, charging = battery()
        sys.stdout.write(draw(pct, charging, args.min, 0))
        return
    if not sys.stdin.isatty():
        sys.exit("run it in a terminal (or use --once)")

    fd = sys.stdin.fileno()
    old = termios.tcgetattr(fd)
    last_key, last_bat, pct, charging, frame, shown = time.monotonic(), 0.0, None, False, 0, False
    try:
        tty.setcbreak(fd)
        sys.stdout.write("\033[?25l")
        while True:
            if select.select([sys.stdin], [], [], 0.5)[0]:
                key = sys.stdin.read(1)
                last_key = time.monotonic()
                if key in ("q", "Q"):
                    break
                if shown:
                    sys.stdout.write("\033[2J\033[H")
                    shown = False
            now = time.monotonic()
            if now - last_bat > 30:   # termux-battery-status is slow: ask every 30 s
                pct, charging = battery()
                last_bat = now
            if now - last_key >= args.idle and pct is not None and pct > args.min:
                frame += 1
                sys.stdout.write(draw(pct, charging, args.min, frame))
                shown = True
            sys.stdout.flush()
    except KeyboardInterrupt:
        pass
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, old)
        sys.stdout.write("\033[?25h\033[2J\033[H")


if __name__ == "__main__":
    main()
