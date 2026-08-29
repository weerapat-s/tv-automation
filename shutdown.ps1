# TV Automation shutdown
#
# The counterpart to startup.ps1: takes the whole rig down in the order that
# keeps it healthy for next time.
#
#   1. pause the watchdog and stop it — otherwise it sees OBS disappear and
#      immediately brings it back, and the shutdown turns into a fight;
#   2. close OBS through its window, so it removes its own sentinel file and
#      the next start doesn't sit on "OBS Studio Crash Detected";
#   3. close OBS Deck, the control-panel window, and the server.
#
# startup.ps1 deletes the pause file again, so shutting down today can't leave
# the rig unguarded tomorrow.

$ErrorActionPreference = 'SilentlyContinue'

$root      = 'C:\Users\weerapat\tv-automation'
$logFile   = Join-Path $root 'startup.log'
$pauseFile = Join-Path $root 'watchdog-off.txt'
$deckExe   = 'C:\Users\weerapat\AppData\Local\Programs\OBS Deck\OBS Deck.exe'

function Write-Log($msg) {
    $line = "{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
    Add-Content -Path $logFile -Value $line -Encoding utf8
}

Write-Log '--- shutdown start ---'

# --- 1. watchdog out of the way first ---
Set-Content -Path $pauseFile -Value 'paused: rig shut down on purpose' -Encoding utf8
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
    Where-Object { $_.CommandLine -like '*watchdog.ps1*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Write-Log 'watchdog paused and stopped'

# --- 2. OBS, through the window so it exits cleanly ---
$obs = Get-Process -Name obs64 -ErrorAction SilentlyContinue
if ($obs) {
    $obs | ForEach-Object { $_.CloseMainWindow() | Out-Null }
    for ($i = 0; $i -lt 15; $i++) {
        Start-Sleep -Seconds 1
        if (-not (Get-Process -Name obs64 -ErrorAction SilentlyContinue)) { break }
    }
    # Only as a last resort: a forced kill is exactly what leaves the sentinel
    # behind that breaks the next start.
    $left = Get-Process -Name obs64 -ErrorAction SilentlyContinue
    if ($left) {
        $left | Stop-Process -Force
        Get-ChildItem (Join-Path $env:APPDATA 'obs-studio\.sentinel') -File -ErrorAction SilentlyContinue |
            Remove-Item -Force
        Write-Log 'OBS did not close on its own - forced, sentinels cleared'
    } else {
        Write-Log 'OBS closed'
    }
} else {
    Write-Log 'OBS was not running'
}

# --- 3. everything that hangs off it ---
$deckName = [System.IO.Path]::GetFileNameWithoutExtension($deckExe)
Get-Process -Name $deckName -ErrorAction SilentlyContinue | ForEach-Object {
    if ($_.MainWindowHandle -ne 0) { $_.CloseMainWindow() | Out-Null }
}
Start-Sleep -Seconds 2
Get-Process -Name $deckName -ErrorAction SilentlyContinue | Stop-Process -Force

Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" |
    Where-Object { $_.CommandLine -like '*--app=http://localhost:4600*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -like '*server.js*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

Write-Log '--- shutdown done ---'
