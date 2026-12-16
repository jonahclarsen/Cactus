#!/bin/zsh
# Build Cactus, install it to ~/Applications and keep it running with a
# per-user LaunchAgent that restarts it whenever it exits. Re-run after changes.
set -eu

label="com.haligonian.cactus"
repo_dir="${0:A:h:h}"
app_path="$HOME/Applications/Cactus.app"
agent_path="$HOME/Library/LaunchAgents/$label.plist"
log_dir="$HOME/Library/Logs/Cactus"
domain="gui/$(id -u)"

cd "$repo_dir"
if [[ "${1:-}" != "--no-build" ]]; then
  pnpm run build
fi
built="$repo_dir/release/mac-arm64/Cactus.app"
[[ -d "$built" ]] || built="$repo_dir/release/mac/Cactus.app"
[[ -d "$built" ]] || { echo "No built Cactus.app in release/" >&2; exit 1; }

launchctl bootout "$domain/$label" 2>/dev/null || true
mkdir -p "$HOME/Applications" "${agent_path:h}" "$log_dir"
rm -rf "$app_path"
/usr/bin/ditto "$built" "$app_path"

# Leave only one copy to open.
rm -rf "$repo_dir"/release/Cactus.app "$repo_dir"/release/mac*/Cactus.app /Applications/Cactus.app

cat > "$agent_path" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$label</string>
  <key>ProgramArguments</key>
  <array>
    <string>$app_path/Contents/MacOS/Cactus</string>
  </array>
  <key>AssociatedBundleIdentifiers</key>
  <array>
    <string>$label</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>CACTUS_LAUNCH_AGENT</key>
    <string>1</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
  <key>StandardOutPath</key>
  <string>$log_dir/stdout.log</string>
  <key>StandardErrorPath</key>
  <string>$log_dir/stderr.log</string>
</dict>
</plist>
PLIST
plutil -lint "$agent_path" >/dev/null
chmod 600 "$agent_path"

launchctl bootstrap "$domain" "$agent_path"
launchctl enable "$domain/$label"
launchctl kickstart -k "$domain/$label"
echo "Cactus installed to $app_path and kept running by launchd"
