# Installe et lance le serveur de stats HPL sur ce PC Windows (Docker Desktop).
# Usage, dans PowerShell :
#   irm https://raw.githubusercontent.com/twikles/hpl/main/scripts/installer-serveur-windows.ps1 | iex
# Relancer la même commande met le serveur à jour (la clé et les données sont conservées).

$ErrorActionPreference = 'Stop'
$Dossier = Join-Path $HOME 'hpl'
$Serveur = Join-Path $Dossier 'crates\server'
# Ne pas rester dans le dossier qu'on va remplacer (Windows refuse de le supprimer).
Set-Location $HOME

function Etape($texte) { Write-Host "`n==> $texte" -ForegroundColor Magenta }
# Mode automatique (tâche planifiée de mise à jour nocturne) : aucune question,
# journal dans hpl-maj-auto.log, et rien à faire sans nouvelle version publiée.
$Auto = $env:HPL_AUTO -eq '1'
$Journal = Join-Path $HOME 'hpl-maj-auto.log'
if ($Auto) { Start-Transcript -Path $Journal -Append | Out-Null }
function Stop-Avec($texte) {
    Write-Host "`n$texte" -ForegroundColor Yellow
    if ($Auto) { Stop-Transcript | Out-Null; exit 1 }
    Read-Host 'Appuie sur Entrée pour fermer'
}
$FichierVersion = Join-Path $Dossier '.version-installee'

# 1. Docker Desktop
Etape 'Vérification de Docker Desktop'
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Start-Process 'https://www.docker.com/products/docker-desktop/'
    Stop-Avec "Docker Desktop n'est pas installé. Installe-le (la page vient de s'ouvrir), lance-le, puis relance cette commande."
    return
}
docker info *> $null
if ($LASTEXITCODE -ne 0) {
    $exe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (Test-Path $exe) { Start-Process $exe }
    Write-Host 'Démarrage de Docker Desktop, patiente…'
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep -Seconds 5
        docker info *> $null
        if ($LASTEXITCODE -eq 0) { break }
    }
    if ($LASTEXITCODE -ne 0) {
        Stop-Avec "Docker Desktop ne répond pas. Ouvre-le, attends « Engine running », puis relance cette commande."
        return
    }
}
Write-Host 'Docker est prêt.'

# 2. Code source de la dernière version publiée (archive GitHub, pas besoin de Git)
Etape 'Téléchargement de HPL'
$derniere = $null
try {
    $derniere = (Invoke-RestMethod -UseBasicParsing -Headers @{ 'User-Agent' = 'hpl-installer' } 'https://api.github.com/repos/twikles/hpl/releases/latest').tag_name
} catch {}
if ($derniere -notmatch '^v\d+\.\d+\.\d+$') {
    Stop-Avec "Impossible de connaître la dernière version publiée (GitHub injoignable ?). Rien n'a été changé, réessaie plus tard."
    return
}
if ($Auto -and (Test-Path $FichierVersion) -and ((Get-Content -Raw $FichierVersion).Trim() -eq $derniere)) {
    Write-Host "Serveur déjà à jour ($derniere)."
    Stop-Transcript | Out-Null
    exit 0
}
$tmp = Join-Path $env:TEMP ('hpl-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null
$zip = Join-Path $tmp 'hpl.zip'
Invoke-WebRequest -UseBasicParsing "https://codeload.github.com/twikles/hpl/zip/refs/tags/$derniere" -OutFile $zip
Expand-Archive -Path $zip -DestinationPath $tmp
$source = (Get-ChildItem -Directory $tmp | Select-Object -First 1).FullName

# Construire la nouvelle image AVANT de toucher à l'ancien serveur : si la
# construction échoue (réseau, code cassé), l'ancien serveur continue de tourner.
Etape 'Construction de la nouvelle version (la première fois : 5 à 10 minutes)'
$srcServeur = Join-Path $source 'crates\server'
$ancienEnv = Join-Path $Serveur '.env'
if (Test-Path $ancienEnv) { Copy-Item $ancienEnv (Join-Path $srcServeur '.env') }
else { Copy-Item (Join-Path $source '.env.example') (Join-Path $srcServeur '.env') }
Push-Location $srcServeur
try { docker compose build; $construit = ($LASTEXITCODE -eq 0) } finally { Pop-Location }
if (-not $construit) {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    Stop-Avec "La construction a échoué : l'ancien serveur n'a pas été touché et continue de tourner."
    return
}

# Arrêter l'ancien serveur : il garde ses fichiers ouverts pendant la mise à jour.
if (Test-Path (Join-Path $Serveur 'docker-compose.yml')) {
    Push-Location $Serveur
    docker compose down *> $null
    Pop-Location
}
# Conserver la clé et les données d'une installation précédente
$envFile = Join-Path $Serveur '.env'
$sauvegardeEnv = $null
if (Test-Path $envFile) { $sauvegardeEnv = Get-Content -Raw $envFile }
$data = Join-Path $Serveur 'data'
$sauvegardeData = $null
if (Test-Path $data) {
    $sauvegardeData = Join-Path $tmp 'data'
    Move-Item $data $sauvegardeData
}
if (Test-Path $Dossier) { Remove-Item -Recurse -Force $Dossier }
Move-Item $source $Dossier
if ($sauvegardeData) { Move-Item $sauvegardeData $data } else { New-Item -ItemType Directory -Path $data | Out-Null }
Remove-Item -Recurse -Force $tmp
Write-Host "HPL est dans $Dossier"

# 3. Clé Riot : saisie par l'utilisateur, jamais affichée
Etape 'Clé Riot'
if ($sauvegardeEnv) {
    [IO.File]::WriteAllText($envFile, $sauvegardeEnv)
} else {
    Copy-Item (Join-Path $Dossier '.env.example') $envFile
}
$contenu = Get-Content -Raw $envFile
$cleActuelle = ([regex]::Match($contenu, '(?m)^RIOT_API_KEY=(.*)$')).Groups[1].Value.Trim()
if ($Auto -and ($cleActuelle -eq '' -or $cleActuelle -like 'RGAPI-xxxx*')) {
    Stop-Avec 'Clé Riot absente : relance la commande d''installation à la main.'
}
if ($cleActuelle -eq '' -or $cleActuelle -like 'RGAPI-xxxx*') {
    Write-Host 'Colle ta clé Riot (developer.riotgames.com > Apps > HPL), puis Entrée.'
    Write-Host 'Elle reste sur ce PC, dans le fichier .env du serveur.'
    $saisie = Read-Host -AsSecureString 'Clé Riot'
    $cle = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($saisie)).Trim().Trim('"')
    if (-not $cle.StartsWith('RGAPI-')) {
        Stop-Avec "Ça ne ressemble pas à une clé Riot (elle commence par RGAPI-). Relance la commande et recolle-la."
        return
    }
    $contenu = [regex]::Replace($contenu, '(?m)^RIOT_API_KEY=.*$', "RIOT_API_KEY=$cle")
    [IO.File]::WriteAllText($envFile, $contenu)
    Write-Host 'Clé enregistrée.'
} else {
    Write-Host 'Clé déjà configurée, je la garde.'
}

# 4. Construction et lancement
Etape 'Lancement du serveur'
Push-Location $Serveur
try {
    docker compose up -d --build
    if ($LASTEXITCODE -ne 0) { throw 'docker compose a échoué' }
} finally { Pop-Location }

# 5. Vérification
Etape 'Vérification'
# Si une clé d'accès est configurée (ACCESS_KEYS), le serveur l'exige : on envoie la première.
$cleAcces = ([regex]::Match((Get-Content -Raw $envFile), '(?m)^ACCESS_KEYS=(.*)$')).Groups[1].Value.Split(',')[0].Trim()
$entetes = @{}
if ($cleAcces) { $entetes['x-hpl-key'] = $cleAcces }
$ok = $false
for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 2
    try { $meta = Invoke-RestMethod -UseBasicParsing -Headers $entetes 'http://localhost:8787/v1/meta'; $ok = $true; break } catch {}
}
if (-not $ok) {
    Push-Location $Serveur; docker compose logs --tail 30; Pop-Location
    Stop-Avec "Le serveur ne répond pas. Copie les lignes ci-dessus dans ta demande d'aide (elles ne contiennent pas ta clé)."
    return
}
Write-Host "`nLe serveur HPL tourne sur http://localhost:8787" -ForegroundColor Green
Write-Host ("Patch : {0} · parties analysées : {1} · crawler : {2}" -f $meta.patch, $meta.totalMatches, $meta.crawler.status)
Write-Host "Dans l'appli HPL, onglet Réglages, l'adresse du serveur est http://localhost:8787."
if ($cleAcces) { Write-Host "Une clé d'accès est active : mets-la aussi dans Réglages > Clé d'accès (ligne ACCESS_KEYS du fichier .env)." }
Write-Host "Laisse Docker Desktop ouvert : le serveur collecte des parties en continu."
Set-Content -Path $FichierVersion -Value $derniere

# 6. Mise à jour automatique : chaque nuit à 5 h (ou dès que le PC est allumé
# s'il était éteint), le serveur passe à la dernière version publiée. La tâche lance la
# copie installée de ce script, jamais un script pris en ligne ; elle est réécrite à
# chaque mise à jour, ce qui remplace aussi celle des anciennes installations.
Etape 'Mise à jour automatique du serveur'
try {
    # Lu en UTF-8 : lancé par -File, Windows PowerShell 5 abîmerait les accents.
    $copie = (Join-Path $Dossier 'scripts\installer-serveur-windows.ps1').Replace("'", "''")
    $commande = "`$env:HPL_AUTO='1'; iex (Get-Content -Raw -Encoding UTF8 -LiteralPath '$copie')"
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"$commande`""
    $declencheur = New-ScheduledTaskTrigger -Daily -At 5am
    $options = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName 'HPL - mise à jour du serveur' -Action $action -Trigger $declencheur -Settings $options -Force | Out-Null
    Write-Host 'Le serveur se mettra à jour tout seul chaque nuit (journal : hpl-maj-auto.log dans ton dossier utilisateur).'
} catch {
    Write-Host "Impossible de programmer la mise à jour automatique : $($_.Exception.Message)" -ForegroundColor Yellow
}
if ($Auto) { Stop-Transcript | Out-Null; exit 0 }
Read-Host "`nAppuie sur Entrée pour fermer"
