param([ValidateSet('credentials','notice')] [string] $Mode = 'credentials')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
$inputData = [Console]::In.ReadToEnd() | ConvertFrom-Json
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if ($Mode -eq 'notice') {
  [void][System.Windows.Forms.MessageBox]::Show([string]$inputData.message, '카카오톡 서버 연결', 'OK', 'Information')
  return
}
$form = New-Object System.Windows.Forms.Form
$form.Text = '카카오톡 서버 연결'
$form.ClientSize = New-Object System.Drawing.Size(570, 315)
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$form.Font = New-Object System.Drawing.Font('맑은 고딕', 10)
$label = New-Object System.Windows.Forms.Label
$label.Location = New-Object System.Drawing.Point(18, 15)
$label.Size = New-Object System.Drawing.Size(530, 72)
$label.Text = "승인된 검증을 위한 태블릿 기기 로그인입니다.`r`n계정 정보는 카카오 서버로만 전송하며 파일/작업 로그에 저장하지 않습니다.`r`n휴대폰에서 새 기기 승인이 필요할 수 있습니다. 강제 로그인은 하지 않습니다."
if ($inputData.notice) { $label.Text = [string]$inputData.notice }
$form.Controls.Add($label)
$emailLabel = New-Object System.Windows.Forms.Label
$emailLabel.Text = '카카오 계정 이메일'
$emailLabel.Location = New-Object System.Drawing.Point(18, 98)
$emailLabel.AutoSize = $true
$form.Controls.Add($emailLabel)
$emailBox = New-Object System.Windows.Forms.TextBox
$emailBox.Location = New-Object System.Drawing.Point(18, 123)
$emailBox.Size = New-Object System.Drawing.Size(530, 28)
$form.Controls.Add($emailBox)
$passwordLabel = New-Object System.Windows.Forms.Label
$passwordLabel.Text = '비밀번호'
$passwordLabel.Location = New-Object System.Drawing.Point(18, 161)
$passwordLabel.AutoSize = $true
$form.Controls.Add($passwordLabel)
$passwordBox = New-Object System.Windows.Forms.TextBox
$passwordBox.UseSystemPasswordChar = $true
$passwordBox.Location = New-Object System.Drawing.Point(18, 186)
$passwordBox.Size = New-Object System.Drawing.Size(530, 28)
$form.Controls.Add($passwordBox)
$scopeLabel = New-Object System.Windows.Forms.Label
$scopeLabel.Text = [string]$inputData.scope
$scopeLabel.Location = New-Object System.Drawing.Point(18, 224)
$scopeLabel.Size = New-Object System.Drawing.Size(530, 30)
$form.Controls.Add($scopeLabel)
$ok = New-Object System.Windows.Forms.Button
$ok.Text = '연결 시작'
$ok.Location = New-Object System.Drawing.Point(322, 268)
$ok.Size = New-Object System.Drawing.Size(105, 31)
$ok.Add_Click({
  if ($emailBox.Text.Trim() -and $passwordBox.Text) {
    $form.DialogResult = [System.Windows.Forms.DialogResult]::OK
    $form.Close()
  }
})
$form.Controls.Add($ok)
$cancel = New-Object System.Windows.Forms.Button
$cancel.Text = '취소'
$cancel.Location = New-Object System.Drawing.Point(442, 268)
$cancel.Size = New-Object System.Drawing.Size(105, 31)
$cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
$form.Controls.Add($cancel)
$form.AcceptButton = $ok
$form.CancelButton = $cancel
$result = $form.ShowDialog()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  @{ email = $emailBox.Text.Trim(); password = $passwordBox.Text } | ConvertTo-Json -Compress
} else { '{"cancelled":true}' }
$passwordBox.Clear()
$form.Dispose()
