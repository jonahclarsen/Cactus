#!/bin/zsh
set -eu
label="com.haligonian.cactus"
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$label.plist"
echo "Removed the Cactus LaunchAgent"
