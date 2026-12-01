param(
    [Parameter(Mandatory = $true)][ValidatePattern('^https://[a-z0-9.-]+(?::[0-9]+)?/?$')][string]$Origin,
    [string]$OutputPath = (Join-Path $PSScriptRoot '../data/public/IMPEX-Setup.exe')
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw 'The Windows .NET Framework C# compiler is required.' }
$output = [IO.Path]::GetFullPath($OutputPath)
$directory = Split-Path -Parent $output
$source = (Get-Item -LiteralPath (Join-Path $repo 'src/desktop/public/Launcher.cs')).FullName
$icon = (Get-Item -LiteralPath (Join-Path $repo 'src/desktop/electron/icon.ico')).FullName
[void][IO.Directory]::CreateDirectory($directory)
$config = Join-Path ([IO.Path]::GetTempPath()) ('impex-build-' + [Guid]::NewGuid().ToString('N') + '.cs')
try {
    [IO.File]::WriteAllText($config, "internal static class BuildConfig { internal const string Origin = `"$($Origin.TrimEnd('/'))/`"; }")
    & $compiler /nologo /target:winexe /optimize+ /platform:anycpu "/out:$output" "/win32icon:$icon" `
        /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:Microsoft.CSharp.dll $config $source
    if ($LASTEXITCODE -ne 0) { throw "The Windows installer did not compile ($LASTEXITCODE)." }
    Get-FileHash -LiteralPath $output -Algorithm SHA256
} finally {
    if (Test-Path -LiteralPath $config) { Remove-Item -LiteralPath $config }
}
