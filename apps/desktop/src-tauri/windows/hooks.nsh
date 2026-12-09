; Hooks NSIS de Syntheo (tauri.conf.syntheo.json, bundle.windows.nsis.installerHooks).
; La case « Supprimer les données » de Tauri n'efface que $APPDATA\${BUNDLEID} et
; $LOCALAPPDATA\${BUNDLEID} : on retire aussi la base (%APPDATA%\syntheo,
; crates/brand APP_DATA_FOLDER) et les clés d'API du Gestionnaire d'identification
; (même logique que scripts/uninstall.ps1 -Purge). Jamais pendant une mise à jour :
; l'updater réinstalle en NSIS silencieux avec $UpdateMode = 1.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    RMDir /r "$APPDATA\syntheo"
    nsExec::ExecToLog `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$s = [regex]::Escape('${BUNDLEID}.secure-store'); cmdkey /list | Select-String -Pattern ('target=(\S*' + $$s + '\S*)') | ForEach-Object { cmdkey ('/delete:' + $$_.Matches[0].Groups[1].Value) | Out-Null }"`
    Pop $0
  ${EndIf}
!macroend
