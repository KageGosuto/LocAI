; Installs LocAI for the current user. LocAI also runs this for its own updates, with /S /UPDATE. Built with PARTS_KEPT it is the small
; file for updates, which leaves out Blender and Godot and keeps those that are there.
; Chats, models and settings are kept in %LOCALAPPDATA%\LocAI and are never touched here.
Unicode true
!include MUI2.nsh
!include x64.nsh
!include FileFunc.nsh
!include LogicLib.nsh
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\LocAI"
Name "LocAI"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\LocAI"
RequestExecutionLevel user
; Not one solid block, because Blender alone would make it larger than makensis can hold.
SetCompressor lzma
SetCompressorDictSize 32
; A file that can't be written ends the installation instead of being left out.
AllowSkipFiles off
Var update
Var reopen
Var from
Var to
Var aside
Var name
Var bad
Var back
Var half
VIProductVersion "${VERSION}.0"
VIAddVersionKey ProductName "LocAI"
VIAddVersionKey FileDescription "LocAI setup"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey LegalCopyright ""
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\LocAI.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; Windows won't open a running program for writing, so this finds out whether LocAI is still open.
!macro CLOSED un
Function ${un}Closed
  StrCpy $1 0
  again:
  IfFileExists "$INSTDIR\LocAI.exe" 0 done
  ClearErrors
  FileOpen $0 "$INSTDIR\LocAI.exe" a
  IfErrors 0 free
  ; LocAI asked for this itself and is closing. It gets a minute.
  ${If} $update == 1
    IntOp $1 $1 + 1
    ${If} $1 > 120
      Abort
    ${EndIf}
    Sleep 500
    Goto again
  ${EndIf}
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "LocAI is still running. Quit it from its icon near the clock, then choose Retry." /SD IDCANCEL IDRETRY again
  Abort
  free:
  FileClose $0
  done:
FunctionEnd
!macroend
!insertmacro CLOSED ""
!insertmacro CLOSED "un."

; Two of these at the same time would get in each other's way.
!macro ALONE
  System::Call 'kernel32::CreateMutex(p 0, i 0, t "LocAI setup") p .r1 ?e'
  Pop $0
  ${If} $0 = 183
    MessageBox MB_ICONSTOP "LocAI is being installed or updated right now. Try again in a minute." /SD IDOK
    Abort
  ${EndIf}
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "LocAI needs 64-bit Windows."
    Abort
  ${EndIf}
  !insertmacro ALONE
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/UPDATE" $1
  ${IfNot} ${Errors}
    StrCpy $update 1
    ReadEnvStr $reopen LOCAI_REOPEN
  ${EndIf}
!ifdef PARTS_KEPT
  ${IfNot} ${FileExists} "$INSTDIR\resources\godot\version.txt"
    MessageBox MB_ICONSTOP "This file only updates a LocAI that is already installed. Get the setup file instead." /SD IDOK
    Abort
  ${EndIf}
!endif
FunctionEnd
Function un.onInit
  !insertmacro ALONE
FunctionEnd

; Renames $R0 to $R1. A virus scanner can hold a new file for a moment, so it tries for ten seconds.
Function Shift
  StrCpy $R2 0
  again:
  ClearErrors
  Rename "$R0" "$R1"
  IfErrors 0 done
  IntOp $R2 $R2 + 1
  ${If} $R2 > 20
    StrCpy $bad 1
    Goto done
  ${EndIf}
  Sleep 500
  Goto again
  done:
FunctionEnd

; Moves everything in $from to $to, except Blender, Godot and the folders this file works with. What is in the way goes to $aside.
Function MoveAll
  FindFirst $R3 $name "$from\*.*"
  ${DoWhile} $name != ""
    ${If} $name != "."
    ${AndIf} $name != ".."
    ${AndIf} $name != "resources"
    ${AndIf} $name != "blender"
    ${AndIf} $name != "godot"
    ${AndIf} $name != "aside"
      ${If} ${FileExists} "$to\$name"
        StrCpy $R0 "$to\$name"
        StrCpy $R1 "$aside\$name"
        Call Shift
      ${EndIf}
      ${If} $bad != 1
        StrCpy $R0 "$from\$name"
        StrCpy $R1 "$to\$name"
        Call Shift
      ${EndIf}
      ${If} $bad == 1
        ; On the way back everything that can go back does.
        ${If} $back != 1
          ${ExitDo}
        ${EndIf}
        StrCpy $bad 0
      ${EndIf}
    ${EndIf}
    FindNext $R3 $name
  ${Loop}
  FindClose $R3
FunctionEnd
!macro MOVEALL FROM TO ASIDE
  StrCpy $from "${FROM}"
  StrCpy $to "${TO}"
  StrCpy $aside "${ASIDE}"
  Call MoveAll
!macroend

Function Reopen
  ${If} $reopen != ""
    SetOutPath "$INSTDIR"
    Exec '"$INSTDIR\LocAI.exe" $reopen'
  ${EndIf}
FunctionEnd
Function .onInstSuccess
  Call Reopen
FunctionEnd
; Until the new files are swapped in, the LocAI that was there still works.
Function .onInstFailed
  SetOutPath "$TEMP"
  RMDir /r "$INSTDIR\new"
  Call Reopen
FunctionEnd

Section
  Call Closed
  ; Everything is unpacked beside the old version first, so a full disk or a power cut can't leave half a LocAI behind.
  RMDir /r "$INSTDIR\new"
  RMDir /r "$INSTDIR\old"
  SetOutPath "$INSTDIR\new"
  File /r /x blender /x godot "${APP}${SEP}*"
  SetOutPath "$INSTDIR"
  Call Closed
  CreateDirectory "$INSTDIR\old\resources"
  CreateDirectory "$INSTDIR\old\aside"
  CreateDirectory "$INSTDIR\resources"
  StrCpy $bad 0
  !insertmacro MOVEALL "$INSTDIR\resources" "$INSTDIR\old\resources" "$INSTDIR\old\aside"
  ${If} $bad != 1
    StrCpy $half 1
    !insertmacro MOVEALL "$INSTDIR\new\resources" "$INSTDIR\resources" "$INSTDIR\old\aside"
  ${EndIf}
  ${If} $bad != 1
    !insertmacro MOVEALL "$INSTDIR\new" "$INSTDIR" "$INSTDIR\old"
  ${EndIf}
  ${If} $bad == 1
    ; Something holds a file. The old version goes back in place.
    StrCpy $bad 0
    StrCpy $back 1
    CreateDirectory "$INSTDIR\new\aside\resources"
    ; By then only new files are in resources, unless it stopped while the old ones were still being moved out.
    ${If} $half == 1
      CreateDirectory "$INSTDIR\new\aside\taken"
      !insertmacro MOVEALL "$INSTDIR\resources" "$INSTDIR\new\aside\taken" "$INSTDIR\new\aside\resources"
    ${EndIf}
    !insertmacro MOVEALL "$INSTDIR\old\resources" "$INSTDIR\resources" "$INSTDIR\new\aside\resources"
    !insertmacro MOVEALL "$INSTDIR\old" "$INSTDIR" "$INSTDIR\new\aside"
    MessageBox MB_ICONSTOP "LocAI's files are in use, so the version you have was kept. Restart Windows, then try again." /SD IDOK
    Abort
  ${EndIf}
  RMDir /r "$INSTDIR\new"
  RMDir /r "$INSTDIR\old"
!ifndef PARTS_KEPT
  RMDir /r "$INSTDIR\resources\godot"
  RMDir /r "$INSTDIR\resources\blender"
  SetOutPath "$INSTDIR\resources"
  File /nonfatal /r "${APP}${SEP}resources${SEP}godot"
  SetOutPath "$INSTDIR"
!ifdef BLENDER
  ; Blender goes in as the package that its makers published, and Windows' own tar unpacks it.
  DetailPrint "Adding Blender"
  SetCompress off
  File "/oname=$INSTDIR\resources\blender.zip" "${BLENDER}"
  SetCompress auto
  CreateDirectory "$INSTDIR\resources\blender"
  nsExec::ExecToLog '"$WINDIR\Sysnative\tar.exe" -xf "$INSTDIR\resources\blender.zip" -C "$INSTDIR\resources\blender" --strip-components 1'
  Pop $0
  Delete "$INSTDIR\resources\blender.zip"
  ${If} $0 != 0
    RMDir /r "$INSTDIR\resources\blender"
    MessageBox MB_ICONEXCLAMATION "Blender couldn't be unpacked. There may be too little space left. LocAI works without it. To add it, make room and install LocAI again." /SD IDOK
  ${EndIf}
!endif
!endif
  WriteUninstaller "$INSTDIR\Uninstall LocAI.exe"
  CreateShortcut "$SMPROGRAMS\LocAI.lnk" "$INSTDIR\LocAI.exe"
  ; An update doesn't bring back an icon that the person took off the desktop.
  ${If} $update != 1
    CreateShortcut "$DESKTOP\LocAI.lnk" "$INSTDIR\LocAI.exe"
  ${EndIf}
  WriteRegStr HKCU "${KEY}" DisplayName "LocAI"
  WriteRegStr HKCU "${KEY}" DisplayVersion "${VERSION}"
  WriteRegStr HKCU "${KEY}" DisplayIcon "$INSTDIR\LocAI.exe"
  WriteRegStr HKCU "${KEY}" UninstallString '"$INSTDIR\Uninstall LocAI.exe"'
  WriteRegDWORD HKCU "${KEY}" NoModify 1
  WriteRegDWORD HKCU "${KEY}" NoRepair 1
SectionEnd

Section Uninstall
  IfFileExists "$INSTDIR\LocAI.exe" +2
  Abort
  Call un.Closed
  Delete "$SMPROGRAMS\LocAI.lnk"
  Delete "$DESKTOP\LocAI.lnk"
  ; The entry that starts LocAI at sign-in, and what Windows noted about it. It goes before the large folders, which take a moment.
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "LocAI"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "LocAI"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
