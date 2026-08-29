' Takes the whole rig down with no visible window: OBS, OBS Deck, the control
' panel window and the server, with the watchdog stopped first so it doesn't
' bring OBS straight back. Started from the Desktop shortcut.
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = "C:\Users\weerapat\tv-automation"
shell.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""C:\Users\weerapat\tv-automation\shutdown.ps1""", 0, False
