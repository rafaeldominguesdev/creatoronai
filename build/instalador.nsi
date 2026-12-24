; Instalador do Windows: só pra pessoa que está usando, sem pedir senha de administrador.
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!define CHAVE "Software\Microsoft\Windows\CurrentVersion\Uninstall\CreatorOnAI"

Name "CreatorOnAI"
OutFile "${SAIDA}"
InstallDir "$LOCALAPPDATA\Programs\CreatorOnAI"
RequestExecutionLevel user
SetCompressor /SOLID lzma
VIProductVersion "${VERSAO}.0"
VIAddVersionKey "ProductName" "CreatorOnAI"
VIAddVersionKey "FileDescription" "Instalador do CreatorOnAI"
VIAddVersionKey "FileVersion" "${VERSAO}"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 Rafael Domingues. Licença MIT."

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\CreatorOnAI.exe"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"

; Com o app aberto (ou esperando numa sessão do Claude Code) os arquivos ficam presos.
!macro FecharApp
  nsExec::ExecToStack 'cmd /c tasklist /FI "IMAGENAME eq CreatorOnAI.exe" /NH | find /I "CreatorOnAI.exe"'
  Pop $0
  Pop $1
  ${If} $0 == 0
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "O CreatorOnAI está aberto ou ligado numa sessão do Claude Code. Salve seu projeto e clique em OK pra fechar e continuar." /SD IDOK IDOK +2
    Abort
    nsExec::Exec 'taskkill /F /IM CreatorOnAI.exe'
    Pop $0
    Sleep 1500
  ${EndIf}
!macroend

; Sempre na mesma pasta: o desinstalador apaga ela inteira.
Function .onInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\CreatorOnAI"
FunctionEnd

Section
  !insertmacro FecharApp
  ; Sobras da versão anterior: só as pastas que são do app.
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  SetOutPath "$INSTDIR"
  File /r "${ORIGEM}/*"
  WriteUninstaller "$INSTDIR\Desinstalar.exe"
  CreateShortcut "$SMPROGRAMS\CreatorOnAI.lnk" "$INSTDIR\CreatorOnAI.exe"

  ; Duplo clique num projeto .creator
  WriteRegStr HKCU "Software\Classes\.creator" "" "CreatorOnAI.projeto"
  WriteRegStr HKCU "Software\Classes\CreatorOnAI.projeto" "" "Projeto do CreatorOnAI"
  WriteRegStr HKCU "Software\Classes\CreatorOnAI.projeto\DefaultIcon" "" "$INSTDIR\CreatorOnAI.exe,0"
  WriteRegStr HKCU "Software\Classes\CreatorOnAI.projeto\shell\open\command" "" '"$INSTDIR\CreatorOnAI.exe" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  WriteRegStr HKCU "${CHAVE}" "DisplayName" "CreatorOnAI"
  WriteRegStr HKCU "${CHAVE}" "DisplayVersion" "${VERSAO}"
  WriteRegStr HKCU "${CHAVE}" "DisplayIcon" "$INSTDIR\CreatorOnAI.exe"
  WriteRegStr HKCU "${CHAVE}" "Publisher" "Rafael Domingues"
  WriteRegStr HKCU "${CHAVE}" "UninstallString" '"$INSTDIR\Desinstalar.exe"'
  WriteRegStr HKCU "${CHAVE}" "QuietUninstallString" '"$INSTDIR\Desinstalar.exe" /S'
  WriteRegDWORD HKCU "${CHAVE}" "NoModify" 1
  WriteRegDWORD HKCU "${CHAVE}" "NoRepair" 1
SectionEnd

; Os projetos, os ajustes e as cópias automáticas da pessoa ficam.
Section "Uninstall"
  !insertmacro FecharApp
  RMDir /r "$INSTDIR"
  Delete "$SMPROGRAMS\CreatorOnAI.lnk"
  DeleteRegKey HKCU "Software\Classes\.creator"
  DeleteRegKey HKCU "Software\Classes\CreatorOnAI.projeto"
  DeleteRegKey HKCU "${CHAVE}"
SectionEnd
