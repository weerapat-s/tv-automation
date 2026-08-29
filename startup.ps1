# TV Automation boot sequence
#
# Everything the show needs, brought up in an order that actually works:
#
#   1. control server (4600)
#   2. wait until it is listening — OBS must not load the overlay Browser
#      Source before this, or the source sits on a connection-refused page
#      for the rest of the session and no graphic ever appears
#   3. OBS (4455)
#   4. OBS Deck (4500) and the watchdog
#   5. the control panel, in its own browser window
#
# Run from the Desktop shortcut via start-boot.vbs (hidden window).
# Skip the panel window by creating no-autoopen.txt in this folder.

$ErrorActionPreference = 'SilentlyContinue'

$root       = 'C:\Users\weerapat\tv-automation'
$logFile    = Join-Path $root 'startup.log'
$noOpenFile = Join-Path $root 'no-autoopen.txt'
$obsExe     = 'C:\Program Files\obs-studio\bin\64bit\obs64.exe'
$obsDir     = 'C:\Program Files\obs-studio\bin\64bit'
$panelUrl   = 'http://localhost:4600/index.html'

function Write-Log($msg) {
    $line = "{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
    Add-Content -Path $logFile -Value $line -Encoding utf8
    try {
        $lines = Get-Content $logFile
        if ($lines.Count -gt 400) { $lines[-200..-1] | Set-Content $logFile -Encoding utf8 }
    } catch {}
}

function Test-Port($port) {
    try { Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop | Out-Null; return $true }
    catch { return $false }
}

function Wait-Port($port, $timeoutSeconds) {
    for ($i = 0; $i -lt $timeoutSeconds; $i++) {
        if (Test-Port $port) { return $true }
        Start-Sleep -Seconds 1
    }
    return $false
}

Write-Log '--- boot sequence start ---'

# Shutting the rig down leaves the watchdog paused, otherwise it would fight
# the shutdown and bring OBS straight back. Starting up means we want it
# guarding again, so the pause is lifted here rather than being remembered
# across a boot.
$watchdogOff = Join-Path $root 'watchdog-off.txt'
if (Test-Path $watchdogOff) {
    Remove-Item $watchdogOff -Force
    Write-Log 'watchdog un-paused'
}

# --- 1. control server ---
if (Test-Port 4600) {
    Write-Log 'server already listening on 4600'
} else {
    Start-Process -FilePath 'node' -ArgumentList 'server.js' -WorkingDirectory $root -WindowStyle Hidden
    if (Wait-Port 4600 30) { Write-Log 'server up on 4600' }
    else { Write-Log 'WARNING: server did not come up within 30s' }
}

# --- 2. OBS ---
if (Get-Process -Name obs64 -ErrorAction SilentlyContinue) {
    Write-Log 'OBS already running'
} else {
    # A sentinel left by an unclean exit puts the next start on the "Crash
    # Detected" dialog: the process runs, the WebSocket never binds, and every
    # control page is dead while looking healthy.
    $sentinelDir = Join-Path $env:APPDATA 'obs-studio\.sentinel'
    if (Test-Path $sentinelDir) {
        $stale = @(Get-ChildItem $sentinelDir -File -ErrorAction SilentlyContinue)
        if ($stale.Count -gt 0) {
            $stale | Remove-Item -Force -ErrorAction SilentlyContinue
            Write-Log "cleared $($stale.Count) stale OBS sentinel file(s)"
        }
    }
    Start-Process -FilePath $obsExe -WorkingDirectory $obsDir -ArgumentList '--disable-shutdown-check'
    if (Wait-Port 4455 90) { Write-Log 'OBS WebSocket up on 4455' }
    else { Write-Log 'WARNING: OBS WebSocket 4455 not up within 90s' }
}

# --- 3. OBS Deck ---
# Its own project, but it talks to the same OBS and the shutdown shortcut
# closes it, so it belongs in the same start-up.
$deckExe = 'C:\Users\weerapat\AppData\Local\Programs\OBS Deck\OBS Deck.exe'
if (Get-Process -Name 'OBS Deck' -ErrorAction SilentlyContinue) {
    Write-Log 'OBS Deck already running'
} elseif (Test-Path $deckExe) {
    Start-Process -FilePath $deckExe -WorkingDirectory (Split-Path $deckExe)
    Write-Log 'OBS Deck started'
}

# --- 4. watchdog ---
# It used to live in the Startup folder; now that nothing auto-starts, it comes
# up with the rest of the rig. Launching it a second time is harmless — the
# script holds a global mutex and a duplicate exits on its own.
Start-Process 'wscript.exe' -ArgumentList "`"$(Join-Path $root 'start-watchdog.vbs')`""
Write-Log 'watchdog started'

# --- 5. control panel window ---
if (Test-Path $noOpenFile) {
    Write-Log 'panel auto-open skipped (no-autoopen.txt present)'
} else {
    $chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
    $edge   = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
    # --app gives a plain window with no tabs or address bar, so it reads as
    # the control panel rather than a browser. Same profile every time, so the
    # saved OBS password and the "Remember" tick survive a reboot.
    if (Test-Path $chrome)    { Start-Process $chrome -ArgumentList "--app=$panelUrl" }
    elseif (Test-Path $edge)  { Start-Process $edge   -ArgumentList "--app=$panelUrl" }
    else                      { Start-Process $panelUrl }
    Write-Log 'panel window opened'
}

Write-Log '--- boot sequence done ---'
