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
# the well-known harmless test text: it must be noticed, or "nothing was found" says nothing
$t = Join-Path $env:TEMP 'test-of-defender.txt'
try { [IO.File]::WriteAllText($t, ('X5O!P%@AP[4\PZX54(P^)7CC)7}' + '$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*')) } catch { "the test text could not even be written: $($_.Exception.Message)" }
Start-Sleep 4
"Defender notices the test text: $([bool](Get-MpThreatDetection | Where-Object { $_.Resources -match 'test-of-defender' }))"
