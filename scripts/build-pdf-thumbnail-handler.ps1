$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'electron\native\ZuorenPdfThumbnailHandler.cs'
$output = Join-Path $root 'electron\native\ZuorenPdfThumbnailHandler.dll'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$winmdDir = Join-Path $env:WINDIR 'System32\WinMetadata'

if (-not (Test-Path $csc)) {
  throw "C# compiler not found: $csc"
}

$refs = @(
  'System.dll',
  'System.Core.dll',
  'System.Drawing.dll',
  'System.Runtime.dll',
  'System.Runtime.WindowsRuntime.dll',
  'System.Runtime.InteropServices.WindowsRuntime.dll',
  (Join-Path $winmdDir 'Windows.Foundation.winmd'),
  (Join-Path $winmdDir 'Windows.Data.winmd'),
  (Join-Path $winmdDir 'Windows.Storage.winmd'),
  (Join-Path $winmdDir 'Windows.UI.winmd')
)

foreach ($ref in $refs) {
  if ($ref -like '*\*' -and -not (Test-Path $ref)) {
    throw "Required metadata not found: $ref"
  }
}

$args = @(
  '/nologo',
  '/target:library',
  '/platform:x64',
  '/optimize+',
  '/debug-',
  "/out:$output"
) + ($refs | ForEach-Object { "/reference:$_" }) + @($source)

& $csc @args
if ($LASTEXITCODE -ne 0) {
  throw "csc.exe failed with exit code $LASTEXITCODE"
}

Write-Host "Built: $output"
