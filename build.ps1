# Builds the portable app into dist\IsoTYPE and zips it into dist\.
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (-not (Test-Path .venv)) { python -m venv .venv }
.\.venv\Scripts\python -m pip install -q -r requirements-build.txt
.\.venv\Scripts\python -m PyInstaller Isotype.spec --noconfirm --clean
$zip = "dist\IsoTYPE-1.0.0-win64-portable.zip"
if (Test-Path $zip) { Remove-Item $zip }
Compress-Archive -Path dist\IsoTYPE -DestinationPath $zip
Write-Host "OK -> $zip"
