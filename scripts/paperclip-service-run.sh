#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="${PAPERCLIP_REPO_ROOT:-$(cd "$SCRIPT_DIR/.." && pwd)}"
PNPM_BIN="${PAPERCLIP_PNPM_BIN:-$(command -v pnpm || true)}"
TAILSCALE_BIN="${PAPERCLIP_TAILSCALE_BIN:-$(command -v tailscale || true)}"
INSTANCE_ROOT="${PAPERCLIP_INSTANCE_ROOT:-$HOME/.paperclip/instances/default}"
LOG_DIR="$INSTANCE_ROOT/logs"

export PATH="$HOME/.opencode/bin:$HOME/.npm-global/bin:/opt/homebrew/bin:/opt/homebrew/opt/node@22/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"

mkdir -p "$LOG_DIR"

if [[ -z "$PNPM_BIN" || ! -x "$PNPM_BIN" ]]; then
  echo "Paperclip service cannot find pnpm. Set PAPERCLIP_PNPM_BIN." >&2
  exit 1
fi

# Keep dotenv credentials private and ensure the agent bearer-token signer has
# a persistent secret before the service starts.
if [[ -f "$REPO_ROOT/.env" ]]; then
  chmod 600 "$REPO_ROOT/.env"
fi
"$SCRIPT_DIR/ensure-paperclip-service-secrets.sh"

# Optional local secrets for the service process (including OPENROUTER_API_KEY).
SERVICE_ENV_FILE="$INSTANCE_ROOT/secrets/service.env"
if [[ -f "$SERVICE_ENV_FILE" ]]; then
  chmod 600 "$SERVICE_ENV_FILE"
  set -a
  # shellcheck disable=SC1090
  source "$SERVICE_ENV_FILE"
  set +a
fi

TAILSCALE_IP="${PAPERCLIP_TAILSCALE_IP:-}"
if [[ -z "$TAILSCALE_IP" && -n "$TAILSCALE_BIN" && -x "$TAILSCALE_BIN" ]]; then
  TAILSCALE_IP="$("$TAILSCALE_BIN" ip -4 2>/dev/null | head -n 1 || true)"
fi
PUBLIC_HOST="${TAILSCALE_IP:-127.0.0.1}"
DEFAULT_ALLOWED_HOSTNAMES="127.0.0.1,localhost"
if [[ -n "$TAILSCALE_IP" ]]; then
  DEFAULT_ALLOWED_HOSTNAMES="$TAILSCALE_IP,$DEFAULT_ALLOWED_HOSTNAMES"
fi

export PAPERCLIP_ALLOWED_HOSTNAMES="${PAPERCLIP_ALLOWED_HOSTNAMES:-$DEFAULT_ALLOWED_HOSTNAMES}"
export PAPERCLIP_PUBLIC_URL="${PAPERCLIP_PUBLIC_URL:-http://${PUBLIC_HOST}:3100}"
export PAPERCLIP_AUTH_PUBLIC_BASE_URL="${PAPERCLIP_AUTH_PUBLIC_BASE_URL:-http://${PUBLIC_HOST}:3100}"
export BETTER_AUTH_URL="${BETTER_AUTH_URL:-http://${PUBLIC_HOST}:3100}"
export BETTER_AUTH_BASE_URL="${BETTER_AUTH_BASE_URL:-http://${PUBLIC_HOST}:3100}"
export VITE_PAPERCLIP_PORTAL_URL="${VITE_PAPERCLIP_PORTAL_URL:-http://${PUBLIC_HOST}:8080}"
export VITE_HAHA_HOMEPAGE_URL="${VITE_HAHA_HOMEPAGE_URL:-http://${PUBLIC_HOST}:80}"
if [[ -n "${PAPERCLIP_VOICE_URL:-}" ]]; then
  export VITE_HAHA_VOICE_URL="${VITE_HAHA_VOICE_URL:-$PAPERCLIP_VOICE_URL}"
fi

cd "$REPO_ROOT"

exec "$PNPM_BIN" dev:once -- --bind lan
