#!/usr/bin/env bash
set -euo pipefail

INSTANCE_ROOT="${PAPERCLIP_INSTANCE_ROOT:-$HOME/.paperclip/instances/default}"
SECRETS_DIR="$INSTANCE_ROOT/secrets"
SERVICE_ENV_FILE="$SECRETS_DIR/service.env"

umask 077
mkdir -p "$SECRETS_DIR"
TEMP_FILE="$(mktemp "$SECRETS_DIR/service.env.XXXXXX")"
trap 'rm -f "$TEMP_FILE"' EXIT

if [[ -f "$SERVICE_ENV_FILE" ]]; then
  cp "$SERVICE_ENV_FILE" "$TEMP_FILE"
fi

if ! grep -q '^PAPERCLIP_AGENT_JWT_SECRET=' "$TEMP_FILE"; then
  if ! command -v openssl >/dev/null 2>&1; then
    echo "Paperclip service cannot generate PAPERCLIP_AGENT_JWT_SECRET: openssl is missing." >&2
    exit 1
  fi
  printf 'PAPERCLIP_AGENT_JWT_SECRET=%q\n' "$(openssl rand -base64 48)" >> "$TEMP_FILE"
fi

chmod 600 "$TEMP_FILE"
mv "$TEMP_FILE" "$SERVICE_ENV_FILE"
trap - EXIT
