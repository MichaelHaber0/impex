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
  Unregister-ScheduledTask -TaskName "$name Watchdog" -Confirm:$false -ErrorAction SilentlyContinue
  Write-Output "removed: $name and $name Watchdog"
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

# The watchdog: a separate short-lived check every 10 minutes. It restarts a controller that is dead, hung or silent
# (bounded: at most 4 restarts in 6 hours, then it tells the owner once) and never touches one the owner stopped or paused.
$wlog = Join-Path $repo 'data\executive\watchdog.log'
$wlauncher = Join-Path $repo 'scripts\executive-watchdog-hidden.vbs'
$wAction = New-ScheduledTaskAction -Execute 'wscript.exe' -WorkingDirectory $repo `
  -Argument ('//B //Nologo "{0}" "{1}" "{2}" "{3}"' -f $wlauncher, $node, $repo, $wlog)
$wEvery = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName "$name Watchdog" -Action $wAction -Trigger @($wEvery) -Settings $settings -Principal $principal `
  -Description 'Restarts the IMPEX executive controller when it is dead, hung or silent. docs/exec/README.md' -Force | Out-Null
Write-Output "registered: $name Watchdog (every 10 minutes; log $wlog)"
