#!/usr/bin/env bash
# Live progress bar for the free-space overwrite (/sdcard/.wipefill) on adb devices.
# Usage: wipe_status.sh [serial ...]   (default: all USB adb devices)
# Ctrl+C to quit. Does not change anything on the phones.

serials=("$@")
if [ ${#serials[@]} -eq 0 ]; then
  mapfile -t serials < <(adb devices | awk 'NR>1 && $2=="device" && $1 !~ /:/ {print $1}')
fi

to_kb() { # "10.5G" / "512M" / "123K" / plain number (KB) -> KB
  awk -v v="$1" 'BEGIN{u=substr(v,length(v)); n=v+0
    if(u=="G")n*=1048576; else if(u=="M")n*=1024; else if(u=="T")n*=1073741824
    printf "%d", n}'
}

bar() { # pct width
  local p=$1 w=$2 f=$(( $1 * $2 / 100 ))
  printf '['; printf '%*s' "$f" '' | tr ' ' '#'; printf '%*s' $((w-f)) '' | tr ' ' '-'; printf ']'
}

declare -A prev_kb prev_t
while true; do
  out=""
  for s in "${serials[@]}"; do
    info=$(adb -s "$s" shell '
      m=$(getprop ro.product.model)
      if [ -f /data/local/tmp/wipe.done ]; then echo "$m DONE"; exit; fi
      w=$(du -s /sdcard/.wipefill 2>/dev/null | cut -f1)
      f=$(df /sdcard | grep -v "^Filesystem" | sed -n "\$p" | tr -s " " | cut -d" " -f4)
      echo "$m ${w:-0} $f"' 2>/dev/null | tr -d '\r')
    read -r model a b <<<"$info"
    if [ -z "$model" ]; then
      out+=$(printf '%-12s %-10s disconnected' "$s" "?")$'\n'; continue
    fi
    if [ "$a" = DONE ]; then
      out+=$(printf '%-12s %-10s %s 100%%  done, filler deleted' "$s" "$model" "$(bar 100 30)")$'\n'; continue
    fi
    written=$a; free=$(to_kb "$b"); total=$((written + free))
    pct=$(( total > 0 ? written * 100 / total : 0 ))
    now=$(date +%s); speed=""; eta=""
    if [ -n "${prev_kb[$s]}" ] && [ $((now - prev_t[$s])) -gt 0 ]; then
      rate=$(( (written - prev_kb[$s]) / (now - prev_t[$s]) ))   # KB/s
      if [ "$rate" -gt 0 ]; then
        speed=$(awk -v r="$rate" 'BEGIN{printf "%.1f MB/s", r/1024}')
        e=$(( free / rate )); eta=$(printf 'ETA %dh%02dm' $((e/3600)) $((e%3600/60)))
      fi
    fi
    prev_kb[$s]=$written; prev_t[$s]=$now
    out+=$(printf '%-12s %-10s %s %3d%%  %s / %s  %s %s' "$s" "$model" "$(bar "$pct" 30)" "$pct" \
      "$(awk -v k="$written" 'BEGIN{printf "%.1fG", k/1048576}')" \
      "$(awk -v k="$total" 'BEGIN{printf "%.1fG", k/1048576}')" "$speed" "$eta")$'\n'
  done
  clear; echo "Free-space overwrite  $(date +%H:%M:%S)   (Ctrl+C to quit)"; echo; printf '%s' "$out"
  sleep 10
done
