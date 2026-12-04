' Starts the IMPEX executive controller daemon with no window (used by scripts/executive-task.ps1).
' Arguments: <node.exe> <repository folder> <log file>. Fixed command; nothing else is run.
If WScript.Arguments.Count <> 3 Then WScript.Quit 2
Dim node, repo, logFile, q, cmd
node = WScript.Arguments(0)
repo = WScript.Arguments(1)
logFile = WScript.Arguments(2)
q = Chr(34)
cmd = "cmd /d /c " & q & q & node & q & " " & q & repo & "\src\cli\executive.ts" & q & " daemon --dashboard >> " & q & logFile & q & " 2>&1" & q
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = repo
shell.Run cmd, 0, False
