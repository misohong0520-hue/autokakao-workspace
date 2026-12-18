[CmdletBinding()]
param([switch]$Run, [switch]$Remove, [string]$NodePath)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Text.UTF8Encoding]::new($false)
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$entry = Join-Path $PSScriptRoot 'main.ts'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$name = 'TTJ-KakaoSkillBriefing-' + $identity.User.Value
$hostExe = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'

if ($Remove) {
    $task = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    if ($task -and $task.Actions.WorkingDirectory -eq $root) {
        $pattern = '\s--import\s+tsx\s+"?' + [regex]::Escape($entry) + '"?\s+watch\s*$'
        $processes = @(Get-CimInstance Win32_Process)
        function Stop-Children([int]$ParentId) {
            foreach ($child in $processes | Where-Object ParentProcessId -eq $ParentId) {
                Stop-Children $child.ProcessId
                Stop-Process -Id $child.ProcessId -ErrorAction SilentlyContinue
            }
        }
        foreach ($worker in $processes | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match $pattern }) {
            Stop-Children $worker.ProcessId
            Stop-Process -Id $worker.ProcessId -ErrorAction SilentlyContinue
        }
        Stop-ScheduledTask -TaskName $name
        Unregister-ScheduledTask -TaskName $name -Confirm:$false
    }
    Write-Output 'Removed skill briefing startup.'
    return
}

if (!$Run) {
    $NodePath = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    if (!(Test-Path -LiteralPath (Join-Path $root 'node_modules\tsx\package.json'))) { throw 'tsx is not installed.' }
    $existing = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    if ($existing -and $existing.Actions.WorkingDirectory -ne $root) { throw 'Task belongs to another project.' }
    if ($existing) { throw 'Task already registered. Remove it before installing again.' }
    $arguments = '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $PSCommandPath + '" -Run -NodePath "' + $NodePath + '"'
    $action = New-ScheduledTaskAction -Execute $hostExe -Argument $arguments -WorkingDirectory $root
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $identity.Name
    $principal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
    Start-ScheduledTask -TaskName $name
    Write-Output ('Registered and started Node.js briefing task: ' + $name)
    return
}

Set-Location -LiteralPath $root
$logs = Join-Path $env:LOCALAPPDATA 'TTJ-KakaoSkillBriefing'
[void][IO.Directory]::CreateDirectory($logs)
$log = Join-Path $logs 'watcher.log'
function Log-State([string]$message) {
    if ((Test-Path -LiteralPath $log) -and (Get-Item -LiteralPath $log).Length -gt 262144) { [IO.File]::WriteAllText($log, '') }
    $line = ($message -replace '(?i)postgres(?:ql)?://\S+','[DB]') -replace '[\r\n]+',' '
    [IO.File]::AppendAllText($log, ([DateTimeOffset]::Now.ToString('o') + ' ' + $line + [Environment]::NewLine))
}
if (!(Test-Path -LiteralPath $NodePath -PathType Leaf)) { throw 'Node executable unavailable.' }
$env:Path = (Split-Path -Parent $NodePath) + ';' + [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
$mutex = [Threading.Mutex]::new($false, 'Local\TTJ-KakaoSkillBriefing')
$owns = $false
try {
    try { $owns = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owns = $true }
    if (!$owns) { return }
    # Wake this project's existing WSL PostgreSQL; pg_isready also starts the distro if necessary.
    $url = Get-Content -LiteralPath (Join-Path $root '.env') | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
    if ($url -match '@(?:127\.0\.0\.1|localhost):5432/ttj_kakao(?:[?"\s]|$)') {
        & wsl.exe -d Ubuntu-24.04 -- pg_isready -q -p 5432
        if ($LASTEXITCODE -ne 0) { Log-State 'Waiting for WSL PostgreSQL.' }
    }
    while ($true) {
        Log-State 'Starting skill-compatible Node.js watcher.'
        $ErrorActionPreference = 'Continue'
        & $NodePath --import tsx $entry watch 2>&1 | ForEach-Object { Log-State ([string]$_) }
        Log-State ('Watcher exited: ' + $LASTEXITCODE + '. Retry in 30 seconds.')
        Start-Sleep -Seconds 30
    }
} finally {
    if ($owns) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
