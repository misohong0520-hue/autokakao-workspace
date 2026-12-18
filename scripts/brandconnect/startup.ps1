[CmdletBinding()]
param([switch]$Run,[switch]$Remove,[string]$NodePath)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$entry=Join-Path $PSScriptRoot 'main.ts'
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$name='TTJ-BrandconnectHotdeal-'+$identity.User.Value
function Stop-RegisteredTask {
  Stop-ScheduledTask -TaskName $name
  $deadline=[DateTime]::UtcNow.AddSeconds(10)
  while((Get-ScheduledTask -TaskName $name).State -eq 'Running'){
    if([DateTime]::UtcNow -ge $deadline){throw 'Previous task is still stopping.'}
    Start-Sleep -Milliseconds 100
  }
}
function Stop-OwnedWorker {
  # 예약 작업을 멈춰도 남을 수 있는 자식 Node만 정확한 진입 경로로 확인한다.
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
    $_.CommandLine -and
    $_.CommandLine.IndexOf($entry,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and
    $_.CommandLine -match '\s+watch\s*$'
  } | ForEach-Object { Stop-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }
}
if($Remove){
  $task=Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  if($task -and $task.Actions.WorkingDirectory -eq $root){Stop-RegisteredTask;Stop-OwnedWorker;Unregister-ScheduledTask -TaskName $name -Confirm:$false}
  return
}
if(!$Run){
  $NodePath=Get-Command node.exe -CommandType Application | Select-Object -First 1 -ExpandProperty Source
  $task=Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  if($task -and $task.Actions.WorkingDirectory -ne $root){throw 'Task belongs to another project.'}
  $hostExe=Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $arguments='-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$PSCommandPath+'" -Run -NodePath "'+$NodePath+'"'
  $action=New-ScheduledTaskAction -Execute $hostExe -Argument $arguments -WorkingDirectory $root
  if(!$task){
    $trigger=New-ScheduledTaskTrigger -AtLogOn -User $identity.Name
    $principal=New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
    $settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
  }else{
    Stop-RegisteredTask
    Stop-OwnedWorker
    Set-ScheduledTask -TaskName $name -Action $action | Out-Null
  }
  Start-ScheduledTask -TaskName $name
  Write-Output 'Brandconnect hotdeal worker registered.'
  return
}
Set-Location -LiteralPath $root
if(!(Test-Path -LiteralPath $NodePath -PathType Leaf)){throw 'Node executable unavailable.'}
$databaseSetting=Get-Content -LiteralPath (Join-Path $root '.env') -Encoding UTF8 | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
if($databaseSetting -match '@(?:127\.0\.0\.1|localhost):5432/ttj_kakao(?:[?"\s]|$)'){
  & wsl.exe -d Ubuntu-24.04 -- pg_isready -q -p 5432
}
$mutex=[Threading.Mutex]::new($false,'Local\TTJ-BrandconnectHotdeal')
$owns=$false
try{
  try{$owns=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$owns=$true}
  if(!$owns){return}
  Stop-OwnedWorker
  [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
  $OutputEncoding=[Console]::OutputEncoding
  $logDir=Join-Path $env:LOCALAPPDATA 'TTJ-BrandconnectHotdeal'
  [void][IO.Directory]::CreateDirectory($logDir)
  $log=Join-Path $logDir 'worker.log'
  while($true){
    $ErrorActionPreference='Continue'
    & $NodePath --import tsx $entry watch 2>&1 | ForEach-Object {
      if((Test-Path -LiteralPath $log) -and (Get-Item -LiteralPath $log).Length -gt 1048576){[IO.File]::WriteAllText($log,'')}
      $line=([string]$_ -replace '(?i)postgres(?:ql)?://\S+','[DB]')
      [IO.File]::AppendAllText($log,$line+[Environment]::NewLine)
    }
    Start-Sleep -Seconds 30
  }
}finally{if($owns){$mutex.ReleaseMutex()};$mutex.Dispose()}
