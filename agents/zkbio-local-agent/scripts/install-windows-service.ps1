# =============================================================================
# Waly Al Ahd Hospital — ZKBio Local Sync Agent Windows Service Installer
# Run as Administrator in PowerShell on the Hospital ZKBio Time PC.
# =============================================================================
param(
  [string]$ServiceName = "WalyZkbioSyncAgent",
  [string]$DisplayName = "Waly Al Ahd ZKBio Attendance Sync Agent",
  [int]$AdminUiPort = 4790,
  [string]$DataDir = "C:\ProgramData\WalyAlAhd\ZkbioSyncAgent"
)

$ErrorActionPreference = "Stop"

$AgentRoot = Split-Path -Parent $PSScriptRoot
$RepoRoot = Split-Path -Parent (Split-Path -Parent $AgentRoot)
$NodeExe = (Get-Command node -ErrorAction Stop).Source
$TsxCli = Join-Path $RepoRoot "node_modules\tsx\dist\cli.mjs"
$MainScript = Join-Path $AgentRoot "src\main.ts"

if (-not (Test-Path $DataDir)) {
  New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
}

# Restrict ProgramData directory ACL to SYSTEM and Administrators so encrypted keys stay protected
icacls $DataDir /inheritance:r /grant:r "SYSTEM:(OI)(CI)F" /grant:r "Administrators:(OI)(CI)F" | Out-Null

$RunnerCmd = Join-Path $DataDir "run-agent-service.cmd"
@"
@echo off
set AGENT_DATA_DIR=$DataDir
set AGENT_UI_PORT=$AdminUiPort
cd /d "$RepoRoot"
"$NodeExe" "$TsxCli" "$MainScript" >> "$DataDir\service-stdout.log" 2>&1
"@ | Set-Content -Path $RunnerCmd -Encoding ASCII

$NssmExe = Get-Command nssm -ErrorAction SilentlyContinue
if ($NssmExe) {
  & $NssmExe.Source install $ServiceName $RunnerCmd
  & $NssmExe.Source set $ServiceName DisplayName $DisplayName
  & $NssmExe.Source set $ServiceName Start SERVICE_AUTO_START
  & $NssmExe.Source set $ServiceName AppRestartDelay 10000
  & $NssmExe.Source start $ServiceName
} else {
  sc.exe create $ServiceName binPath= "cmd.exe /c `"$RunnerCmd`"" start= auto DisplayName= "$DisplayName" | Out-Null
  sc.exe failure $ServiceName reset= 86400 actions= restart/10000/restart/30000/restart/60000 | Out-Null
  sc.exe start $ServiceName | Out-Null
}

Write-Host "Service '$ServiceName' installed and started." -ForegroundColor Green
Write-Host "Open http://127.0.0.1:$AdminUiPort on this computer to configure and test synchronization." -ForegroundColor Cyan
