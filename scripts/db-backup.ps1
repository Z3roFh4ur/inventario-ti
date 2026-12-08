<#
    db-backup.ps1
    -----------------------------------------------------------------------
    Cria uma copia completa (schema + dados) da base de dados PostgreSQL
    usada pelo backend, para poderes recriar a BD noutro PC sem pgAdmin.

    Como funciona (resumo):
      1. Le "backend\.env" e tira de la a DATABASE_URL (utilizador, password,
         host, porta, nome da BD) -- assim nao ha credenciais duplicadas
         neste script; se um dia mudares a password no .env, o backup
         acompanha automaticamente.
      2. Encontra o pg_dump.exe da instalacao do PostgreSQL (vem sempre
         junto com o servidor, mesmo sem o pgAdmin instalado).
      3. Corre pg_dump em formato "custom" (-Fc): um ficheiro binario
         comprimido que o pg_restore consegue recriar por completo (tabelas,
         indices, sequencias e TODOS os dados) -- e o formato recomendado
         para backups, ao contrario de um simples .sql.
      4. Guarda o ficheiro em "backend\backups\" com data/hora no nome.

    Uso:
      .\scripts\db-backup.ps1

    O ficheiro gerado (*.dump) fica de fora do git (ver .gitignore) --
    tens de o copiar manualmente (USB, cloud, etc.) para o outro PC.
    Para recriar a BD la, usa scripts\db-restore.ps1 com esse ficheiro.
#>

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$EnvFile = Join-Path $RepoRoot "backend\.env"
$BackupDir = Join-Path $RepoRoot "backend\backups"

if (-not (Test-Path $EnvFile)) {
    throw "Nao encontrei $EnvFile -- precisas de ter o backend configurado (DATABASE_URL) antes de fazer backup."
}

# --- Ler DATABASE_URL de dentro do .env sem o carregar no ambiente todo ---
# Formato esperado: postgresql+psycopg2://user:password@host:port/dbname
# (host pode vir entre parenteses retos, ex.: [::1], para enderecos IPv6)
$linha = Get-Content $EnvFile | Where-Object { $_ -match "^\s*DATABASE_URL\s*=" } | Select-Object -First 1
if (-not $linha) {
    throw "Nao encontrei DATABASE_URL dentro de $EnvFile."
}
$url = ($linha -split "=", 2)[1].Trim()

$padrao = '^postgresql(?:\+psycopg2)?://(?<user>[^:]+):(?<pass>[^@]*)@(?<host>\[[^\]]+\]|[^:/]+):(?<port>\d+)/(?<db>.+)$'
$m = [regex]::Match($url, $padrao)
if (-not $m.Success) {
    throw "Nao consegui interpretar a DATABASE_URL do .env (formato inesperado)."
}
$dbUser = $m.Groups["user"].Value
$dbPass = $m.Groups["pass"].Value
$dbHost = $m.Groups["host"].Value.Trim('[', ']')   # tira os [] do IPv6, o pg_dump nao os quer
$dbPort = $m.Groups["port"].Value
$dbName = $m.Groups["db"].Value

# --- Localizar o pg_dump.exe (vem com o instalador do servidor PostgreSQL) ---
$pgDump = Get-Command "pg_dump.exe" -ErrorAction SilentlyContinue
if (-not $pgDump) {
    $encontrado = Get-ChildItem "C:\Program Files\PostgreSQL" -Recurse -Filter "pg_dump.exe" -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -notmatch "pgAdmin" } |
        Sort-Object FullName -Descending | Select-Object -First 1
    if (-not $encontrado) {
        throw "Nao encontrei pg_dump.exe. Confirma que o PostgreSQL (servidor) esta instalado neste PC."
    }
    $pgDumpPath = $encontrado.FullName
} else {
    $pgDumpPath = $pgDump.Source
}

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$destino = Join-Path $BackupDir "$dbName`_$timestamp.dump"

Write-Host "A fazer backup de '$dbName' ($dbHost`:$dbPort) para:" -ForegroundColor Cyan
Write-Host "  $destino"

# PGPASSWORD e a forma padrao de passar a password ao pg_dump sem prompt
# interativo; definimo-la so para este processo e limpamos a seguir.
# PGCONNECT_TIMEOUT: este PC tem um bug conhecido no loopback de rede que por
# vezes faz uma ligacao nova ficar presa em vez de falhar -- sem isto, o
# pg_dump podia ficar pendurado para sempre; com isto, falha em 10s e da
# para simplesmente tentar outra vez.
$env:PGPASSWORD = $dbPass
$env:PGCONNECT_TIMEOUT = "10"
try {
    & $pgDumpPath --host=$dbHost --port=$dbPort --username=$dbUser --dbname=$dbName `
        --format=custom --no-owner --no-privileges --file=$destino
    if ($LASTEXITCODE -ne 0) {
        throw "pg_dump terminou com erro (codigo $LASTEXITCODE)."
    }
} finally {
    Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:\PGCONNECT_TIMEOUT -ErrorAction SilentlyContinue
}

Write-Host "Backup concluido." -ForegroundColor Green
Write-Host "Leva este ficheiro contigo (USB/cloud) e usa scripts\db-restore.ps1 no outro PC."
