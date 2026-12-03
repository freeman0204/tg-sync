; Установщик TG Sync — собирается нативным makensis (без wine).
; Ставит туда же и с тем же ключом, что и прошлые версии (electron-builder), поэтому обновляет их поверх.
Unicode true
ManifestDPIAware true
ManifestSupportedOS all
!addplugindir /x86-unicode "${PLUGINS}"

!define APP_NAME "TG Sync"
!define APP_ID "dev.artflow.tgsync"
!define GUID "31a18430-c31f-51e1-971a-683bf7e37d45"
!define UKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${GUID}"
!define EXE "TG Sync.exe"

Name "${APP_NAME}"
OutFile "..\dist\TG-Sync-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\tg-sync"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "TG Sync ${VERSION} · artflow.dev"
ShowInstDetails nevershow
ShowUninstDetails nevershow
AutoCloseWindow true

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "TG Sync"
VIAddVersionKey "FileDescription" "Установщик TG Sync"
VIAddVersionKey "CompanyName" "artflow.dev"
VIAddVersionKey "LegalCopyright" "artflow.dev"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

!include "MUI2.nsh"
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_INSTFILESPAGE_COLORS "000000 FFFFFF"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"

Section "Install"
  SetDetailsPrint textonly
  DetailPrint "Закрываю TG Sync, если запущен…"
  nsExec::Exec 'taskkill /f /im "${EXE}"'
  Sleep 1000
  DetailPrint "Копирую файлы…"
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  File /r "..\dist\win-unpacked\*.*"
  WriteUninstaller "$INSTDIR\Uninstall TG Sync.exe"

  CreateShortCut "$SMPROGRAMS\TG Sync.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0
  CreateShortCut "$DESKTOP\TG Sync.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0
  WinShell::SetLnkAUMI "$SMPROGRAMS\TG Sync.lnk" "${APP_ID}"
  WinShell::SetLnkAUMI "$DESKTOP\TG Sync.lnk" "${APP_ID}"

  WriteRegStr HKCU "Software\${GUID}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UKEY}" "DisplayName" "TG Sync ${VERSION}"
  WriteRegStr HKCU "${UKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UKEY}" "Publisher" "artflow.dev"
  WriteRegStr HKCU "${UKEY}" "DisplayIcon" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "${UKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UKEY}" "UninstallString" '"$INSTDIR\Uninstall TG Sync.exe" /currentuser'
  WriteRegStr HKCU "${UKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall TG Sync.exe" /currentuser /S'
  WriteRegDWORD HKCU "${UKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UKEY}" "EstimatedSize" ${SIZE_KB}
SectionEnd

Function .onInstSuccess
  Exec '"$INSTDIR\${EXE}"'
FunctionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /f /im "${EXE}"'
  Sleep 1000
  Delete "$SMPROGRAMS\TG Sync.lnk"
  Delete "$DESKTOP\TG Sync.lnk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.TG Sync"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UKEY}"
  DeleteRegKey HKCU "Software\${GUID}"
  ; настройки, вход и скачанная переписка остаются (как и в прошлых версиях)
SectionEnd
