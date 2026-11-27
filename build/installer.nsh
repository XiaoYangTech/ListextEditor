; electron-builder NSIS 自定义脚本
; 默认安装目录固定为：Program Files\InspireWorks\ListextEditor
; （安装时仍允许用户通过「更改安装位置」选择其它目录）

; 强制要求安装包以管理员权限（UAC 提权）运行：只有 perMachine=true 时 electron-builder
; 才会给安装包声明 RequestExecutionLevel admin（即 requireAdministrator）；若被误关闭，
; 这里直接让构建失败，避免发出不需要 UAC 的安装包。
; （卸载时 multiUser.nsh 会自动通过 UAC 重新提权，保证能删除 Program Files 下的文件。）
!ifndef INSTALL_MODE_PER_ALL_USERS
  !error "Windows 安装包必须保持 nsis.perMachine=true，否则无法声明 requireAdministrator（UAC 管理员权限）"
!endif

!macro preInit
  SetRegView 64
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "$PROGRAMFILES64\InspireWorks\ListextEditor"
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$PROGRAMFILES64\InspireWorks\ListextEditor"
!macroend

; ===== .lstx 文件关联 + 右键「新建 → 亿方听力大师工程文件」=====
; electron-builder 的 fileAssociations 不会生成 ShellNew 项，这里手动注册；
; 卸载时只在 .lstx 仍指向本程序时才清理，避免抢走别的安装来源。
!macro customInstall
  SetRegView 64
  WriteRegStr HKCR ".lstx" "" "ListextEditor.Project"
  WriteRegStr HKCR ".lstx" "Content Type" "application/vnd.listext.project"
  WriteRegStr HKCR ".lstx\ShellNew" "NullFile" ""
  WriteRegStr HKCR "ListextEditor.Project" "" "亿方听力大师工程文件"
  WriteRegStr HKCR "ListextEditor.Project" "FriendlyTypeName" "亿方听力大师工程文件"
  WriteRegStr HKCR "ListextEditor.Project\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCR "ListextEditor.Project\shell\open" "" "打开(&O)"
  WriteRegStr HKCR "ListextEditor.Project\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  ; 通知资源管理器刷新文件关联/新建菜单
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  SetRegView 64
  ReadRegStr $0 HKCR ".lstx" ""
  ${If} $0 == "ListextEditor.Project"
    DeleteRegKey HKCR ".lstx"
  ${EndIf}
  DeleteRegKey HKCR "ListextEditor.Project"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
