' Send one command to Deckbox's local control API without opening a window.
' Used by PhoneBox shortcuts:  wscript.exe deckbox-cmd.vbs page/game
'                             wscript.exe deckbox-cmd.vbs ytm-queue 5     (arguments are joined with "/")
If WScript.Arguments.Count < 1 Then WScript.Quit 1
Dim http, path, i
path = WScript.Arguments(0)
For i = 1 To WScript.Arguments.Count - 1
  path = path & "/" & WScript.Arguments(i)
Next
Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
On Error Resume Next
http.setTimeouts 1000, 1000, 2000, 2000
http.Open "POST", "http://127.0.0.1:8791/" & path, False
http.Send ""
If Err.Number <> 0 Then WScript.Quit 2
WScript.Quit 0
