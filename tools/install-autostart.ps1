# Start Deckbox at sign-in: a "Deckbox" shortcut in your Startup folder that runs tools\deckbox-launcher.vbs.
# Also turns off Ulanzi Studio's own autostart (both can't drive the deck); turn it back on in
# Task Manager > Startup apps, or run this script with -Uninstall.
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'

$startup = [Environment]::GetFolderPath('Startup')
$link = Join-Path $startup 'Deckbox.lnk'
$launcher = Join-Path $PSScriptRoot 'deckbox-launcher.vbs'
$approved = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run'

# Task Manager's on/off switch for a Run entry: 12 bytes, first byte 2 = on, 3 = off
function Set-StartupEntry([string]$Name, [bool]$Enabled) {
    if (-not (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name $Name -ErrorAction SilentlyContinue)) { return }
    if (-not (Test-Path $approved)) { New-Item -Path $approved -Force | Out-Null }
    $bytes = [byte[]](@([byte]$(if ($Enabled) { 2 } else { 3 })) + (,[byte]0 * 11))
    Set-ItemProperty -Path $approved -Name $Name -Value $bytes -Type Binary
    Write-Host "$Name al iniciar Windows: $(if ($Enabled) { 'activado' } else { 'desactivado' })"
}

if ($Uninstall) {
    if (Test-Path $link) { Remove-Item $link -Force; Write-Host "Quitado: $link" }
    Set-StartupEntry 'UlanziDeck' $true
    return
}

$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($link)
$sc.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
$sc.Arguments = '"' + $launcher + '"'
$sc.WorkingDirectory = Split-Path $PSScriptRoot
$sc.Description = 'Deckbox: Ulanzi D200 + PhoneBox'
$sc.Save()
Write-Host "Creado: $link"
Set-StartupEntry 'UlanziDeck' $false
