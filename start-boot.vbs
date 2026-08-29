' Runs the TV Automation boot sequence with no visible window.
' Placed in the Startup folder: brings up the control server, then OBS (in that
' order — the overlay Browser Source must not load before the server is
' listening), then opens the control panel window.
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = "C:\Users\weerapat\tv-automation"
shell.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""C:\Users\weerapat\tv-automation\startup.ps1""", 0, False
