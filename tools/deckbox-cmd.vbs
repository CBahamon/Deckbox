' Send one command to Deckbox's local control API without opening a window.
' Used by PhoneBox shortcuts: wscript.exe deckbox-cmd.vbs page/game
If WScript.Arguments.Count < 1 Then WScript.Quit 1
Dim http
Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
On Error Resume Next
http.setTimeouts 1000, 1000, 2000, 2000
http.Open "POST", "http://127.0.0.1:8791/" & WScript.Arguments(0), False
http.Send ""
If Err.Number <> 0 Then WScript.Quit 2
WScript.Quit 0
