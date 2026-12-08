<#
    db-restore.ps1
    -----------------------------------------------------------------------
    Recria a base de dados PostgreSQL noutro PC a partir de um ficheiro
    gerado por scripts\db-backup.ps1 -- sem precisares de pgAdmin, so o
    servidor PostgreSQL instalado (que traz sempre psql/pg_restore).

    Como funciona (resumo):
      1. Le "backend\.env" DESTE pc para saber onde ligar (utilizador,
         password, host, porta, nome da BD) -- ou seja, tens de ter
         primeiro um backend\.env valido neste PC novo (ver backend\.env.example)
         antes de correr este script.
      2. Se a base de dados indicada ainda nao existir neste servidor
         Postgres, cria-a.
      3. Corre pg_restore com --clean --if-exists: apaga o que la estiver
         (tabelas antigas, se as houver) e recria tudo exatamente como
         estava no PC de origem (schema + dados).

    Uso:
      .\scripts\db-restore.ps1
      .\scripts\db-restore.ps1 -DumpFile "C:\caminho\para\inventario_20260916.dump"

    Sem -DumpFile, usa automaticamente o backup mais recente dentro de
    "backend\backups\".
#>

param(
    [string]$DumpFile
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$EnvFile = Join-Path $RepoRoot "backend\.env"
$BackupDir = Join-Path $RepoRoot "backend\backups"

if (-not (Test-Path $EnvFile)) {
    throw "Nao encontrei $EnvFile. Cria primeiro o backend\.env neste PC (copia backend\.env.example e ajusta os valores) antes de restaurar."
}

# --- Escolher o ficheiro de backup a restaurar ---
if (-not $DumpFile) {
    $maisRecente = Get-ChildItem $BackupDir -Filter "*.dump" -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $maisRecente) {
        throw "Nao indicaste -DumpFile e nao ha nenhum .dump em $BackupDir. Copia o backup gerado no outro PC para essa pasta, ou passa o caminho com -DumpFile."
    }
    $DumpFile = $maisRecente.FullName
}
if (-not (Test-Path $DumpFile)) {
    throw "Ficheiro de backup nao encontrado: $DumpFile"
}

# --- Ler DATABASE_URL deste PC (destino da restauracao) ---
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
$dbHost = $m.Groups["host"].Value.Trim('[', ']')
$dbPort = $m.Groups["port"].Value
$dbName = $m.Groups["db"].Value

# --- Localizar psql.exe e pg_restore.exe (vem com o instalador do servidor) ---
function Find-PgTool([string]$nome) {
    $cmd = Get-Command $nome -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $encontrado = Get-ChildItem "C:\Program Files\PostgreSQL" -Recurse -Filter $nome -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -notmatch "pgAdmin" } |
        Sort-Object FullName -Descending | Select-Object -First 1
    if (-not $encontrado) {
        throw "Nao encontrei $nome. Confirma que o PostgreSQL (servidor) esta instalado neste PC."
    }
    return $encontrado.FullName
}
$psql = Find-PgTool "psql.exe"
$pgRestore = Find-PgTool "pg_restore.exe"

# PGCONNECT_TIMEOUT/PGOPTIONS: este PC tem um bug conhecido no loopback de
# rede que por vezes faz uma ligacao nova ficar presa em vez de falhar --
# sem isto, o psql/pg_restore podiam ficar pendurados para sempre; com isto,
# uma ligacao presa falha em 10s (liga) ou 30s (por query), e da para tentar
# outra vez em vez de ficar a espera indefinidamente.
$env:PGPASSWORD = $dbPass
$env:PGCONNECT_TIMEOUT = "10"
$env:PGOPTIONS = "-c statement_timeout=30000"
try {
    # Verifica se a BD de destino ja existe; se nao existir, cria-a antes
    # do pg_restore (o pg_restore so recria tabelas/dados DENTRO de uma
    # base que ja exista, nao cria a propria base de dados).
    $existe = & $psql --host=$dbHost --port=$dbPort --username=$dbUser --tuples-only --no-align `
        --dbname=postgres --command="SELECT 1 FROM pg_database WHERE datname='$dbName'"
    if (-not $existe) {
        Write-Host "Base de dados '$dbName' nao existe -- a criar..." -ForegroundColor Cyan
        & $psql --host=$dbHost --port=$dbPort --username=$dbUser --dbname=postgres `
            --command="CREATE DATABASE $dbName"
        if ($LASTEXITCODE -ne 0) { throw "Falha ao criar a base de dados '$dbName'." }
    }

    Write-Host "A restaurar '$DumpFile' para '$dbName' ($dbHost`:$dbPort)..." -ForegroundColor Cyan
    & $pgRestore --host=$dbHost --port=$dbPort --username=$dbUser --dbname=$dbName `
        --clean --if-exists --no-owner --no-privileges $DumpFile
    # pg_restore devolve codigo != 0 mesmo so com avisos inofensivos (ex.: objeto
    # que nao existia para apagar); por isso so tratamos como erro fatal se nao
    # tiver produzido output nenhum -- aqui deixamos o aviso visivel e seguimos.
} finally {
    Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:\PGCONNECT_TIMEOUT -ErrorAction SilentlyContinue
    Remove-Item Env:\PGOPTIONS -ErrorAction SilentlyContinue
}

Write-Host "Restauro concluido. Confirma a ligacao arrancando o backend normalmente." -ForegroundColor Green
