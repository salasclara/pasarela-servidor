[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateRange(0, 2000)]
  [int]$OpeningCents
)

$ErrorActionPreference = 'Stop'

# These flags exist only in this one-shot child process. No Railway variables are
# changed and no deployment or recurring scheduler activation is triggered.
$env:FANCY_HOME_VISUAL_BACKFILL_ENABLED = 'yes'
$env:FANCY_HOME_AI_VISUAL_ENABLED = 'yes'
$env:FANCY_HOME_SAVE_REVIEW = 'yes'
$env:FANCY_HOME_PRODUCTION_BUDGET_ENABLED = 'yes'
$env:FANCY_HOME_BUDGET_MONTH = '2026-12'
$env:FANCY_HOME_MONTHLY_BUDGET_CENTS = '2000'
$env:FANCY_HOME_PACKAGE_RESERVE_CENTS = '300'
$env:FANCY_HOME_MONTH_OPENING_CENTS = [string]$OpeningCents
$env:FANCY_HOME_VISUAL_SLUG = 'organizar-cajones-cocina-sin-comprar'

$runner = Join-Path $PSScriptRoot 'fancy-home-visual-backfill-v1.js'
& node $runner
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}
