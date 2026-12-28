; The full-window MUI template is 326 x 193 dialog units, with 109 for the illustration.
; Keep the native buttons and the MUI run, desktop shortcut and reboot handlers.
Var PaperlightTitleFont
Var PaperlightBrandFont
Var PaperlightIcon
Var DeleteAppDataCheckbox
Var DeleteAppDataCheckboxState
Var DataHint

!macro PaperlightChrome
  CreateFont $PaperlightTitleFont "$(^Font)" 15 700
  CreateFont $PaperlightBrandFont "Segoe UI" 11 700
  ${IfNot} ${IsHighContrastModeActive}
    ; Dark title bar on Windows 10, deep indigo caption and border on Windows 11.
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 35, *i 0x0041200D, i 4)'
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 36, *i 0x00FFFFFF, i 4)'
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 34, *i 0x00653B26, i 4)'
    SetCtlColors $mui.Header.SubText "46546B" "${MUI_BGCOLOR}"
  ${EndIf}
!macroend

; nsDialogs measures dialog units against the outer window, not the child page.
!macro Place control x y width height
  System::Store "S"
  System::Call '*(i ${x}, i ${y}, i ${width}, i ${height}) p.r0'
  System::Call 'user32::MapDialogRect(p $HWNDPARENT, p r0)'
  System::Call '*$0(i .r1, i .r2, i .r3, i .r4)'
  System::Free $0
  System::Call 'user32::MoveWindow(p ${control}, i r1, i r2, i r3, i r4, i 1)'
  System::Store "L"
!macroend

!macro PaperlightPage page
  !insertmacro Place ${page}.Title 127 51 184 28
  !insertmacro Place ${page}.Text 127 80 184 33
  SendMessage ${page}.Title ${WM_SETFONT} $PaperlightTitleFont 1
  SetCtlColors ${page}.Text "46546B" "${MUI_BGCOLOR}"

  ; Load the native ICO resource for the current DPI. No icon or text is baked into the art.
  ${NSD_CreateIcon} 127u 16u 22u 22u ""
  Pop $0
  ${NSD_SetIconFromInstaller} $0 $PaperlightIcon
  ${NSD_CreateLabel} 153u 15u 156u 19u "Paperlight    v${VERSION}"
  Pop $0
  ${NSD_AddStyle} $0 ${SS_CENTERIMAGE}
  SendMessage $0 ${WM_SETFONT} $PaperlightBrandFont 1
  SetCtlColors $0 "24375B" "${MUI_BGCOLOR}"
!macroend

!macro PaperlightProgress color
  ${IfNot} ${IsHighContrastModeActive}
    SetCtlColors $mui.InstFilesPage.Text "24375B" "F0F0F0"
    !insertmacro Place $mui.InstFilesPage.ProgressBar 0 12 299 6
    ; Use a single solid accent instead of the system progress bar's green animation.
    System::Call 'uxtheme::SetWindowTheme(p $mui.InstFilesPage.ProgressBar, w " ", w " ")'
    SendMessage $mui.InstFilesPage.ProgressBar ${PBM_SETBARCOLOR} 0 ${color}
    SendMessage $mui.InstFilesPage.ProgressBar ${PBM_SETBKCOLOR} 0 0x00F1E9E5
  ${EndIf}
!macroend

!macro PaperlightShared prefix
  Function ${prefix}PaperlightGuiInit
    !insertmacro PaperlightChrome
  FunctionEnd

  Function ${prefix}PaperlightPageDestroyed
    ${NSD_FreeIcon} $PaperlightIcon
  FunctionEnd
!macroend
!insertmacro PaperlightShared ""
!insertmacro PaperlightShared "un."

Function PaperlightDirectoryShow
  ; The default Tauri start menu page is skipped. Name the action that follows.
  !if "${STARTMENUFOLDER}" == ""
    ${NSD_SetText} $mui.Button.Next "$(^InstallBtn)"
  !endif
  !insertmacro Place $mui.DirectoryPage.DirectoryBox 0 40 299 46
  !insertmacro Place $mui.DirectoryPage.Directory 10 58 210 14
  !insertmacro Place $mui.DirectoryPage.BrowseButton 228 57 59 16
  ${IfNot} ${IsHighContrastModeActive}
    SetCtlColors $mui.DirectoryPage.Text "24375B" "F0F0F0"
    SetCtlColors $mui.DirectoryPage.SpaceRequired "46546B" "F0F0F0"
    SetCtlColors $mui.DirectoryPage.SpaceAvailable "46546B" "F0F0F0"
  ${EndIf}
FunctionEnd

Function PaperlightInstallProgress
  !insertmacro PaperlightProgress 0x002C70FA
FunctionEnd

Function un.PaperlightRemoveProgress
  !insertmacro PaperlightProgress 0x00613CCB
FunctionEnd

; Decorative type samples in the eight editor palettes, rendered as native text.
!macro ThemeSample x ink paper
  ${NSD_CreateLabel} ${x}u 143u 19u 18u "Aa"
  Pop $0
  ${NSD_AddStyle} $0 "${SS_CENTER}|${SS_CENTERIMAGE}"
  SetCtlColors $0 "${ink}" "${paper}"
!macroend

Function PaperlightWelcomeShow
  !insertmacro PaperlightPage $mui.WelcomePage
  ${NSD_CreateLabel} 127u 124u 184u 14u "$(paperlightThemes)"
  Pop $0
  SetCtlColors $0 "24375B" "${MUI_BGCOLOR}"
  !insertmacro ThemeSample 127 A04928 F4F0E8
  !insertmacro ThemeSample 150 075FCA EEF4FC
  !insertmacro ThemeSample 173 824C19 F5EEDC
  !insertmacro ThemeSample 196 11634B E2F2E8
  !insertmacro ThemeSample 219 3D4FB0 E9EDFC
  !insertmacro ThemeSample 242 F6AD79 1C1D21
  !insertmacro ThemeSample 265 70D9D1 101E2D
  !insertmacro ThemeSample 288 C9ABFF 211D30
FunctionEnd

!macro PaperlightFinishPage
  !insertmacro PaperlightPage $mui.FinishPage
  ShowWindow $mui.Button.Back ${SW_HIDE}
  ShowWindow $mui.Button.Cancel ${SW_HIDE}
  !insertmacro Place $mui.Button.Next 273 201 50 14
  ${If} ${RebootFlag}
    !insertmacro Place $mui.FinishPage.RebootNow 127 118 184 17
    !insertmacro Place $mui.FinishPage.RebootLater 127 140 184 17
    Return
  ${EndIf}
!macroend

Function PaperlightFinishShow
  !insertmacro PaperlightFinishPage
  !insertmacro Place $mui.FinishPage.Run 127 114 184 15
  !insertmacro Place $mui.FinishPage.ShowReadme 127 134 184 15
  !if "${HOMEPAGE}" != ""
    !insertmacro Place $mui.FinishPage.Link 127 164 184 14
  !endif
FunctionEnd

Function un.PaperlightDataHint
  ${NSD_GetState} $DeleteAppDataCheckbox $DeleteAppDataCheckboxState
  ${If} $DeleteAppDataCheckboxState = ${BST_CHECKED}
    SetCtlColors $DataHint "A01B43" "${MUI_BGCOLOR}"
    ${NSD_SetText} $DataHint "$(paperlightDelete)"
  ${Else}
    SetCtlColors $DataHint "46546B" "${MUI_BGCOLOR}"
    ${NSD_SetText} $DataHint "$(paperlightKeep)"
  ${EndIf}
FunctionEnd

Function un.PaperlightDataChanged
  Pop $0 ; control that sent the click
  Call un.PaperlightDataHint
FunctionEnd

Function un.PaperlightConfirmShow
  !insertmacro PaperlightPage $mui.WelcomePage
  ${NSD_SetText} $mui.Button.Next "$(^UninstallBtn)"
  ${NSD_CreateLabel} 127u 112u 184u 14u "$INSTDIR"
  Pop $0
  ${NSD_AddStyle} $0 "${SS_PATHELLIPSIS}|${SS_NOPREFIX}"
  SetCtlColors $0 "24375B" "${MUI_BGCOLOR}"
  ${NSD_CreateCheckbox} 127u 136u 184u 14u "$(deleteAppData)"
  Pop $DeleteAppDataCheckbox
  SetCtlColors $DeleteAppDataCheckbox "${MUI_TEXTCOLOR}" "${MUI_BGCOLOR}"
  ${If} $DeleteAppDataCheckboxState = 1
    ${NSD_Check} $DeleteAppDataCheckbox
  ${EndIf}
  ${NSD_CreateLabel} 127u 154u 184u 34u ""
  Pop $DataHint
  Call un.PaperlightDataHint
  ${NSD_OnClick} $DeleteAppDataCheckbox un.PaperlightDataChanged
FunctionEnd

Function un.SkipFinishIfUpdating
  Call un.SkipIfPassive
  ${IfThen} $UpdateMode = 1 ${|} Abort ${|}
FunctionEnd

Function un.PaperlightFinishShow
  !insertmacro PaperlightFinishPage
  ${If} $DeleteAppDataCheckboxState = 1
    ${NSD_SetText} $mui.FinishPage.Text "$(paperlightRemovedDelete)"
  ${EndIf}
FunctionEnd
