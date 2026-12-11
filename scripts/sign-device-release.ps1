# Signs a Windows device release's manifest.json (ADR-0180, E-303). The installed app downloads manifest.json and
# manifest.sig from the GitHub release and installs nothing unless the signature checks out against the public key
# built into it (build-device-windows.ps1 -UpdateKeyFile <public.xml>).
#
#   One time:   powershell -File scripts/sign-device-release.ps1 -NewKey
#               writes private.xml and public.xml to -KeyDir (default %APPDATA%\IMPEX-release-key, never the repository)
#   Each build: powershell -File scripts/sign-device-release.ps1 -Manifest dist/device/manifest.json
#               writes manifest.sig beside it (base64 RSA-3072 PKCS#1 v1.5 signature over the file's exact bytes, SHA-256)
#
# The private key never goes to GitHub, the server or another agent. Lose it and the installed apps stop accepting
# updates (they keep working; a new key needs a new download).
param(
    [switch]$NewKey,
    [string]$Manifest = '',
    [string]$KeyDir = (Join-Path $env:APPDATA 'IMPEX-release-key')
)
$ErrorActionPreference = 'Stop'

$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$keys = [IO.Path]::GetFullPath($KeyDir)
if ($keys.StartsWith($repo, [StringComparison]::OrdinalIgnoreCase)) { throw "The key folder is inside the repository ($keys). Keep it outside." }
$private = Join-Path $keys 'private.xml'
$public = Join-Path $keys 'public.xml'

if ($NewKey) {
    if (Test-Path -LiteralPath $private) { throw "A key already exists at $private. Delete it yourself first if you really mean to replace it." }
    New-Item -ItemType Directory -Force -Path $keys | Out-Null
    $rsa = New-Object System.Security.Cryptography.RSACryptoServiceProvider(3072)
    try {
        $rsa.PersistKeyInCsp = $false
        [IO.File]::WriteAllText($private, $rsa.ToXmlString($true))
        [IO.File]::WriteAllText($public, $rsa.ToXmlString($false))
    } finally { $rsa.Dispose() }
    Write-Host "Key written. Public key for the build: $public"
}

if ($Manifest) {
    if (-not (Test-Path -LiteralPath $private)) { throw "No private key at $private. Run with -NewKey once." }
    $file = [IO.Path]::GetFullPath($Manifest)
    $data = [IO.File]::ReadAllBytes($file)
    $rsa = New-Object System.Security.Cryptography.RSACryptoServiceProvider
    try {
        $rsa.PersistKeyInCsp = $false
        $rsa.FromXmlString([IO.File]::ReadAllText($private))
        $sig = $rsa.SignData($data, [System.Security.Cryptography.CryptoConfig]::MapNameToOID('SHA256'))
        $check = New-Object System.Security.Cryptography.RSACryptoServiceProvider
        try {
            $check.PersistKeyInCsp = $false
            $check.FromXmlString([IO.File]::ReadAllText($public))
            if (-not $check.VerifyData($data, [System.Security.Cryptography.CryptoConfig]::MapNameToOID('SHA256'), $sig)) { throw 'The signature does not verify against public.xml.' }
        } finally { $check.Dispose() }
    } finally { $rsa.Dispose() }
    $out = Join-Path (Split-Path $file) 'manifest.sig'
    [IO.File]::WriteAllText($out, [Convert]::ToBase64String($sig))
    Write-Host "Signed: $out"
}

if (-not $NewKey -and -not $Manifest) { Write-Host 'Nothing to do: pass -NewKey and/or -Manifest <manifest.json>.' }
