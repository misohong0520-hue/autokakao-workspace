param([ValidateSet('Protect','Unprotect')][string]$Mode)
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Security
$payload = [Console]::In.ReadToEnd()
$entropy = [Text.Encoding]::UTF8.GetBytes('ttj-kakao-protocol-session-v1')
$plain = $null
try {
  if ($Mode -eq 'Protect') {
    $plain = [Text.Encoding]::UTF8.GetBytes($payload)
    $protected = [Security.Cryptography.ProtectedData]::Protect($plain, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Write([Convert]::ToBase64String($protected))
  } else {
    $protected = [Convert]::FromBase64String($payload.Trim())
    $plain = [Security.Cryptography.ProtectedData]::Unprotect($protected, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Write([Text.Encoding]::UTF8.GetString($plain))
  }
} finally {
  if ($null -ne $plain) { [Array]::Clear($plain, 0, $plain.Length) }
  $payload = $null
}
