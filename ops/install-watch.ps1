# watch.ps1 を、この PC のタスク スケジューラに登録する（1時間ごと。ログインしているあいだだけ動く）。
#   登録: powershell -ExecutionPolicy Bypass -File ops\install-watch.ps1
#   解除: powershell -ExecutionPolicy Bypass -File ops\install-watch.ps1 -Remove
param([switch]$Remove)

$Name = 'FD2ZP Frontier watch'
if ($Remove) {
  Unregister-ScheduledTask -TaskName $Name -Confirm:$false
  return
}
$script = Join-Path $PSScriptRoot 'watch.ps1'
# conhost --headless で、1時間ごとに黒い窓が出ないようにする
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Hours 1)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $Name -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'FD2ZPフロンティアの死活監視と、控えのコピー（リポジトリの ops/watch.ps1）' -Force | Out-Null
"登録しました: $Name"
