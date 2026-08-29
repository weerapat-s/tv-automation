' Runs watchdog.ps1 with no visible window.
' Placed in the Startup folder so OBS and the control server are kept alive
' from login onwards without anyone having to remember to start it.
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = "C:\Users\weerapat\tv-automation"
shell.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""C:\Users\weerapat\tv-automation\watchdog.ps1""", 0, False
