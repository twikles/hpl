# Installe et lance le serveur de stats HPL sur ce PC Windows (Docker Desktop).
# Usage, dans PowerShell :
#   irm https://raw.githubusercontent.com/twikles/hpl/main/scripts/installer-serveur-windows.ps1 | iex
# Relancer la même commande met le serveur à jour (la clé et les données sont conservées).

$ErrorActionPreference = 'Stop'
$Branche = 'main'
$Dossier = Join-Path $HOME 'hpl'
$Serveur = Join-Path $Dossier 'crates\server'
# Ne pas rester dans le dossier qu'on va remplacer (Windows refuse de le supprimer).
Set-Location $HOME

function Etape($texte) { Write-Host "`n==> $texte" -ForegroundColor Magenta }
function Stop-Avec($texte) { Write-Host "`n$texte" -ForegroundColor Yellow; Read-Host 'Appuie sur Entrée pour fermer'; return }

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

# 2. Code source (archive GitHub, pas besoin de Git)
Etape 'Téléchargement de HPL'
$tmp = Join-Path $env:TEMP ('hpl-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null
$zip = Join-Path $tmp 'hpl.zip'
Invoke-WebRequest -UseBasicParsing "https://codeload.github.com/twikles/hpl/zip/refs/heads/$Branche" -OutFile $zip
Expand-Archive -Path $zip -DestinationPath $tmp
$source = Join-Path $tmp "hpl-$Branche"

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
Etape 'Construction et lancement du serveur (la première fois : 5 à 10 minutes)'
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
    Stop-Avec "Le serveur ne répond pas. Copie les lignes ci-dessus à Claude (elles ne contiennent pas ta clé)."
    return
}
Write-Host "`nLe serveur HPL tourne sur http://localhost:8787" -ForegroundColor Green
Write-Host ("Patch : {0} · parties analysées : {1} · crawler : {2}" -f $meta.patch, $meta.totalMatches, $meta.crawler.status)
Write-Host "Dans l'appli HPL, onglet Réglages, l'adresse du serveur est http://localhost:8787."
if ($cleAcces) { Write-Host "Une clé d'accès est active : mets-la aussi dans Réglages > Clé d'accès (ligne ACCESS_KEYS du fichier .env)." }
Write-Host "Laisse Docker Desktop ouvert : le serveur collecte des parties en continu."
Read-Host "`nAppuie sur Entrée pour fermer"
