; CompactLab 免 Python 独立安装版 NSIS 安装脚本
Unicode True

!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APP_NAME "CompactLab"
!define APP_DISPLAY_NAME "CompactLab 多媒体压缩实验室"
!define APP_VERSION "0.1.0"
!define APP_PUBLISHER "CompactLab"
!define APP_EXE "CompactLab.exe"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\CompactLab"

; 默认使用相对 compactlab\installer\ 的路径，换目录或换机器可直接编译，也支持 /D 覆写
!ifndef STAGE_DIR
  !define STAGE_DIR "..\..\_installer_build\stage"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "..\..\CompactLab_安装版_v0.1.0_Setup.exe"
!endif
!ifndef ICON_INSTALLER
  !define ICON_INSTALLER "..\src-tauri\icons\installer.ico"
!endif
!ifndef ICON_UNINSTALLER
  !define ICON_UNINSTALLER "..\src-tauri\icons\icon.ico"
!endif

Name "${APP_DISPLAY_NAME}"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\CompactLab"
InstallDirRegKey HKCU "Software\CompactLab" "InstallDir"
RequestExecutionLevel user
ShowInstDetails show
ShowUninstDetails show

SetCompressor /SOLID lzma
SetCompressorDictSize 32

VIProductVersion "0.1.0.0"
VIAddVersionKey /LANG=2052 "ProductName" "${APP_DISPLAY_NAME}"
VIAddVersionKey /LANG=2052 "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey /LANG=2052 "FileDescription" "${APP_DISPLAY_NAME} 安装程序（免 Python 独立版）"
VIAddVersionKey /LANG=2052 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=2052 "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "CompactLab"

!define MUI_ABORTWARNING
!define MUI_ICON "${ICON_INSTALLER}"
!define MUI_UNICON "${ICON_UNINSTALLER}"

!define MUI_WELCOMEPAGE_TITLE "欢迎安装 ${APP_DISPLAY_NAME}"
!define MUI_WELCOMEPAGE_TEXT "本安装程序将安装 ${APP_DISPLAY_NAME} ${APP_VERSION}（免 Python 独立版）。$\r$\n$\r$\n已内置精简运行环境与 FFmpeg，无需额外安装 Python，支持图片/音频/视频压缩、算法演示、多档位扫描及内置知识库问答。$\r$\n$\r$\n提示：默认安装到当前用户目录，可在下一步自由改选到 D 盘或 E 盘。$\r$\n点击“下一步”继续。"

!define MUI_FINISHPAGE_TITLE "${APP_DISPLAY_NAME} 安装完成"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "立即运行 ${APP_NAME}"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"

Section "CompactLab 主程序与离线运行环境（必选）" SecCore
  SectionIn RO

  ; 结束主程序及其全部子进程树（含内置 runtime\python.exe 与 WebView2），并兜底清理该目录残留的 python.exe
  nsExec::ExecToLog 'taskkill /IM "${APP_EXE}" /T /F'
  nsExec::ExecToLog 'powershell -NoProfile -Command "Get-Process python -EA SilentlyContinue | Where-Object { $$_.Path -eq $\'$INSTDIR\runtime\python.exe$\' } | Stop-Process -Force -EA SilentlyContinue"'
  Sleep 800

  ; 覆盖安装时清理旧版可能遗留的开发版说明与工具目录
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\requirements.txt"
  RMDir /r "$INSTDIR\tools"

  SetOutPath "$INSTDIR"
  File /r "${STAGE_DIR}\*.*"

  ; 记录安装路径与写入开始菜单快捷方式
  WriteRegStr HKCU "Software\CompactLab" "InstallDir" "$INSTDIR"

  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  SetOutPath "$INSTDIR"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk" "$INSTDIR\Uninstall.exe"

  ; 写入标准卸载程序及 Windows 应用与功能注册信息
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0

  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_DISPLAY_NAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE},0"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
SectionEnd

Section "创建桌面快捷方式" SecDesktop
  SetOutPath "$INSTDIR"
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecCore} "安装 CompactLab 桌面端、内置精简 Python 运行环境、多媒体编码引擎、前端界面与内置示例文件。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} "在桌面创建 CompactLab 快捷方式，双击即可直接打开使用。"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
  ; 连带结束主程序与子进程树，并兜底清理该目录残留的 python.exe，确保立刻释放锁并关闭端口
  nsExec::ExecToLog 'taskkill /IM "${APP_EXE}" /T /F'
  nsExec::ExecToLog 'powershell -NoProfile -Command "Get-Process python -EA SilentlyContinue | Where-Object { $$_.Path -eq $\'$INSTDIR\runtime\python.exe$\' } | Stop-Process -Force -EA SilentlyContinue"'
  Sleep 800

  ; 删除快捷方式
  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"

  ; 仅精确删除本软件的目录与文件，避免误删用户自定义父目录里的其他文件
  Delete "$INSTDIR\${APP_EXE}"
  Delete "$INSTDIR\README.md"
  Delete "$INSTDIR\requirements.txt"
  Delete "$INSTDIR\使用说明_安装版.txt"
  Delete "$INSTDIR\Uninstall.exe"

  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\server"
  RMDir /r "$INSTDIR\web"
  RMDir /r "$INSTDIR\samples"
  RMDir /r "$INSTDIR\tools"
  RMDir /r "$INSTDIR\data"
  RMDir /r "$INSTDIR\uploads"
  RMDir /r "$INSTDIR\output"
  RMDir /r "$INSTDIR\.tmp"
  RMDir /r "$INSTDIR\models"
  RMDir "$INSTDIR"

  ; 清理注册表项与只读目录回退数据目录
  RMDir /r "$LOCALAPPDATA\CompactLab"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\CompactLab"
SectionEnd
