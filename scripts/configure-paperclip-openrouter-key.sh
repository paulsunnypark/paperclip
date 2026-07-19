#!/usr/bin/env bash
set -euo pipefail

LABEL="${PAPERCLIP_LAUNCHD_LABEL:-com.${USER:-local}.paperclip}"
INSTANCE_ROOT="${PAPERCLIP_INSTANCE_ROOT:-$HOME/.paperclip/instances/default}"
SECRETS_DIR="$INSTANCE_ROOT/secrets"
SERVICE_ENV_FILE="$SECRETS_DIR/service.env"
DOMAIN="gui/$(id -u)"

if [[ ! -t 0 ]]; then
  echo "Run this script in an interactive terminal so the key is not exposed." >&2
  exit 1
fi

printf "OpenRouter API key (input is hidden): "
IFS= read -r -s OPENROUTER_KEY
printf "\n"

if [[ -z "$OPENROUTER_KEY" ]]; then
  echo "No key entered. Nothing changed." >&2
  exit 1
fi
if [[ "$OPENROUTER_KEY" == *$'\n'* || "$OPENROUTER_KEY" == *$'\r'* ]]; then
  echo "The key must be a single line." >&2
  exit 1
fi

umask 077
mkdir -p "$SECRETS_DIR"
TEMP_FILE="$(mktemp "$SECRETS_DIR/service.env.XXXXXX")"
if [[ -f "$SERVICE_ENV_FILE" ]]; then
  awk '!/^OPENROUTER_API_KEY=/' "$SERVICE_ENV_FILE" > "$TEMP_FILE"
fi
printf 'OPENROUTER_API_KEY=%q\n' "$OPENROUTER_KEY" >> "$TEMP_FILE"
chmod 600 "$TEMP_FILE"
mv "$TEMP_FILE" "$SERVICE_ENV_FILE"

if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
  launchctl kickstart -k "$DOMAIN/$LABEL"
  echo "OpenRouter key stored securely. Paperclip service restarted."
else
  echo "OpenRouter key stored securely. Install or start Paperclip to apply it."
fi
