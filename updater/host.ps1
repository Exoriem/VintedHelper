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

function Invoke-Update([string]$cmd) {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) { return @{ ok = $false; error = 'no-git' } }
    if ($cmd -eq 'check') {
        git -C $repo fetch --quiet 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 0) { return @{ ok = $false; error = 'fetch' } }
    } elseif ($cmd -eq 'update') {
        git -C $repo pull --ff-only --quiet 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 0) { return @{ ok = $false; error = 'pull' } }
    } else {
        return @{ ok = $false; error = 'cmd' }
    }
    $json = git -C $repo show '@{upstream}:extension/manifest.json' 2>$null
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
