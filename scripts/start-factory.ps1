<#
.SYNOPSIS
Starts the Factory runtime on Windows with the worker's Claude token.
.DESCRIPTION
-SaveToken asks for the token once and saves it encrypted for your Windows account.
-Check     runs the worker image once to see that the token works.
Without either, the runtime starts. The token is given only to that process and is never printed.
#>
param(
  [string]$DataHome = 'C:\Factory\home',
  [string]$Image = 'factory-worker:0.3.0',
  [string]$TokenFile = (Join-Path $env:LOCALAPPDATA 'ai-software-factory\worker-token.txt'),
  [switch]$SaveToken,
  [switch]$Check
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'This script is for Windows. On Linux, set CLAUDE_CODE_OAUTH_TOKEN and run "factory runtime start".' }

if ($SaveToken) {
  $entered = Read-Host -Prompt 'Paste the token from "claude setup-token"' -AsSecureString
  if ($entered.Length -eq 0) { throw 'No token was entered.' }
  New-Item -ItemType Directory -Force (Split-Path $TokenFile) | Out-Null
  $entered | ConvertFrom-SecureString | Set-Content $TokenFile
  Write-Output "Token saved for this Windows account in $TokenFile"
  return
}

if (-not (Test-Path $TokenFile)) { throw 'No token is saved yet. Run this script with -SaveToken first.' }
$token = Get-Content $TokenFile | ConvertTo-SecureString
$env:CLAUDE_CODE_OAUTH_TOKEN = (New-Object System.Net.NetworkCredential('', $token)).Password.Trim()
try {
  if ($Check) {
    docker run --rm --pull never --env CLAUDE_CODE_OAUTH_TOKEN --entrypoint claude $Image --print --model haiku 'Reply with only: OK'
    if ($LASTEXITCODE -ne 0) { throw 'The worker image could not reach Claude with this token.' }
    return
  }
  $state = (factory runtime status --data-home $DataHome | ConvertFrom-Json).state
  if ($state -notin 'STOPPED', 'UNREACHABLE') { throw "The runtime is $state. Stop it first; a running one keeps the token it started with." }
  factory runtime start --data-home $DataHome
} finally {
  Remove-Item Env:CLAUDE_CODE_OAUTH_TOKEN -ErrorAction SilentlyContinue
}
