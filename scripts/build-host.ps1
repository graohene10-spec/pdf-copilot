[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$hostSource = Join-Path $projectRoot 'native-host'
$outputRoot = Join-Path $hostSource 'bin'
$compilerPath = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compilerPath)) { throw '.NET Framework 4.x compiler was not found. Build this helper on Windows.' }
New-Item -ItemType Directory -Path $outputRoot -Force | Out-Null
function Build-NativeHelper([string]$name, [string[]]$sourceFiles) {
    $outputExe = Join-Path $outputRoot $name
    & $compilerPath '/nologo' '/codepage:65001' '/optimize+' '/target:exe' '/platform:anycpu' '/reference:System.Web.Extensions.dll' "/out:$outputExe" @sourceFiles
    if ($LASTEXITCODE -ne 0) { throw "$name compilation failed." }
    & $outputExe '--self-test'
    if ($LASTEXITCODE -ne 0) { throw "$name self-test failed." }
    Write-Host "Built $outputExe"
}

$desktopFiles = Get-ChildItem -LiteralPath $hostSource -Filter '*.cs' -File
Build-NativeHelper 'PdfCopilotHost.exe' $desktopFiles.FullName

$browserFiles = Get-ChildItem -LiteralPath (Join-Path $hostSource 'browser') -Filter '*.cs' -File
Build-NativeHelper 'KaizhiPdfHost.exe' ($browserFiles.FullName + (Join-Path $hostSource 'Frames.cs'))
