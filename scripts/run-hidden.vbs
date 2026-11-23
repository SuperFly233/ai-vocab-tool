Option Explicit

Dim shell, arguments, command, index, value
Set arguments = WScript.Arguments
If arguments.Count = 0 Then WScript.Quit 2

command = ""
For index = 0 To arguments.Count - 1
    value = arguments(index)
    If InStr(value, Chr(34)) <> 0 Then WScript.Quit 2
    If index > 0 Then command = command & " "
    command = command & Chr(34) & value & Chr(34)
Next

Set shell = CreateObject("WScript.Shell")
WScript.Quit shell.Run(command, 0, True)
