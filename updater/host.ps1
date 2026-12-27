# Native messaging host: the browser starts it, sends one JSON message
# ({"cmd":"check"} or {"cmd":"update"}), gets one JSON reply. Keep this file ASCII.
$ErrorActionPreference = 'Continue'
$env:GIT_TERMINAL_PROMPT = '0'
$repo = Split-Path -Parent $PSScriptRoot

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

# Updates always come from main, whatever branch the folder was cloned from.
function Invoke-Update([string]$cmd) {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { return @{ ok = $false; error = 'no-git' } }
    $why = Invoke-Git fetch --quiet origin main
    if ($why) { return @{ ok = $false; error = 'fetch'; detail = $why } }
    if ($cmd -eq 'update') {
        $why = Invoke-Git checkout --quiet main
        if (-not $why) { $why = Invoke-Git merge --ff-only --quiet origin/main }
        if ($why) { return @{ ok = $false; error = 'pull'; detail = $why } }
    } elseif ($cmd -ne 'check') {
        return @{ ok = $false; error = 'cmd' }
    }
    $json = git -C $repo show 'origin/main:extension/manifest.json' 2>$null
    if ($LASTEXITCODE -ne 0) { return @{ ok = $false; error = 'fetch' } }
    $m = [regex]::Match(($json -join "`n"), '"version"\s*:\s*"([\d.]+)"')
    return @{ ok = $true; latest = $m.Groups[1].Value }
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
