# FD2ZPフロンティアを、VPS の外（この PC）から見張る。Windows のタスク スケジューラから1時間ごとに動く。
#  1. https://play.mind-atlas.org/health が答えるかを確かめ、答えなければ Windows の通知を出す
#  2. その日の控え（VPS が毎日 4:40 に取る）を、まだ持っていなければこの PC にコピーする
# 登録と解除は install-watch.ps1。記録は %USERPROFILE%\FD2ZP-backups\watch.log に残る。
# Windows PowerShell 5.1 で動かすので、このファイルは BOM 付きの UTF-8 で保存する。

$ErrorActionPreference = 'Stop'
$Url = 'https://play.mind-atlas.org/health'
$Vps = 'root@160.251.141.158'
$Key = Join-Path $env:USERPROFILE '.ssh\mind-atlas-api-key-01.pem'
$Ssh = Join-Path $env:SystemRoot 'System32\OpenSSH\ssh.exe'
$Scp = Join-Path $env:SystemRoot 'System32\OpenSSH\scp.exe'
$Dir = Join-Path $env:USERPROFILE 'FD2ZP-backups'
$Keep = 30
New-Item -ItemType Directory -Force $Dir | Out-Null
$Log = Join-Path $Dir 'watch.log'

function Write-Log([string]$text) {
  Add-Content -Path $Log -Value ('{0:yyyy-MM-dd HH:mm} {1}' -f (Get-Date), $text) -Encoding UTF8
}

function Show-Notice([string]$title, [string]$text) {
  try {
    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
    $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
    $lines = $xml.GetElementsByTagName('text')
    $lines.Item(0).AppendChild($xml.CreateTextNode($title)) | Out-Null
    $lines.Item(1).AppendChild($xml.CreateTextNode($text)) | Out-Null
    $app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
  } catch {
    Write-Log "通知を出せませんでした: $_"
  }
}

function Test-Health {
  try {
    $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 20
    return $r.StatusCode -eq 200 -and $r.Content -match '"ok":true'
  } catch {
    return $false
  }
}

# 1. 見張り。一度だけの失敗は回線のせいかもしれないので、30秒おいてもう一度確かめる
$state = Join-Path $Dir 'down.txt'
$ok = Test-Health
if (-not $ok) {
  Start-Sleep -Seconds 30
  $ok = Test-Health
}
if ($ok) {
  if (Test-Path $state) {
    Remove-Item $state
    Write-Log '復旧しました'
    Show-Notice 'FD2ZPフロンティア' '復旧しました。'
  }
} else {
  Write-Log '応答がありません'
  if (-not (Test-Path $state)) { Set-Content $state (Get-Date) }
  Show-Notice 'FD2ZPフロンティアが止まっています' "$Url が応答しません。VPS を確かめてください。"
}

# 2. 控え。VPS で一番新しい控えの名前と日付を聞き、その日の分をまだ持っていなければコピーする
try {
  $newest = & $Ssh -i $Key -o BatchMode=yes -o ConnectTimeout=20 $Vps 'cd /var/backups/frontier && f=$(ls -t *.db | head -1) && echo "$f $(date -r "$f" +%Y%m%d)"'
  if ($LASTEXITCODE -ne 0 -or -not $newest) { throw 'VPS の控えの一覧を読めませんでした' }
  $name, $day = "$newest".Trim() -split ' '
  $file = Join-Path $Dir "frontier-$day.db"
  if (-not (Test-Path $file)) {
    $part = "$file.part"
    & $Scp -i $Key -o BatchMode=yes -o ConnectTimeout=20 -q "${Vps}:/var/backups/frontier/$name" $part
    if ($LASTEXITCODE -ne 0) { throw '控えをコピーできませんでした' }
    # SQLite のファイルであることを、先頭の16文字で確かめる
    $head = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($part), 0, 15)
    if ($head -ne 'SQLite format 3') { Remove-Item $part; throw 'コピーした控えが壊れています' }
    Move-Item $part $file
    Write-Log "控えをコピーしました: $(Split-Path $file -Leaf)"
    # 古いものから消して、$Keep 日分を残す
    Get-ChildItem $Dir -Filter 'frontier-*.db' | Sort-Object Name -Descending | Select-Object -Skip $Keep | Remove-Item
  }
} catch {
  Write-Log "控え: $_"
  Show-Notice 'FD2ZPフロンティアの控え' "控えをこの PC にコピーできませんでした: $_"
}
