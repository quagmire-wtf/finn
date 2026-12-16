# Finn: Windows PowerShell launcher (dev server on http://127.0.0.1:1688)
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

if (-not (Test-Path -Path "node_modules")) {
  Write-Host "node_modules missing: run: npm install"
  exit 1
}

Write-Host "Finn → http://127.0.0.1:1688"
npm run dev
