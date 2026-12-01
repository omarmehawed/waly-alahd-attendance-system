param(
  [string]$ServiceName = "WalyZkbioSyncAgent"
)

$ErrorActionPreference = "Continue"
$NssmExe = Get-Command nssm -ErrorAction SilentlyContinue
if ($NssmExe) {
  & $NssmExe.Source stop $ServiceName
  & $NssmExe.Source remove $ServiceName confirm
} else {
  sc.exe stop $ServiceName | Out-Null
  sc.exe delete $ServiceName | Out-Null
}
Write-Host "Service '$ServiceName' stopped and removed. Local SQLite buffer in C:\ProgramData\WalyAlAhd\ZkbioSyncAgent was preserved." -ForegroundColor Yellow
