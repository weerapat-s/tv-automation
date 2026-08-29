' Starts the TV Automation server with no console window.
' Launched from the Startup folder so the control panel is reachable
' (http://<pc-ip>:4600) as soon as the PC is logged in.
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = "C:\Users\weerapat\tv-automation"
shell.Run "node server.js", 0, False
