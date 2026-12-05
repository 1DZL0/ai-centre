#!/bin/bash
# Stops and removes the AI Centre background server and the 3-hourly collection run. The project folder is untouched.
U="gui/$(id -u)"
for j in server crawl; do launchctl bootout "$U/com.aicentre.$j" 2>/dev/null; rm -f "$HOME/Library/LaunchAgents/com.aicentre.$j.plist"; done
echo "Removed."
