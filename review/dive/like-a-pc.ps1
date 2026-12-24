# Makes GitHub's computer more like somebody's own: a full HD screen at 150 percent, and Microsoft Defender switched on for every folder.
$ErrorActionPreference = 'Continue'
try { Set-DisplayResolution -Width 1920 -Height 1080 -Force } catch { "resolution: $($_.Exception.Message)" }
Start-Sleep 2
Add-Type -Namespace S -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint what, int how, IntPtr none, uint keep); [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c); [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h); [DllImport("user32.dll")] public static extern IntPtr GetDesktopWindow(); [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);'
[void][S.U]::SetProcessDpiAwarenessContext([IntPtr](-4))
"scale: asked for 150 percent: $([S.U]::SystemParametersInfo(0x9F, 2, [IntPtr]::Zero, 1))"
Start-Sleep 3
"screen now: $([S.U]::GetSystemMetrics(0)) x $([S.U]::GetSystemMetrics(1)), $([S.U]::GetDpiForWindow([S.U]::GetDesktopWindow())) dots per inch (96 is 100 percent)"
Get-MpComputerStatus | Select-Object AMServiceEnabled, AntivirusEnabled, RealTimeProtectionEnabled, BehaviorMonitorEnabled, AntivirusSignatureLastUpdated | Format-List | Out-String
$p = Get-MpPreference
if ($p.ExclusionPath) { Remove-MpPreference -ExclusionPath $p.ExclusionPath }
if ($p.ExclusionProcess) { Remove-MpPreference -ExclusionProcess $p.ExclusionProcess }
Set-MpPreference -DisableRealtimeMonitoring $false -DisableBehaviorMonitoring $false -DisableScriptScanning $false -DisableIOAVProtection $false -DisableBlockAtFirstSeen $false -MAPSReporting Advanced -SubmitSamplesConsent NeverSend
Start-Sleep 5
$s = Get-MpComputerStatus
"Defender now: on $($s.AntivirusEnabled), watches files $($s.RealTimeProtectionEnabled), watches behaviour $($s.BehaviorMonitorEnabled), signatures of $($s.AntivirusSignatureLastUpdated), nothing left out: $(-not (Get-MpPreference).ExclusionPath)"
"Defender runs as: $($s.AMRunningMode)"
# The well-known harmless test text: it must be noticed, or "nothing was found" says nothing.
# It may take a while until it really watches: up to 90 seconds.
$watches = $null
for ($i = 0; $i -lt 30 -and -not $watches; $i++) {
  $t = Join-Path $env:TEMP "test-of-defender-$i.txt"
  try { [IO.File]::WriteAllText($t, ('X5O!P%@AP[4\PZX54(P^)7CC)7}' + '$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*')) } catch { $watches = "could not even be written after $($i * 3) s" ; break }
  Start-Sleep 2
  $read = & cmd.exe /c "type `"$t`"" 2>&1 | Out-String
  if ($read -notmatch 'EICAR') { $watches = "was kept away after $($i * 3) s" ; break }
  Start-Sleep 1
}
"Defender while a file is opened: the test text $(if ($watches) { $watches + ', so it watches' } else { 'could be read for 90 s, so it does NOT watch' })"
"its filter in Windows: $(((& fltmc.exe filters 2>&1) | Select-String 'WdFilter' | Out-String).Trim()) services: $((Get-Service WinDefend, WdNisSvc, WdFilter -ErrorAction SilentlyContinue | ForEach-Object { $_.Name + ' ' + $_.Status }) -join ', ')"
# Scripts are shown to it too before they run (AMSI). Microsoft's own harmless test words must be refused, or that is off.
$words = & powershell.exe -NoProfile -Command ("'AMSI Test Sample: " + '7e72c3ce-861b-4339-8740-0ac1484c1386' + "'") 2>&1 | Out-String
"Defender while a script starts: Microsoft's test words $(if ($words -match 'blocked|malicious') { 'were refused, so it reads scripts' } else { 'went through, so it does NOT read scripts' })"
# Its own scan of the helper: the source, and what Windows makes of it.
$out = Join-Path $env:TEMP 'dive-built'; New-Item -ItemType Directory -Force $out | Out-Null
$source = 'under-test/src/dive/windows/Hands.cs'
if (Test-Path $source) {
  $refs = ([regex]::Match([IO.File]::ReadAllText('under-test/src/dive/hands.ts'), 'REFERENCES\s*=\s*\[([^\]]*)\]').Groups[1].Value -split ',') | ForEach-Object { $_.Trim(" `"'`r`n") } | Where-Object { $_ }
  $ms = (Measure-Command { Add-Type -TypeDefinition ([IO.File]::ReadAllText((Resolve-Path $source))) -ReferencedAssemblies $refs -OutputAssembly (Join-Path $out 'hands.dll') }).TotalMilliseconds
  "the helper is built in $([int]$ms) ms with Defender on: $((Get-ChildItem $out).Length) bytes"
}
$mp = Get-ChildItem "$env:ProgramData\Microsoft\Windows Defender\Platform\*\MpCmdRun.exe" -ErrorAction SilentlyContinue | Sort-Object FullName | Select-Object -Last 1 -ExpandProperty FullName
if (-not $mp) { $mp = "$env:ProgramFiles\Windows Defender\MpCmdRun.exe" }
$bait = Join-Path $env:TEMP 'bait'; New-Item -ItemType Directory -Force $bait | Out-Null
Set-MpPreference -DisableRealtimeMonitoring $true; Start-Sleep 2
try { [IO.File]::WriteAllText((Join-Path $bait 'bait.txt'), ('X5O!P%@AP[4\PZX54(P^)7CC)7}' + '$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*')) } catch { "the bait could not be written: $($_.Exception.Message)" }
foreach ($what in $bait, $out, 'under-test\src\dive', 'under-test\src\desktop\electron\dive') {
  if (-not (Test-Path $what)) { continue }
  $said = (& $mp -Scan -ScanType 3 -File (Resolve-Path $what).Path -DisableRemediation 2>&1 | Out-String) -replace '\s+', ' '
  "Defender scans $($what): $($said.Trim())"
}
Set-MpPreference -DisableRealtimeMonitoring $false; Start-Sleep 3
"Defender now watches files again: $((Get-MpComputerStatus).RealTimeProtectionEnabled)"
