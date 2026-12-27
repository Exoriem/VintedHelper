# Native messaging host: the browser starts it, sends one JSON message
# ({"cmd":"check"} or {"cmd":"update"}), gets one JSON reply. Keep this file ASCII.
$ErrorActionPreference = 'Continue'
$env:GIT_TERMINAL_PROMPT = '0'
$repo = Split-Path -Parent $PSScriptRoot
$rawManifest = 'https://raw.githubusercontent.com/Exoriem/VintedHelper/main/extension/manifest.json'
$zipUrl = 'https://github.com/Exoriem/VintedHelper/archive/refs/heads/main.zip'

function Read-Exact($stream, [int]$count) {
    $buf = New-Object byte[] $count
    $pos = 0
    while ($pos -lt $count) {
        $n = $stream.Read($buf, $pos, $count - $pos)
        if ($n -le 0) { exit 1 }
        $pos += $n
    }
    return ,$buf
}

# Runs git in the repository; returns $null on success or the reason it failed.
function Invoke-Git {
    $lines = @(git -C $repo @args 2>&1 | ForEach-Object { "$_" })
    if ($LASTEXITCODE -eq 0) { return $null }
    $why = @($lines | Where-Object { $_ -match '^(fatal|error):' }) + $lines + 'git' | Select-Object -First 1
    return $why.Substring(0, [Math]::Min(200, $why.Length))
}

function Get-Version($text) {
    return [regex]::Match(($text -join "`n"), '"version"\s*:\s*"([\d.]+)"').Groups[1].Value
}

# Folder made with "git clone". Updates always come from main, whatever branch it is on.
function Update-Clone([bool]$install) {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { return @{ ok = $false; error = 'no-git' } }
    $why = Invoke-Git fetch --quiet origin main
    if ($why) { return @{ ok = $false; error = 'fetch'; detail = $why } }
    if ($install) {
        $why = Invoke-Git checkout --quiet main
        if (-not $why) { $why = Invoke-Git merge --ff-only --quiet origin/main }
        if ($why) { return @{ ok = $false; error = 'pull'; detail = $why } }
    }
    $json = git -C $repo show 'origin/main:extension/manifest.json' 2>$null
    if ($LASTEXITCODE -ne 0) { return @{ ok = $false; error = 'fetch' } }
    return @{ ok = $true; latest = (Get-Version $json) }
}

# Plain folder from a downloaded ZIP: no git needed.
function Update-Folder([bool]$install) {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $failed = 'fetch'
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ('vinted-helper-' + [Guid]::NewGuid())
    try {
        if (-not $install) {
            $json = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 20 -Uri $rawManifest).Content
            return @{ ok = $true; latest = (Get-Version $json) }
        }
        $failed = 'pull'
        New-Item -ItemType Directory -Path $tmp | Out-Null
        $zip = Join-Path $tmp 'main.zip'
        Invoke-WebRequest -UseBasicParsing -TimeoutSec 60 -Uri $zipUrl -OutFile $zip
        Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $tmp 'x')
        $src = (Get-ChildItem -LiteralPath (Join-Path $tmp 'x') -Directory | Select-Object -First 1).FullName
        $manifest = Join-Path (Join-Path $src 'extension') 'manifest.json'
        $latest = Get-Version (Get-Content -Raw -LiteralPath $manifest)
        # The manifest goes last: a copy that breaks halfway must not look like the new version.
        $files = @(Get-ChildItem -LiteralPath $src -Recurse -File | Where-Object { $_.FullName -ne $manifest })
        foreach ($file in $files + (Get-Item -LiteralPath $manifest)) {
            $target = Join-Path $repo $file.FullName.Substring($src.Length + 1)
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
            Copy-Item -LiteralPath $file.FullName -Destination $target -Force
        }
        return @{ ok = $true; latest = $latest }
    } catch {
        return @{ ok = $false; error = $failed; detail = "$($_.Exception.Message)" }
    } finally {
        if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
    }
}

function Invoke-Update([string]$cmd) {
    if ($cmd -ne 'check' -and $cmd -ne 'update') { return @{ ok = $false; error = 'cmd' } }
    if (Test-Path -LiteralPath (Join-Path $repo '.git')) { return Update-Clone ($cmd -eq 'update') }
    return Update-Folder ($cmd -eq 'update')
}

$stdin = [Console]::OpenStandardInput()
$len = [BitConverter]::ToInt32((Read-Exact $stdin 4), 0)
if ($len -le 0 -or $len -gt 4096) { exit 1 }
$msg = [Text.Encoding]::UTF8.GetString((Read-Exact $stdin $len)) | ConvertFrom-Json

$out = [Text.Encoding]::UTF8.GetBytes((Invoke-Update ([string]$msg.cmd) | ConvertTo-Json -Compress))
$stdout = [Console]::OpenStandardOutput()
$stdout.Write([BitConverter]::GetBytes([int]$out.Length), 0, 4)
$stdout.Write($out, 0, $out.Length)
$stdout.Flush()
