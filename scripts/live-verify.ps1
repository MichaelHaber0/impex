# Live verification of a deploy on the owner's PC (ADR-0288, docs/live-verification.md): one pass/fail table.
#   powershell -ExecutionPolicy Bypass -File scripts\live-verify.ps1                 # everything, up to about an hour
#   powershell -ExecutionPolicy Bypass -File scripts\live-verify.ps1 -Quick          # setup checks only, about a minute
#   powershell -ExecutionPolicy Bypass -File scripts\live-verify.ps1 -Only health,api,live-notify
# IMPEX must be running (start it from the desktop icon first). The three live tests use the running IMPEX and its free models; the
# notification test starts one small background goal and the owner's own channels get one notification. Nothing is paid or sent
# to anyone else. -Report also saves the table under docs\evals\. Exit code 1 = something failed.
param([switch]$Quick, [string[]]$Only = @(), [string]$Url = '', [int]$LimitMin = 25, [switch]$Report)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node -ErrorAction Stop).Source
$argsList = @('scripts/live-verify.ts')
if ($Quick) { $argsList += '--quick' }
if ($Only.Count -gt 0) { $argsList += @('--only', ($Only -join ',')) }
if ($Url) { $argsList += @('--url', $Url) }
if ($LimitMin -ne 25) { $argsList += @('--limit-min', "$LimitMin") }
if ($Report) { $argsList += '--report' }
Push-Location $repo
try {
  & $node @argsList
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
