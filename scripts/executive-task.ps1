# Registers (or removes) the Windows scheduled task that keeps the IMPEX executive controller running (ADR-0106).
#   powershell -ExecutionPolicy Bypass -File scripts\executive-task.ps1            # install or update
#   powershell -ExecutionPolicy Bypass -File scripts\executive-task.ps1 -Remove    # remove
# The task runs as the signed-in user only (no stored password, no elevation), starts at sign-in and every 30 minutes
# (a copy that finds the controller already running exits at once: one controller per folder), with no window, at
# below-normal priority. It never keeps the PC awake or blocks a shutdown. Stop it any time with
# `npm run executive -- stop` or by removing the task.
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$name = 'IMPEX Executive'
if ($Remove) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  Write-Output "removed: $name"
  exit 0
}
$repo = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node -ErrorAction Stop).Source
$log = Join-Path $repo 'data\executive\daemon.log'
New-Item -ItemType Directory -Force -Path (Split-Path $log) | Out-Null
$launcher = Join-Path $repo 'scripts\executive-hidden.vbs'
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -WorkingDirectory $repo `
  -Argument ('//B //Nologo "{0}" "{1}" "{2}" "{3}"' -f $launcher, $node, $repo, $log)
$atLogon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$every = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 30)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -Priority 7
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $name -Action $action -Trigger @($atLogon, $every) -Settings $settings -Principal $principal `
  -Description 'IMPEX executive controller (GPT directs, Claude builds, Codex audits). docs/exec/README.md' -Force | Out-Null
Write-Output "registered: $name (at sign-in and every 30 minutes; log $log)"
