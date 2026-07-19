#!/usr/bin/env bash
set -euo pipefail

LABEL="${PAPERCLIP_LAUNCHD_LABEL:-com.${USER:-local}.paperclip}"
PLIST_PATH="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"

launchctl bootout "$DOMAIN/$LABEL" >/dev/null 2>&1 || true
rm -f "$PLIST_PATH"

echo "Unloaded $LABEL"
