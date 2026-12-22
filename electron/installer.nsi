; Installs LocAI for the current user. Chats, models and settings are kept in %LOCALAPPDATA%\LocAI and are never touched here.
Unicode true
!include MUI2.nsh
!include x64.nsh
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\LocAI"
Name "LocAI"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\LocAI"
RequestExecutionLevel user
; Not one solid block, because Blender alone would make it larger than makensis can hold.
SetCompressor lzma
SetCompressorDictSize 32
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
  again:
  IfFileExists "$INSTDIR\LocAI.exe" 0 done
  ClearErrors
  FileOpen $0 "$INSTDIR\LocAI.exe" a
  IfErrors 0 free
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "LocAI is still running. Quit it from its icon near the clock, then choose Retry." /SD IDCANCEL IDRETRY again
  Abort
  free:
  FileClose $0
  done:
FunctionEnd
!macroend
!insertmacro CLOSED ""
!insertmacro CLOSED "un."

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "LocAI needs 64-bit Windows."
    Abort
  ${EndIf}
FunctionEnd

Section
  Call Closed
  RMDir /r "$INSTDIR\resources"
  SetOutPath "$INSTDIR"
!ifdef BLENDER
  File /r /x blender "${APP}${SEP}*"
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
!else
  File /r "${APP}${SEP}*"
!endif
  WriteUninstaller "$INSTDIR\Uninstall LocAI.exe"
  CreateShortcut "$SMPROGRAMS\LocAI.lnk" "$INSTDIR\LocAI.exe"
  CreateShortcut "$DESKTOP\LocAI.lnk" "$INSTDIR\LocAI.exe"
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
