$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$taskConfigFile = Join-Path $taskRoot 'user\launcher.config.json'
if (-not (Test-Path -LiteralPath $taskConfigFile)) { $taskConfigFile = Join-Path $taskRoot 'launcher.config.json' }
$taskDefaultFile = Join-Path $taskRoot 'defaults\launcher.config.example.json'
if (-not (Test-Path -LiteralPath $taskConfigFile)) { $taskConfigFile = $taskDefaultFile }
$taskConfigText = Get-Content -Raw -Encoding UTF8 -LiteralPath $taskConfigFile
try {
  $taskConfig = $taskConfigText | ConvertFrom-Json -ErrorAction Stop
  if ($taskConfig.webPort -isnot [int] -and $taskConfig.webPort -isnot [long]) { throw 'Invalid port' }
  if ($taskConfig.webPort -lt 1024 -or $taskConfig.webPort -gt 65535) { throw 'Invalid port' }
} catch {
  # Node owns recovery. Do not guess which process to stop when the port is lost.
  $taskNode = Join-Path $taskRoot 'runtime\node\node.exe'
  $taskRunning = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
    $_.ExecutablePath -eq $taskNode -and $_.CommandLine -match 'launcher[/\\]server\.mjs'
  }
  if ($taskRunning) { throw 'Cannot determine the WebUI port. Close the running launcher and start again.' }
  Write-Warning 'Unreadable launcher settings. Starting WebUI to recover them.'
  exit 0
}
$taskConnection = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $taskConfig.webPort -State Listen -ErrorAction SilentlyContinue
if (-not $taskConnection) { exit 0 }
$taskOwner = $taskConnection.OwningProcess | Select-Object -Unique
if (@($taskOwner).Count -ne 1) { throw 'Cannot identify the WebUI launcher.' }
$taskProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$taskOwner"
$taskExpected = Join-Path $taskRoot 'runtime\node\node.exe'
if ($taskProcess.ExecutablePath -ne $taskExpected -or $taskProcess.CommandLine -notmatch 'launcher[/\\]server\.mjs') {
  throw 'This port belongs to another process; nothing was stopped.'
}
$taskBase = 'http://127.0.0.1:' + $taskConfig.webPort
$taskState = Invoke-RestMethod ($taskBase + '/launcher/status') -TimeoutSec 5
# Windows PowerShell returns a JSON array as a single pipeline item.
$taskJobs = Invoke-RestMethod ($taskBase + '/launcher/jobs') -TimeoutSec 5
if (@($taskJobs | Where-Object { $_.status -in @('queued', 'submitting', 'in_progress') -or $_.finishing }).Count -gt 0) {
  throw 'Cancel queued/running jobs in the WebUI and wait for saving to finish before restarting.'
}
if ($taskState.busy) { throw 'The engine is starting. Retry after it finishes.' }
if ($taskState.llm.busy) { throw 'Stop the running LLM task before restarting.' }
$taskForce = $false
$taskVideos = $null
try { $taskVideos = Invoke-RestMethod ($taskBase + '/tela/v1/videos') -TimeoutSec 5 } catch { }
if (@($taskVideos.data | Where-Object { $_ }).Count -gt 0) {
  Write-Host 'Restarting removes temporary videos and cancels queued/running jobs. Save needed videos first.'
  if ((Read-Host 'Continue? Type Y') -ne 'Y') { exit 1 }
  $taskForce = $true
}
$taskHeaders = @{Origin=$taskBase; 'X-Tela-UI'='1'}
$taskSession = Invoke-RestMethod ($taskBase + '/launcher/session') -Method Post -Headers $taskHeaders -TimeoutSec 5
$taskHeaders['X-Tela-Session'] = $taskSession.token
Invoke-RestMethod ($taskBase + '/launcher/stop') -Method Post -Headers $taskHeaders -ContentType 'application/json' -Body (@{ force = $taskForce } | ConvertTo-Json) -TimeoutSec 30 | Out-Null
if ($taskState.llm) {
  Invoke-RestMethod ($taskBase + '/launcher/llm/stop') -Method Post -Headers $taskHeaders -ContentType 'application/json' -Body '{}' -TimeoutSec 15 | Out-Null
}
Stop-Process -Id $taskOwner
Wait-Process -Id $taskOwner -ErrorAction SilentlyContinue
