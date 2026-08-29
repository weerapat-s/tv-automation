# TV Automation watchdog
#
# OBS has repeatedly gone down on this machine with no crash log, which during
# a live broadcast means the whole control system goes with it. This checks
# both OBS and the control server every few seconds and brings back whichever
# one is missing.
#
# To stop it interfering (e.g. you are deliberately closing OBS), create the
# file watchdog-off.txt in this folder — the loop then does nothing until it
# is removed.

$ErrorActionPreference = 'SilentlyContinue'

# One watchdog only. A second copy (a stray Startup run, a manual start) would
# race the first: both see OBS missing at the same moment and launch it twice.
$mutex = New-Object System.Threading.Mutex($false, 'Global\TVAutomationWatchdog')
if (-not $mutex.WaitOne(0)) { exit }

$root      = 'C:\Users\weerapat\tv-automation'
$pauseFile = Join-Path $root 'watchdog-off.txt'
$logFile   = Join-Path $root 'watchdog.log'
$obsExe    = 'C:\Program Files\obs-studio\bin\64bit\obs64.exe'
$obsDir    = 'C:\Program Files\obs-studio\bin\64bit'
$serverVbs = Join-Path $root 'start-tv-automation.vbs'

$intervalSeconds = 15

function Write-Log($msg) {
    $line = "{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
    Add-Content -Path $logFile -Value $line -Encoding utf8
    # keep the log from growing without bound
    try {
        $lines = Get-Content $logFile
        if ($lines.Count -gt 800) { $lines[-400..-1] | Set-Content $logFile -Encoding utf8 }
    } catch {}
}

function Test-Port($port) {
    try { Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop | Out-Null; return $true }
    catch { return $false }
}

# OBS writes a sentinel file per run and deletes it on a clean exit. Anything
# left behind by a crash or a force-kill makes the *next* start sit on an
# "OBS Studio Crash Detected" dialog — the process runs, the WebSocket never
# binds, and the whole control system is dead while looking healthy. This is
# what repeatedly killed the setup. Only ever called when OBS is not running,
# so every sentinel present is by definition stale.
function Clear-StaleSentinels {
    $dir = Join-Path $env:APPDATA 'obs-studio\.sentinel'
    if (-not (Test-Path $dir)) { return }
    $stale = @(Get-ChildItem $dir -File -ErrorAction SilentlyContinue)
    if ($stale.Count -gt 0) {
        $stale | Remove-Item -Force -ErrorAction SilentlyContinue
        Write-Log "cleared $($stale.Count) stale OBS sentinel file(s)"
    }
}

# Ask OBS to close properly first; it removes its own sentinel that way.
function Stop-ObsGracefully {
    $p = Get-Process -Name obs64 -ErrorAction SilentlyContinue
    if (-not $p) { return }
    $p | ForEach-Object { $_.CloseMainWindow() | Out-Null }
    for ($i = 0; $i -lt 10; $i++) {
        Start-Sleep -Seconds 1
        if (-not (Get-Process -Name obs64 -ErrorAction SilentlyContinue)) { return }
    }
    Get-Process -Name obs64 -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}

function Start-Obs {
    Clear-StaleSentinels
    Start-Process -FilePath $obsExe -WorkingDirectory $obsDir `
                  -ArgumentList '--disable-shutdown-check'
}

# How many consecutive checks OBS may be running with a dead WebSocket before
# it is treated as hung. Generous, because a normal start takes a while and
# restarting a healthy OBS mid-show would be far worse than waiting.
$maxWsFailures = 6
$wsFailures    = 0

Write-Log "watchdog started (checking every ${intervalSeconds}s)"

# Give the machine a moment after login before the first check, so this does
# not race the Startup entries that launch OBS and the server normally.
Start-Sleep -Seconds 40

while ($true) {
    if (Test-Path $pauseFile) {
        Start-Sleep -Seconds $intervalSeconds
        continue
    }

    # --- OBS ---
    $obs = Get-Process -Name obs64 -ErrorAction SilentlyContinue
    if (-not $obs) {
        Write-Log "OBS not running - restarting"
        # --disable-shutdown-check matters here: the watchdog restarts OBS
        # precisely when it died uncleanly, and without this OBS comes up
        # asking "run in Safe Mode?" and waits for a human — so the process
        # would be running while the WebSocket never binds.
        Start-Obs
        Start-Sleep -Seconds 25   # let it come up before judging it again
        $wsFailures = 0
    }
    else {
        # Running is not the same as working: OBS can sit on a dialog with the
        # WebSocket never bound, which looks healthy but leaves every control
        # page dead. Restart only after this has persisted.
        if (Test-Port 4455) {
            $wsFailures = 0
        }
        else {
            $wsFailures++
            if ($wsFailures -ge $maxWsFailures) {
                Write-Log "OBS running but WebSocket 4455 dead for $($wsFailures * $intervalSeconds)s - restarting OBS"
                Stop-ObsGracefully
                Start-Obs
                Start-Sleep -Seconds 25
                $wsFailures = 0
            }
        }
    }

    # --- control server ---
    if (-not (Test-Port 4600)) {
        Write-Log "TV Automation server (4600) down - restarting"
        Start-Process 'wscript.exe' -ArgumentList "`"$serverVbs`""
        Start-Sleep -Seconds 5
    }

    Start-Sleep -Seconds $intervalSeconds
}
