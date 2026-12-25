#!/data/data/com.termux/files/usr/bin/bash
# Run in Termux (or: ssh <phone> 'bash -s' < termux/install_tamagosh.sh after copying tamagosh.py to ~/tamagosh/).
# Installs Tamagosh: ~/tamagosh/tamagosh.py, the `tamagosh` command in ~/.local/bin, and Termux:API for the battery.
set -euo pipefail
mkdir -p ~/tamagosh ~/.local/bin
[ -f ~/tamagosh/tamagosh.py ] || { echo "copy tamagosh.py to ~/tamagosh/ first" >&2; exit 1; }
command -v python >/dev/null || pkg install -y python
command -v termux-battery-status >/dev/null || pkg install -y termux-api
cat > ~/.local/bin/tamagosh <<'EOS'
#!/data/data/com.termux/files/usr/bin/bash
exec python ~/tamagosh/tamagosh.py --idle 3 --min 50 "$@"
EOS
chmod +x ~/.local/bin/tamagosh
grep -q '.local/bin' ~/.bashrc || echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc
echo "Installed. Run: tamagosh"
