param([Parameter(Mandatory=$true)][string]$Name)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$mutex = New-Object System.Threading.Mutex($false, $Name)
$held = $false
try {
  try { $held = $mutex.WaitOne(0) }
  catch [System.Threading.AbandonedMutexException] { $held = $true }
  if (-not $held) { exit 2 }
  [Console]::Write("locked`n")
  [Console]::Out.Flush()
  # The parent keeps stdin open while working. Parent exit closes this pipe.
  [void][Console]::In.ReadToEnd()
} finally {
  if ($held) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
