# Installe Syntheo Desktop depuis les GitHub Releases (Windows x64).
#
#   irm https://raw.githubusercontent.com/WillIsback/Syntheo/main/scripts/install.ps1 | iex
#
#   # Une release précise (pour tester une version donnée)
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/WillIsback/Syntheo/main/scripts/install.ps1))) -Version v0.3.0
#
# Options :
#   -Version <tag>   Release à installer (défaut : latest). Accepte vX.Y.Z.
#   -DownloadOnly    Télécharge et vérifie l'installeur sans l'exécuter.
#
# L'installeur est signé (éditeur : William Derue). Le script vérifie la
# somme SHA256 publiée dans la release.
param(
  [string]$Version = "latest",
  [switch]$DownloadOnly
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
$Repo = "WillIsback/Syntheo"

function Die([string]$Message) {
  Write-Host "erreur: $Message" -ForegroundColor Red
  # `throw` plutôt que `exit` : `irm … | iex` s'exécute dans la session courante,
  # et `exit` fermerait le terminal de l'utilisateur.
  throw $Message
}

# Cherche la somme de $Name dans un manifeste au format sha256sum. Le nom peut
# être précédé de « ./ » (fichier listé depuis un dossier) ou de « * » (mode
# binaire).
function Find-ExpectedSum([string]$Manifest, [string]$Name) {
  foreach ($Line in ($Manifest -split "\r?\n")) {
    $Fields = $Line.Trim().TrimStart([char]0xFEFF) -split '\s+', 2
    if ($Fields.Count -lt 2) { continue }
    $File = $Fields[1].Trim().TrimStart('*')
    if ($File.StartsWith('./')) { $File = $File.Substring(2) }
    if ($File -eq $Name) { return $Fields[0].ToLower() }
  }
  return $null
}

# Windows PowerShell 5.1 default is TLS 1.0; GitHub needs 1.2+.
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Headers = @{ "User-Agent" = "syntheo-install" }

$Architecture = $env:PROCESSOR_ARCHITECTURE
if ($Architecture -ne "AMD64") {
  Die "ce script ne g${eG}re que Windows x64 (d${eA}tect${eA} : $Architecture)"
}

# Résout le tag de la release.
if ($Version -eq "latest") {
  try {
    $Release = Invoke-RestMethod -UseBasicParsing -Headers $Headers -Uri "https://api.github.com/repos/$Repo/releases/latest"
  } catch {
    Die "aucune release publi${eA}e (ou acc${eG}s GitHub impossible)"
  }
  $Tag = $Release.tag_name
} else {
  $Tag = $Version
}
$Tag = ($Tag -split "\?")[0]
$VersionNumber = $Tag -replace '^v', ''

$Asset = "Syntheo_${VersionNumber}_x64-setup.exe"
$BaseUrl = "https://github.com/$Repo/releases/download/$Tag"
$AssetUrl = "$BaseUrl/$Asset"
$SumsUrl = "$BaseUrl/SHA256SUMS-windows"

Write-Host "Syntheo Desktop $Tag (NSIS, x64)"

$DownloadDir = Join-Path $env:TEMP "syntheo-install"
New-Item -ItemType Directory -Force -Path $DownloadDir | Out-Null
$Target = Join-Path $DownloadDir $Asset

Write-Host "T${eA}l${eA}chargement de $Asset..."
try {
  Invoke-WebRequest -UseBasicParsing -Headers $Headers -Uri $AssetUrl -OutFile $Target
} catch {
  Die "t${eA}l${eA}chargement impossible : $AssetUrl (cette release publie-t-elle bien un installeur x64 ?)"
}

# Vérifie la somme SHA256 si le manifeste de la release est disponible.
# Le téléchargement du manifeste est isolé : un manifeste absent ne doit pas
# masquer un échec de vérification. Le manifeste est écrit dans un fichier puis
# lu en UTF-8 : sous Windows PowerShell 5.1, `.Content` renvoie un tableau
# d'octets pour une réponse application/octet-stream (issue 901).
$SumsFile = Join-Path $DownloadDir "SHA256SUMS-windows"
$Sums = $null
try {
  Invoke-WebRequest -UseBasicParsing -Headers $Headers -Uri $SumsUrl -OutFile $SumsFile
  $Sums = [IO.File]::ReadAllText($SumsFile, [Text.Encoding]::UTF8)
} catch {
  # Manifeste absent : on continue, comme install.sh sur Linux, mais on le dit.
} finally {
  Remove-Item -Force -ErrorAction SilentlyContinue $SumsFile
}
if ($null -eq $Sums) {
  Write-Host "SHA256 non v${eA}rifi${eA} : manifeste SHA256SUMS-windows introuvable pour $Tag." -ForegroundColor Yellow
} else {
  $Expected = Find-ExpectedSum $Sums $Asset
  if (-not $Expected) {
    Remove-Item -Force $Target
    Die "le manifeste SHA256SUMS-windows ne mentionne pas $Asset : installation arr${eC}t${eA}e"
  }
  $Actual = (Get-FileHash -Algorithm SHA256 -Path $Target).Hash.ToLower()
  if ($Actual -ne $Expected) {
    Remove-Item -Force $Target
    Die "somme SHA256 invalide pour $Asset"
  }
  Write-Host "SHA256 v${eA}rifi${eA}."
}

if ($DownloadOnly) {
  Write-Host "T${eA}l${eA}charg${eA} (non install${eA}) : $Target"
  return
}

Write-Host "Installation..."
# NSIS : /S = installation silencieuse (portée utilisateur, pas d'élévation).
$Process = Start-Process -FilePath $Target -ArgumentList "/S" -Wait -PassThru
if ($Process.ExitCode -ne 0) {
  Die "l'installeur a ${eA}chou${eA} (code $($Process.ExitCode))"
}

Write-Host ""
Write-Host "Install${eA}. Lancez Syntheo depuis le menu D${eA}marrer (ou la barre des t${aC}ches)."
