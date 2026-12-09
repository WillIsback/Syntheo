# Désinstalle Syntheo Desktop sous Windows.
#
#   # Interactif : propose les deux modes
#   irm https://raw.githubusercontent.com/WillIsback/Syntheo/main/scripts/uninstall.ps1 | iex
#
#   # Avec options (voir ce qui serait retiré, sans rien supprimer)
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/WillIsback/Syntheo/main/scripts/uninstall.ps1))) -Purge -DryRun
#
# Modes :
#   -KeepData   Désinstaller l'application : programme (installeur NSIS ou MSI),
#               lancement au démarrage et raccourcis. Vos réunions, réglages et
#               clés d'API sont conservés.
#   -Purge      Désinstallation complète : l'application, plus la base de
#               données (réunions, notes, transcriptions), les journaux, le
#               cache, la configuration et les clés d'API du Gestionnaire
#               d'identification.
#
# Options :
#   -DryRun     Liste ce qui serait retiré, sans rien supprimer.
#   -Yes        Ne demande pas de confirmation.
#
# Ne touche jamais : vos exports, la CLI `syntheo` installée par cargo, ni la
# configuration de vos agents (Claude, Codex, OpenCode).
param(
  [switch]$KeepData,
  [switch]$Purge,
  [switch]$DryRun,
  [switch]$Yes
)

$ErrorActionPreference = "Stop"

# Accents des messages écrits par leur code (issue 907) : sans BOM, Windows
# PowerShell 5.1 lit un script lancé par -File en page 1252 (« vÃ©rifiÃ© ») ;
# avec un BOM, `irm … | iex` reçoit un U+FEFF en tête et échoue. Les lignes
# de code restent donc en ASCII ; les commentaires peuvent garder leurs accents.
$eA = [char]0x00E9
$eG = [char]0x00E8
$eC = [char]0x00EA
$aG = [char]0x00E0
$aC = [char]0x00E2
$oC = [char]0x00F4
$KeyringService = "fr.willisback.syntheo.secure-store"
$Identifiers = @("fr.willisback.syntheo", "fr.willisback.syntheo.dev")
$RunKeys = @(
  "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run",
  "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"
)

function Die([string]$Message) {
  Write-Host "erreur: $Message" -ForegroundColor Red
  # `throw` plutôt que `exit` : `irm … | iex` s'exécute dans la session
  # courante, et `exit` fermerait le terminal de l'utilisateur.
  throw $Message
}

if ($KeepData -and $Purge) { Die "choisissez -KeepData ou -Purge, pas les deux" }

$Mode = if ($Purge) { "purge" } elseif ($KeepData) { "keep-data" } else { $null }
if (-not $Mode) {
  Write-Host "Que voulez-vous d${eA}sinstaller ?"
  Write-Host ""
  Write-Host "  1) L'application seulement : vos r${eA}unions, r${eA}glages et cl${eA}s d'API sont conserv${eA}s"
  Write-Host "     (utile pour r${eA}installer ou changer de version)."
  Write-Host "  2) Tout : l'application, plus vos r${eA}unions, notes, transcriptions, journaux,"
  Write-Host "     cache, configuration et cl${eA}s d'API. Irr${eA}versible."
  Write-Host ""
  switch (Read-Host "Votre choix [1/2, Entr${eA}e pour annuler]") {
    "1" { $Mode = "keep-data" }
    "2" { $Mode = "purge" }
    default { Write-Host "Annul${eA}."; return }
  }
}

# --- Inventaire ---
# Programmes installés : NSIS (portée utilisateur, HKCU) ou MSI (souvent HKLM).
$UninstallRoots = @(
  "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
  "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
  "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*"
)
$Programs = @(Get-ItemProperty -Path $UninstallRoots -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -match '^Syntheo( Dev)?$' -and $_.UninstallString })

$Autostart = @()
foreach ($Key in $RunKeys) {
  $Values = Get-ItemProperty -Path $Key -ErrorAction SilentlyContinue
  if ($Values) {
    foreach ($Name in @("Syntheo", "Syntheo Dev")) {
      if ($null -ne $Values.$Name) { $Autostart += [pscustomobject]@{ Key = $Key; Name = $Name } }
    }
  }
}

$DataPaths = @()
$Credentials = @()
if ($Mode -eq "purge") {
  $Candidates = @(Join-Path $env:APPDATA "syntheo")
  foreach ($Id in $Identifiers) {
    $Candidates += Join-Path $env:APPDATA $Id
    $Candidates += Join-Path $env:LOCALAPPDATA $Id
  }
  $DataPaths = @($Candidates | Where-Object { Test-Path -LiteralPath $_ })

  # Clés d'API (crate keyring) : toute cible du Gestionnaire d'identification
  # qui contient le nom de service de Syntheo.
  $Credentials = @(cmdkey /list 2>$null |
    Select-String -Pattern "target=(\S*$([regex]::Escape($KeyringService))\S*)" |
    ForEach-Object { $_.Matches[0].Groups[1].Value })
}

function Get-Size([string]$Path) {
  $Bytes = (Get-ChildItem -LiteralPath $Path -Recurse -Force -File -ErrorAction SilentlyContinue |
    Measure-Object -Property Length -Sum).Sum
  if (-not $Bytes) { return "vide" }
  return "{0:N1} Mo" -f ($Bytes / 1MB)
}

# --- Récapitulatif ---
Write-Host ""
Write-Host ("Mode : " + $(if ($Mode -eq "purge") { "d${eA}sinstallation compl${eG}te" } else { "application seulement (donn${eA}es conserv${eA}es)" }))
if ($Programs.Count -eq 0 -and $Autostart.Count -eq 0 -and $DataPaths.Count -eq 0 -and $Credentials.Count -eq 0) {
  Write-Host "Rien ${aG} retirer : Syntheo ne semble pas install${eA} pour cet utilisateur."
  return
}
foreach ($Program in $Programs) { Write-Host "  programme  $($Program.DisplayName) $($Program.DisplayVersion)" }
foreach ($Entry in $Autostart) { Write-Host "  d${eA}marrage  $($Entry.Name) ($($Entry.Key))" }
foreach ($Path in $DataPaths) { Write-Host "  donn${eA}es    $Path ($(Get-Size $Path))" }
if ($Credentials.Count -gt 0) { Write-Host "  cl${eA}s d'API $($Credentials.Count) entr${eA}e(s) du Gestionnaire d'identification" }

if ($DryRun) {
  Write-Host ""
  Write-Host "Simulation (-DryRun) : rien n'a ${eA}t${eA} supprim${eA}."
  return
}

if (-not $Yes) {
  Write-Host ""
  if ($Mode -eq "purge") {
    if ((Read-Host "Cette suppression est irr${eA}versible. Tapez EFFACER pour confirmer") -cne "EFFACER") {
      Write-Host "Annul${eA}."; return
    }
  } elseif ((Read-Host "Continuer ? [o/N]") -notmatch '^[oOyY]$') {
    Write-Host "Annul${eA}."; return
  }
}

# --- Désinstallation ---
Get-Process -Name "syntheo", "Syntheo", "Syntheo Dev" -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 1

foreach ($Program in $Programs) {
  Write-Host "D${eA}sinstallation de $($Program.DisplayName)..."
  if ($Program.PSChildName -match '^\{[0-9A-Fa-f-]+\}$') {
    # MSI : msiexec demande l'élévation si le produit est installé pour la machine.
    $Process = Start-Process -FilePath "msiexec.exe" -ArgumentList "/x", $Program.PSChildName, "/qn", "/norestart" -Wait -PassThru
  } else {
    # NSIS : /S = désinstallation silencieuse.
    $Uninstaller = ($Program.UninstallString -replace '^"([^"]+)".*$', '$1')
    $Process = Start-Process -FilePath $Uninstaller -ArgumentList "/S" -Wait -PassThru
  }
  if ($Process.ExitCode -ne 0) {
    Write-Host "  le d${eA}sinstalleur a renvoy${eA} le code $($Process.ExitCode) : v${eA}rifiez Param${eG}tres > Applications." -ForegroundColor Yellow
  }
}

foreach ($Entry in $Autostart) {
  Remove-ItemProperty -Path $Entry.Key -Name $Entry.Name -ErrorAction SilentlyContinue
}
foreach ($Path in $DataPaths) {
  Remove-Item -LiteralPath $Path -Recurse -Force -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $Path) {
    Write-Host "  impossible de supprimer enti${eG}rement $Path (fichier ouvert ?)" -ForegroundColor Yellow
  }
}
foreach ($Target in $Credentials) {
  cmdkey "/delete:$Target" | Out-Null
}

Write-Host ""
Write-Host "Syntheo est d${eA}sinstall${eA}."
if ($Mode -eq "keep-data") {
  Write-Host "Vos donn${eA}es sont conserv${eA}es dans $(Join-Path $env:APPDATA 'syntheo') : une r${eA}installation les retrouvera."
}
Write-Host "Non touch${eA}s : vos exports, la CLI install${eA}e par cargo, la configuration de vos agents."
Write-Host "Si vous aviez reli${eA} Claude, Codex ou OpenCode ${aG} Syntheo, retirez-les dans leurs r${eA}glages."
