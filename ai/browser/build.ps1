# Zig 0.14.1 を使って自己対局AIの配布候補を作る。既存の配布物には上書きしない。
[CmdletBinding()]
param([Parameter(Mandatory)] [string] $Zig, [string] $OutputFolder = 'data/web-candidate', [switch] $A50, [switch] $Replies, [switch] $OneFlip, [switch] $Twin, [switch] $LongGame, [switch] $CheckReply)
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Split-Path $PSScriptRoot -Parent)
try {
  $compiler = (Resolve-Path -LiteralPath $Zig).Path
  if ((& $compiler version) -ne '0.14.1') { throw 'Expected Zig 0.14.1' }
  $root = Split-Path -Parent $compiler
  $build = (New-Item -ItemType Directory -Path $OutputFolder -Force).FullName
  $shape, $model, $name, $player = @(), 'lab/seed-b/s040', 'b40', 'player'
  if ($A50) {
    $shape, $model, $name, $player = @('-DFRONTIER_LARGE'), 'lab/school-a/s050', 'a50', 'a50'
  }
  $headers = 'engine'
  if ($CheckReply) {
    if ($Twin -or $Replies -or $OneFlip -or -not $LongGame) { throw 'Use -CheckReply -LongGame' }
    $headers = & .venv/Scripts/python.exe -B -c "from frontier.reply_build import headers; print(headers())"
    if ($LASTEXITCODE -or -not (Test-Path -LiteralPath "$headers/rules.hpp")) { throw 'Missing check-reply rules' }
    $shape += @('-DFRONTIER_REPLIES','-DFRONTIER_CHECK_REPLY')
  } elseif ($Twin) {
    if ($Replies -or $OneFlip) { throw 'Select only one research engine' }
    $headers = & .venv/Scripts/python.exe -B -c "from frontier.twin_build import headers; print(headers())"
    if ($LASTEXITCODE -or -not (Test-Path -LiteralPath "$headers/rules.hpp")) { throw 'Missing two-king rules' }
    $shape += @('-DFRONTIER_REPLIES','-DFRONTIER_TWIN')
    $player = "twin-$name"
  } elseif ($OneFlip) {
    if ($Replies) { throw 'Select only one research engine' }
    $headers = & .venv/Scripts/python.exe -B -c "from frontier.one_build import headers; print(headers())"
    if ($LASTEXITCODE -or -not (Test-Path -LiteralPath "$headers/rules.hpp")) { throw 'Missing one-flip rules' }
    $shape += @('-DFRONTIER_REPLIES','-DFRONTIER_SINGLE_FLIP')
    $player = "one-$name"
  } elseif ($Replies) {
    $headers = & .venv/Scripts/python.exe -B -c "from frontier.even_build import headers; print(headers())"
    if ($LASTEXITCODE -or -not (Test-Path -LiteralPath "$headers/rules.hpp")) { throw 'Missing reply rules' }
    $shape += '-DFRONTIER_REPLIES'
    $player = "reply-$name"
  }
  if ($LongGame) {
    if (-not ($Twin -or $CheckReply)) { throw 'Use -Twin or -CheckReply with -LongGame' }
    # 長い実戦だけ別のWeb用ビルドで指す。学習や確認戦のソース・重みはそのままにする。
    $longHeaders = (New-Item -ItemType Directory -Path (Join-Path $build 'long-headers') -Force).FullName
    foreach ($f in (Get-ChildItem -LiteralPath $headers -File -Filter '*.hpp')) {
      $out = Join-Path $longHeaders $f.Name
      if ($f.Name -eq 'rules.hpp') {
        $src = [IO.File]::ReadAllText($f.FullName)
        $limits = 'HMAX = 400, MAXPLY = 400;'
        if (-not $src.Contains($limits)) { throw 'Research limit not found' }
        [IO.File]::WriteAllText($out, $src.Replace($limits, 'HMAX = 4096, MAXPLY = 4096;'), [Text.UTF8Encoding]::new($false))
      } else {
        Copy-Item -LiteralPath $f.FullName -Destination $out
      }
    }
    $headers = $longHeaders
    $player = if ($CheckReply) { "check-$name" } else { "long-$name" }
  }
  $oldGlobal = $env:ZIG_GLOBAL_CACHE_DIR
  $oldLocal = $env:ZIG_LOCAL_CACHE_DIR
  try {
    $env:ZIG_GLOBAL_CACHE_DIR = Join-Path $build 'zig-cache'
    $env:ZIG_LOCAL_CACHE_DIR = Join-Path $build 'zig-local'
    & $compiler c++ @shape -O3 -std=c++20 -target wasm32-wasi -fno-exceptions -fno-rtti -ffp-contract=off -msimd128 -mexec-model=reactor '-Wl,--strip-all' '-Wl,-z,stack-size=2097152' "-I$headers" browser/player.cpp -o "$build/$player.wasm"
    if ($LASTEXITCODE) { throw 'Wasm build failed' }
  } finally {
    $env:ZIG_GLOBAL_CACHE_DIR = $oldGlobal
    $env:ZIG_LOCAL_CACHE_DIR = $oldLocal
  }
  & .venv/Scripts/python.exe -B -m frontier.portable $model "$build/$name.bin"
  if ($LASTEXITCODE) { throw 'Model export failed' }
  $files = @('LICENSE', 'lib/libcxx/LICENSE.TXT','lib/libcxxabi/LICENSE.TXT','lib/libunwind/LICENSE.TXT',
    'lib/libc/wasi/LICENSE','lib/libc/wasi/LICENSE-APACHE','lib/libc/wasi/LICENSE-APACHE-LLVM',
    'lib/libc/wasi/LICENSE-MIT','lib/libc/wasi/libc-bottom-half/cloudlibc/LICENSE',
    'lib/libc/wasi/libc-top-half/musl/COPYRIGHT')
  $notices = @("Third-party notices for the optional Frontier web opponent","Zig 0.14.1 / LLVM / WASI libc","")
  foreach ($file in $files) {
    $license=[IO.File]::ReadAllText((Join-Path $root $file)).Replace("`r`n","`n")
    $notices += @("------- $file -------", $license.TrimEnd(), "")
  }
  $text=($notices -join "`n") -replace "(?m)[ \t]+$",""
  [IO.File]::WriteAllText("$build/ai-notices.txt",$text,[Text.UTF8Encoding]::new($false))
  Get-FileHash -Algorithm SHA256 "$build/$player.wasm","$build/$name.bin","$build/ai-notices.txt"
} finally { Pop-Location }
