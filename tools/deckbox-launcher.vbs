' Starts Deckbox with no window and keeps it running.
'  - restarts it 10 s after it stops (the Ulanzi unplugged, PhoneBox restarting, a crash...)
'  - stops for good when another Deckbox is already running (exit code 3)
'  - log: %APPDATA%\Deckbox\deckbox.log (the previous one is kept as deckbox.old.log above 1 MB)
' Started at sign-in by the "Deckbox" shortcut in the Startup folder (tools/install-autostart.ps1).
Option Explicit
Dim sh, fs, here, app, node, logDir, logFile, code, q
Set sh = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
q = Chr(34)

here = fs.GetParentFolderName(WScript.ScriptFullName)
app = fs.BuildPath(fs.GetParentFolderName(here), "src\app.js")
node = sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe"
If Not fs.FileExists(node) Then node = "node"
logDir = sh.ExpandEnvironmentStrings("%APPDATA%") & "\Deckbox"
If Not fs.FolderExists(logDir) Then fs.CreateFolder logDir
logFile = logDir & "\deckbox.log"

Do
  If fs.FileExists(logFile) Then
    If fs.GetFile(logFile).Size > 1048576 Then
      If fs.FileExists(logDir & "\deckbox.old.log") Then fs.DeleteFile logDir & "\deckbox.old.log"
      fs.MoveFile logFile, logDir & "\deckbox.old.log"
    End If
  End If
  ' 0 = hidden window, True = wait until it ends
  code = sh.Run("cmd /c " & q & q & node & q & " " & q & app & q & " >> " & q & logFile & q & " 2>&1" & q, 0, True)
  If code = 3 Then Exit Do
  WScript.Sleep 10000
Loop
