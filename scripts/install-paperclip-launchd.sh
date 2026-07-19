#!/usr/bin/env bash
set -euo pipefail

LABEL="${PAPERCLIP_LAUNCHD_LABEL:-com.${USER:-local}.paperclip}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="${PAPERCLIP_REPO_ROOT:-$(cd "$SCRIPT_DIR/.." && pwd)}"
RUNNER="$REPO_ROOT/scripts/paperclip-service-run.sh"
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST_PATH="$PLIST_DIR/$LABEL.plist"
INSTANCE_ROOT="${PAPERCLIP_INSTANCE_ROOT:-$HOME/.paperclip/instances/default}"
LOG_DIR="$INSTANCE_ROOT/logs"
DOMAIN="gui/$(id -u)"
PNPM_BIN="${PAPERCLIP_PNPM_BIN:-$(command -v pnpm || true)}"

if [[ -z "$PNPM_BIN" || ! -x "$PNPM_BIN" ]]; then
  echo "Cannot find pnpm. Set PAPERCLIP_PNPM_BIN." >&2
  exit 1
fi

mkdir -p "$PLIST_DIR" "$LOG_DIR"

if [[ ! -x "$RUNNER" ]]; then
  chmod 755 "$RUNNER"
fi

cd "$REPO_ROOT"
"$PNPM_BIN" dev:stop >/dev/null 2>&1 || true

launchctl bootout "$DOMAIN/$LABEL" >/dev/null 2>&1 || true

cat > "$PLIST_PATH" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$RUNNER</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$REPO_ROOT</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/launchd.out.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/launchd.err.log</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$HOME/.opencode/bin:$HOME/.npm-global/bin:/opt/homebrew/bin:/opt/homebrew/opt/node@22/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
</dict>
</plist>
PLIST

chmod 644 "$PLIST_PATH"
launchctl bootstrap "$DOMAIN" "$PLIST_PATH"
launchctl enable "$DOMAIN/$LABEL"
launchctl kickstart -k "$DOMAIN/$LABEL"

echo "Loaded $LABEL from $PLIST_PATH"
