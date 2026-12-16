# Builds IMPEX-Setup.exe, the downloadable Windows app (ADR-0180): one unsigned per-user installer with the bundled Node
# runtime and IMPEX's tracked source. Free: the C# compiler that ships with Windows, no download, no paid signing.
#
#   powershell -File scripts/build-device-windows.ps1 -Relay https://theimpex.example -Line impex@example.com `
#     [-Version 0.1.0] [-UpdateKeyFile <public key xml>] [-SecretsFrom <.env to prove none of its values ship>]
#
# The build fails when the secret scan finds a key, a .env or data file, or any value from -SecretsFrom in the package.
# It prints only the names of what matched, never a value.
param(
    [Parameter(Mandatory = $true)][string]$Relay,
    [Parameter(Mandatory = $true)][string]$Line,
    [ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version = '0.1.0',
    [string]$Repo = 'MichaelHaber0/impex',
    [string]$UpdateKeyFile = '',
    [string[]]$SecretsFrom = @(),
    [string]$OutputDir = '' # default dist/device; Windows PowerShell 5.1 leaves $PSScriptRoot empty in param defaults
)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if ($Relay -notmatch '^(https://[a-z0-9.-]+(:[0-9]+)?|http://(127\.0\.0\.1|localhost)(:[0-9]+)?)/?$') { throw 'Relay must be an https origin (http only for 127.0.0.1 test builds).' }
$Relay = $Relay.TrimEnd('/')
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw 'The Windows .NET Framework C# compiler (csc.exe) is required.' }

$node = (Get-Command node -ErrorAction Stop).Source
$nodeVersion = (& $node --version).Trim()
if ([int]($nodeVersion.TrimStart('v').Split('.')[0]) -lt 24) { throw "Node $nodeVersion is too old: IMPEX needs Node 24 or newer." }

$stage = Join-Path ([IO.Path]::GetTempPath()) ('impex-device-' + [Guid]::NewGuid().ToString('N'))
$payload = "$stage.zip"
[void][IO.Directory]::CreateDirectory($stage)
try {
    # 1. Runtime: the Node already installed here (an official build), never downloaded by this script.
    Copy-Item -LiteralPath $node -Destination (Join-Path $stage 'node.exe')

    # 2. IMPEX's tracked source only: never .env, data/, keys or anything git ignores.
    $files = & git -C $repoRoot ls-files -- src
    if ($LASTEXITCODE -ne 0) { throw 'git ls-files failed.' }
    foreach ($f in $files) {
        if ($f -match '\.(cs|ico|png|svg)$' -and $f -notmatch '^src/(icon|desktop/electron/icon)') { continue }
        $dest = Join-Path $stage $f
        [void][IO.Directory]::CreateDirectory((Split-Path -Parent $dest))
        Copy-Item -LiteralPath (Join-Path $repoRoot $f) -Destination $dest
    }
    $pkg = Get-Content -Raw (Join-Path $repoRoot 'package.json') | ConvertFrom-Json
    [IO.File]::WriteAllText((Join-Path $stage 'package.json'), (@{ name = 'impex-device'; version = $Version; private = $true; type = 'module'; dependencies = $pkg.dependencies } | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))

    # 3. Production dependencies from the lockfile's install here (no network).
    Push-Location $repoRoot
    try { $deps = & npm ls --omit=dev --all --parseable 2>$null } finally { Pop-Location }
    $nm = Join-Path $repoRoot 'node_modules'
    $tops = $deps | Where-Object { $_ -and $_.StartsWith($nm, [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object {
        $rel = $_.Substring($nm.Length + 1)
        $parts = $rel -split '[\\/]'
        if ($parts[0].StartsWith('@')) { "$($parts[0])\$($parts[1])" } else { $parts[0] }
    } | Sort-Object -Unique
    foreach ($t in $tops) {
        $dest = Join-Path $stage "node_modules\$t"
        [void][IO.Directory]::CreateDirectory((Split-Path -Parent $dest))
        Copy-Item -LiteralPath (Join-Path $nm $t) -Destination $dest -Recurse
    }

    # 4. Secret scan.
    $problems = New-Object Collections.Generic.List[string]
    $all = Get-ChildItem -LiteralPath $stage -Recurse -File
    foreach ($f in $all) {
        $rel = $f.FullName.Substring($stage.Length + 1)
        if ($f.Name -match '^\.env' -or $f.Name -in @('model-keys.json', 'impex.mcp.json', 'id_rsa', 'id_ed25519') -or $f.Extension -in @('.pem', '.key', '.pfx', '.p12') -or ($rel -notmatch '^node_modules\\' -and $rel -match '(^|\\)data\\')) { $problems.Add("forbidden file: $rel") }
    }
    $patterns = [ordered]@{
        'Anthropic key' = 'sk-ant-[A-Za-z0-9_-]{30,}'
        'OpenAI-style key' = '\bsk-(proj-)?[A-Za-z0-9]{32,}'
        'OpenRouter key' = 'sk-or-v1-[a-f0-9]{40,}'
        'Groq key' = '\bgsk_[A-Za-z0-9]{40,}'
        'Google API key' = '\bAIza[0-9A-Za-z_-]{35}\b'
        'GitHub token' = '\b(ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{30,}'
        'Slack token' = '\bxox[abprs]-[A-Za-z0-9-]{20,}'
        'Telegram bot token' = '\b[0-9]{8,10}:AA[A-Za-z0-9_-]{33}\b'
        'Private key' = '-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----'
        'Photon webhook secret' = '\bwhsec_[A-Za-z0-9+/=]{20,}'
    }
    $secretValues = @{}
    foreach ($envFile in $SecretsFrom) {
        foreach ($l in Get-Content -LiteralPath $envFile) {
            # Secrets and personal identifiers only (keys, tokens, passwords, phones, addresses), not model names or URLs.
            if ($l -match '^\s*([A-Z0-9_]*(KEY|TOKEN|SECRET|PASSWORD|PASS|PAT|CREDENTIAL|PHONE|EMAIL|ADDRESS|CHAT_IDS|ALLOW|PRIVATE|WEBHOOK|SEAL|PEPPER|SALT)[A-Z0-9_]*)\s*=\s*"?([^"#]+?)"?\s*$') {
                $v = $Matches[3].Trim()
                if ($v.Length -ge 8 -and $v -notmatch '^(on|off|true|false|[0-9.]+)$') { $secretValues[$Matches[1]] = $v }
            }
        }
    }
    $textFiles = $all | Where-Object { $_.Extension -in @('.ts', '.js', '.mjs', '.cjs', '.json', '.md', '.txt', '.html', '.css', '.yml', '.yaml', '.d.ts', '.map') -or $_.Extension -eq '' }
    foreach ($f in $textFiles) {
        if ($f.Length -gt 20MB) { continue }
        $text = [IO.File]::ReadAllText($f.FullName)
        $rel = $f.FullName.Substring($stage.Length + 1)
        foreach ($p in $patterns.GetEnumerator()) { if ($text -match $p.Value) { $problems.Add("$($p.Key) pattern in $rel") } }
        foreach ($s in $secretValues.GetEnumerator()) { if ($text.Contains($s.Value)) { $problems.Add("value of $($s.Key) from -SecretsFrom in $rel") } }
    }
    if ($problems.Count) { $problems | ForEach-Object { Write-Host "SECRET SCAN: $_" }; throw "Secret scan failed ($($problems.Count) finding(s)). Nothing was built." }
    Write-Host "Secret scan: $($all.Count) files, $($textFiles.Count) text files, $($patterns.Count) key patterns, $($secretValues.Count) owner values: clean."

    # 5. Payload and installer.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::CreateFromDirectory($stage, $payload, [IO.Compression.CompressionLevel]::Optimal, $false)
    $updateKey = ''
    if ($UpdateKeyFile) {
        $updateKey = (Get-Content -Raw -LiteralPath $UpdateKeyFile).Trim()
        if ($updateKey -match '<P>|<D>') { throw 'UpdateKeyFile holds a private key. Pass the public key only.' }
    }
    $q = { param($s) '"' + ($s -replace '\\', '\\' -replace '"', '\"') + '"' }
    $config = Join-Path ([IO.Path]::GetTempPath()) ('impex-config-' + [Guid]::NewGuid().ToString('N') + '.cs')
    [IO.File]::WriteAllText($config, "internal static class BuildConfig { internal const string Relay = $(& $q $Relay); internal const string Line = $(& $q $Line); internal const string Version = $(& $q $Version); internal const string Repo = $(& $q $Repo); internal const string UpdateKey = $(& $q $updateKey); }")
    if (-not $OutputDir) { $OutputDir = Join-Path $PSScriptRoot '../dist/device' }
    $out = [IO.Path]::GetFullPath($OutputDir)
    [void][IO.Directory]::CreateDirectory($out)
    $exe = Join-Path $out 'IMPEX-Setup.exe'
    $icon = Join-Path $repoRoot 'src/desktop/electron/icon.ico'
    $source = Join-Path $repoRoot 'src/desktop/device/DeviceApp.cs'
    $fw = Split-Path -Parent $compiler
    & $compiler /nologo /target:winexe /optimize+ /platform:anycpu "/out:$exe" "/win32icon:$icon" "/resource:$payload,payload.zip" `
        /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:Microsoft.CSharp.dll /reference:System.Core.dll `
        "/reference:$fw\System.IO.Compression.dll" "/reference:$fw\System.IO.Compression.FileSystem.dll" "/reference:$fw\System.Web.Extensions.dll" `
        $config $source
    if ($LASTEXITCODE -ne 0) { throw "The installer did not compile ($LASTEXITCODE)." }
    Remove-Item -LiteralPath $config
    $hash = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
    $manifest = [ordered]@{ product = 'impex-device'; version = $Version; installer = "https://github.com/$Repo/releases/download/device-v$Version/IMPEX-Setup.exe"; sha256 = $hash; node = $nodeVersion }
    [IO.File]::WriteAllText((Join-Path $out 'manifest.json'), ($manifest | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
    Write-Host "Built $exe ($([math]::Round((Get-Item $exe).Length / 1MB, 1)) MB), Node $nodeVersion, sha256 $hash"
    Write-Host "Manifest: $(Join-Path $out 'manifest.json') (sign it with scripts/sign-device-release.ps1 before a release)"
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
    if (Test-Path -LiteralPath $payload) { Remove-Item -LiteralPath $payload -Force }
}
