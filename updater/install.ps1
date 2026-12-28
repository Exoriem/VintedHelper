# Registers the update helper for the current user. No admin rights needed. Keep ASCII.
$ErrorActionPreference = 'Stop'
$name = 'com.exoriem.vintedhelper'
$manifest = Join-Path $PSScriptRoot 'host.json'
$json = @{
    name = $name
    description = 'Vinted Helper updater'
    path = (Join-Path $PSScriptRoot 'host.bat')
    type = 'stdio'
    allowed_origins = @('chrome-extension://bdpbpnhddfbceeamihefmigjhkcadhhg/')
} | ConvertTo-Json
[IO.File]::WriteAllText($manifest, $json)
foreach ($browser in 'Google\Chrome', 'Chromium', 'Microsoft\Edge', 'BraveSoftware\Brave-Browser') {
    $key = "HKCU:\Software\$browser\NativeMessagingHosts\$name"
    New-Item -Path $key -Force | Out-Null
    Set-Item -Path $key -Value $manifest
}
Write-Host 'Gotowe. Przycisk aktualizacji w rozszerzeniu juz dziala.'
Write-Host 'Done. The update button in the extension works now.'
