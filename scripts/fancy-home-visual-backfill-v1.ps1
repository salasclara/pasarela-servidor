[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateRange(0, 2000)]
  [int]$OpeningCents
)

$ErrorActionPreference = 'Stop'
$sourcePath = Join-Path $PSScriptRoot 'fancy-home-visual-backfill-v1.js'
if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) {
  throw 'No encuentro el runner JavaScript junto a este archivo.'
}
$sourceBase64 = [Convert]::ToBase64String([System.IO.File]::ReadAllBytes($sourcePath))

$remote = @'
set -euo pipefail
tmp=/tmp/fancy-home-visual-backfill-v1.js
trap 'rm -f "$tmp"' EXIT
printf '%s' '__FANCY_SCRIPT_BASE64__' | base64 -d > "$tmp"

runtime_root="${RAILWAY_PROJECT_DIR:-$(pwd)}"
if [ ! -d "$runtime_root/src/services" ] && [ -d /app/src/services ]; then
  runtime_root=/app
fi
if [ ! -d "$runtime_root/src/services" ] || [ ! -d "$runtime_root/node_modules" ]; then
  echo '{"status":"RUNTIME_ROOT_NOT_FOUND"}'
  exit 2
fi
export FANCY_HOME_RUNTIME_ROOT="$runtime_root"
export NODE_PATH="$runtime_root/node_modules${NODE_PATH:+:$NODE_PATH}"
export TIKTOK_MCP_DATABASE_URL="${TIKTOK_MCP_DATABASE_URL:-${DATABASE_URL:-}}"

if [ -z "${FANCY_EDITORIAL_GITHUB_TOKEN:-}" ]; then
  if [ ! -r /dev/tty ]; then
    echo '{"status":"PRIVATE_REVIEW_TOKEN_REQUIRED"}'
    exit 2
  fi
  IFS= read -r -s -p 'GitHub Fine-grained token (Fancy repo contents access): ' FANCY_EDITORIAL_GITHUB_TOKEN </dev/tty
  printf '\n' >/dev/tty
  export FANCY_EDITORIAL_GITHUB_TOKEN
fi

export FANCY_HOME_VISUAL_BACKFILL_ENABLED=yes
export FANCY_HOME_AI_VISUAL_ENABLED=yes
export FANCY_HOME_SAVE_REVIEW=yes
export FANCY_HOME_PRODUCTION_BUDGET_ENABLED=yes
export FANCY_HOME_BUDGET_MONTH=2026-12
export FANCY_HOME_MONTHLY_BUDGET_CENTS=2000
export FANCY_HOME_PACKAGE_RESERVE_CENTS=300
export FANCY_HOME_MONTH_OPENING_CENTS=__OPENING_CENTS__
export FANCY_HOME_VISUAL_SLUG=organizar-cajones-cocina-sin-comprar

node "$tmp"
'@

$remote = $remote.Replace('__FANCY_SCRIPT_BASE64__', $sourceBase64)
$remote = $remote.Replace('__OPENING_CENTS__', [string]$OpeningCents)

& railway ssh --project 4b1788ef-2d35-4a5e-9c66-62f51abfbedd --environment df88c3b5-3367-449c-afd4-eccd404c0e9b --service 99663857-b75e-4cc9-b9aa-1932805e763b -- bash -lc $remote
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}
