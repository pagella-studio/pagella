Var MdtUpgrade
Function MdtReinstall
  StrCpy $MdtUpgrade 0
  Call FindWixInstall
  ReadRegStr $ExistingVersion SHCTX "${UNINSTKEY}" "DisplayVersion"
  ${If} $WixSearchResult == ""
  ${AndIf} $ExistingVersion != ""
    nsis_tauri_utils::SemverCompare "${VERSION}" $ExistingVersion
    Pop $VersionCompareResult
    Call GetPreviousInstallLocation
    ${If} $VersionCompareResult = 1
    ${AndIf} $PreviousInstallDir != ""
    ${AndIf} ${FileExists} "$PreviousInstallDir\uninstall.exe"
    ${AndIf} ${FileExists} "$PreviousInstallDir\${MAINBINARYNAME}.exe"
      StrCpy $INSTDIR "$PreviousInstallDir"
      StrCpy $MdtUpgrade 1
      Abort
    ${EndIf}
  ${EndIf}
  Call PageReinstall
FunctionEnd

Function MdtDirectory
  ${IfThen} $MdtUpgrade = 1 ${|} Abort ${|}
  Call SkipIfPassive
FunctionEnd
Page custom MdtReinstall PageLeaveReinstall
