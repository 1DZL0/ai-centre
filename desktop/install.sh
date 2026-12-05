#!/bin/bash
# Sets AI Centre up to run by itself on this Mac: a small local web server that is always on, and a collection run
# every 3 hours. Run it once from Terminal:  bash desktop/install.sh
# Undo it with:  bash desktop/uninstall.sh
set -euo pipefail
P="$(cd "$(dirname "$0")/.." && pwd)"
A="$HOME/Library/LaunchAgents"; L="$HOME/Library/Logs"; U="gui/$(id -u)"
UV="$(command -v uv || true)"
[ -n "$UV" ] || { echo "uv is not installed. Install it first: brew install uv"; exit 1; }
mkdir -p "$A" "$L"

cat > "$A/com.aicentre.server.plist" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.aicentre.server</string>
  <key>ProgramArguments</key><array><string>$UV</string><string>run</string><string>-q</string><string>--no-project</string><string>--python</string><string>3.12</string><string>python</string><string>-m</string><string>http.server</string><string>-d</string><string>site</string><string>8765</string><string>--bind</string><string>127.0.0.1</string></array>
  <key>WorkingDirectory</key><string>$P</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$(dirname "$UV"):/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>/dev/null</string><key>StandardErrorPath</key><string>$L/aicentre-server.log</string>
</dict></plist>
PL

cat > "$A/com.aicentre.crawl.plist" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.aicentre.crawl</string>
  <key>ProgramArguments</key><array><string>$UV</string><string>run</string><string>-q</string><string>--no-project</string><string>--python</string><string>3.12</string><string>--with-requirements</string><string>requirements.txt</string><string>python</string><string>crawl.py</string></array>
  <key>WorkingDirectory</key><string>$P</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$(dirname "$UV"):/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/><key>StartInterval</key><integer>10800</integer>
  <key>ProcessType</key><string>Background</string><key>LowPriorityIO</key><true/>
  <key>StandardOutPath</key><string>$L/aicentre-crawl.log</string><key>StandardErrorPath</key><string>$L/aicentre-crawl.log</string>
</dict></plist>
PL

# Free the port if a server started by hand is still on it, then (re)load both jobs.
pkill -f "http.server -d site 8765" 2>/dev/null || true
for j in server crawl; do launchctl bootout "$U/com.aicentre.$j" 2>/dev/null || true; launchctl bootstrap "$U" "$A/com.aicentre.$j.plist"; done
sleep 8
if curl -fs -o /dev/null http://127.0.0.1:8765/wall.html; then echo "Server is up: http://127.0.0.1:8765/wall.html"
else echo "The server did not start. macOS may be blocking it from the Documents folder: see $L/aicentre-server.log"; fi
echo "A collection run has started and repeats every 3 hours while the Mac is awake. Log: $L/aicentre-crawl.log"
