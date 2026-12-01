<#
.SYNOPSIS
  Sets up (first run only) and starts AFIS on this computer: MongoDB, API, ML service and UI.

.DESCRIPTION
  Local development only. Nothing here connects to Atlas, production, FOIS/CRIS or any shared
  service, and afis-backend/.env is never read (scripts/dev-local.js disables it).

  Missing Node and Python dependencies are installed first.

  First run (this folder has no local database yet, i.e. no .local-data\mongo):
    - creates the demo data in afis_local (dev-local.js --seed, then --migrate),
    - loads the OpenStreetMap rail network snapshot shipped in
      afis-backend/data/network/osm-india-rail-network.json (skip with -NoRailNetwork),
    - imports the historical freight datasets in data\ and publishes those that pass validation.
  The demo data is only ever created in a database this script has just created in this folder.
  An existing database is never seeded, migrated or changed by this script.

  Each service opens in its own PowerShell window; close those windows to stop AFIS.
  A service whose port is already in use is assumed to be running and is not started again.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\start-afis.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\start-afis.ps1 -MongoPort 27019 -ApiPort 5031 -MlPort 8001 -UiPort 8091
#>
param(
  [int]$MongoPort = 27018,
  [int]$ApiPort = 5001,
  [int]$MlPort = 8000,
  [int]$UiPort = 8080,
  # First run only: do not load the OpenStreetMap rail network into the new database.
  [switch]$NoRailNetwork,
  # Run the alert and weather jobs (off by default so the data only changes when you change it).
  [switch]$ScheduledJobs,
  [switch]$NoBrowser
)

$root = $PSScriptRoot
$backend = Join-Path $root 'afis-backend'
$frontend = Join-Path $root 'afis-frontend'
$ml = Join-Path $root 'afis-ml'
$dataDir = Join-Path $root '.local-data'
$mongoDir = Join-Path $dataDir 'mongo'
$pendingMarker = Join-Path $dataDir 'first-run-pending'
$networkFile = Join-Path $backend 'data\network\osm-india-rail-network.json'
$venvDir = Join-Path $ml '.venv-win'
$venvPython = Join-Path $venvDir 'Scripts\python.exe'
$dbName = 'afis_local'

function Step([string]$text) { Write-Host ''; Write-Host "== $text" -ForegroundColor Cyan }
function Info([string]$text) { Write-Host "   $text" }
function Fail([string]$text) { Write-Host ''; Write-Host $text -ForegroundColor Red; exit 1 }

function Test-Port([int]$port) {
  $client = New-Object System.Net.Sockets.TcpClient
  try { $client.Connect('127.0.0.1', $port); $true } catch { $false } finally { $client.Close() }
}

function Wait-Port([int]$port, [string]$name, [int]$seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while (-not (Test-Port $port)) {
    if ((Get-Date) -gt $deadline) { Fail "$name did not start on port $port within $seconds seconds. Check its window for the error." }
    Start-Sleep -Seconds 2
  }
}

function Quote([string]$text) { "'" + $text.Replace("'", "''") + "'" }

# Opens a new PowerShell window running $command in $dir (encoded, so paths with spaces work).
function Start-Window([string]$title, [string]$dir, [string]$command) {
  $text = "`$Host.UI.RawUI.WindowTitle = $(Quote $title); Set-Location -LiteralPath $(Quote $dir); $command"
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($text))
  Start-Process powershell.exe -ArgumentList '-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $encoded | Out-Null
}

# Runs a small Node script inside afis-backend (so it can use its mongoose); returns its output.
function Invoke-BackendNode([string]$js, [string]$arg) {
  Push-Location $backend
  try { $out = & node -e $js $arg; [pscustomobject]@{ Code = $LASTEXITCODE; Output = ($out -join "`n") } } finally { Pop-Location }
}

function Add-SetupStep([string]$name) { Add-Content -LiteralPath $pendingMarker -Value $name -Encoding ascii }
function Test-SetupStep([string]$name) { @(Get-Content -LiteralPath $pendingMarker) -contains $name }

# 1. Tools -----------------------------------------------------------------------------------
Step 'Checking Node.js and Python'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js is not installed. Install the LTS version from https://nodejs.org and run this script again.' }
Info "Node.js $(& node --version)"

$python = $null
foreach ($candidate in 'py -3.14', 'py -3', 'python') {
  $parts = $candidate -split ' '
  $exe = $parts[0]
  if (-not (Get-Command $exe -ErrorAction SilentlyContinue)) { continue }
  $pyArgs = @($parts | Select-Object -Skip 1)
  $version = $null
  try { $version = & $exe @pyArgs -c 'import sys; print(sys.version_info[0] * 100 + sys.version_info[1])' 2>$null } catch { }
  if ($LASTEXITCODE -eq 0 -and $version -and [int]$version -ge 310) { $python = @{ Exe = $exe; Args = $pyArgs }; break }
}
if (-not (Test-Path -LiteralPath $venvPython) -and -not $python) {
  Fail 'Python 3.10 or newer is not installed. Install it from https://www.python.org (tick "Add python.exe to PATH") and run this script again.'
}

# 2. Dependencies (only what is missing) -----------------------------------------------------
foreach ($app in @(@{ Name = 'afis-backend'; Dir = $backend }, @{ Name = 'afis-frontend'; Dir = $frontend })) {
  if (Test-Path -LiteralPath (Join-Path $app.Dir 'node_modules\.package-lock.json')) { continue }
  Step "Installing $($app.Name) packages (npm ci, a few minutes)"
  Push-Location $app.Dir
  try { & npm ci --include=dev --no-audit --no-fund; $code = $LASTEXITCODE } finally { Pop-Location }
  if ($code -ne 0) { Fail "npm ci failed in $($app.Name) (exit code $code)." }
}

$venvDone = Join-Path $venvDir 'afis-requirements-installed'
if (-not (Test-Path -LiteralPath $venvDone)) {
  Step 'Installing the ML service packages (Python virtual environment, a few minutes)'
  if (-not (Test-Path -LiteralPath $venvPython)) {
    & $python.Exe @($python.Args) -m venv $venvDir
    if ($LASTEXITCODE -ne 0) { Fail 'Could not create the Python virtual environment in afis-ml\.venv-win.' }
  }
  & $venvPython -m pip install --disable-pip-version-check -r (Join-Path $ml 'requirements-lock.txt')
  if ($LASTEXITCODE -ne 0) {
    Info 'The tested versions (requirements-lock.txt) could not be installed for this Python; using the supported ranges in requirements.txt.'
    & $venvPython -m pip install --disable-pip-version-check -r (Join-Path $ml 'requirements.txt')
    if ($LASTEXITCODE -ne 0) { Fail 'pip install failed in afis-ml.' }
  }
  Set-Content -LiteralPath $venvDone -Value 'requirements installed by start-afis.ps1' -Encoding ascii
}

# 3. MongoDB ---------------------------------------------------------------------------------
if (-not (Test-Path -LiteralPath $mongoDir)) {
  # A new database in this folder: remember that its first-run setup has not finished.
  New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
  Set-Content -LiteralPath $pendingMarker -Value 'AFIS first-run setup has not finished. Completed steps:' -Encoding ascii
}
$setupPending = Test-Path -LiteralPath $pendingMarker
$mongoUri = "mongodb://127.0.0.1:$MongoPort/?replicaSet=rs0"

Step "MongoDB on port $MongoPort"
if (Test-Port $MongoPort) {
  if ($setupPending) {
    Fail ("Port $MongoPort is already used by another MongoDB, but the database in this folder has not been set up yet.`n" +
      "Setting it up now would write demo data into that other database, so nothing was changed.`n" +
      "Close the other MongoDB (or the 'AFIS MongoDB' window) and run this script again, or choose another port with -MongoPort.")
  }
  Info 'already running'
} else {
  if (-not (Test-Path -LiteralPath $mongoDir)) { Info 'First start downloads MongoDB 8.2.2 (about 600 MB); this can take several minutes.' }
  Start-Window 'AFIS MongoDB' $backend ("`$env:LOCAL_MONGO_PORT = '$MongoPort'; `$env:LOCAL_MONGO_DBPATH = $(Quote $mongoDir); " +
    "Remove-Item Env:LOCAL_MONGO_EPHEMERAL -ErrorAction SilentlyContinue; node scripts\local-mongo.js")
  Wait-Port $MongoPort 'MongoDB' 1200
}
$ready = "const m=require('mongoose');m.connect(process.argv[1],{serverSelectionTimeoutMS:4000}).then(()=>m.connection.db.admin().command({hello:1})).then(r=>process.exit(r.isWritablePrimary?0:1)).catch(()=>process.exit(1))"
$deadline = (Get-Date).AddSeconds(120)
while ((Invoke-BackendNode $ready $mongoUri).Code -ne 0) {
  if ((Get-Date) -gt $deadline) { Fail 'MongoDB started but its replica set did not become ready. Check the AFIS MongoDB window.' }
  Start-Sleep -Seconds 2
}
Info 'ready'

# 4. First-run data (only in the database created above) ------------------------------------
if ($setupPending) {
  $env:LOCAL_MONGO_PORT = "$MongoPort"
  $env:LOCAL_DB_NAME = $dbName
  $devLocal = Join-Path $backend 'scripts\dev-local.js'

  if (-not (Test-SetupStep 'seed')) {
    $count = "const m=require('mongoose');m.connect(process.argv[1],{serverSelectionTimeoutMS:5000}).then(()=>m.connection.db.collection('users').countDocuments()).then(n=>{console.log(n);process.exit(0)}).catch(e=>{console.error(e.message);process.exit(1)})"
    $users = Invoke-BackendNode $count "mongodb://127.0.0.1:$MongoPort/$($dbName)?replicaSet=rs0"
    if ($users.Code -ne 0) { Fail "Could not read $dbName before creating the demo data." }
    if ([int]$users.Output -ne 0) {
      Fail ("$dbName already has $($users.Output) user(s), so the demo data was not created (it would replace them).`n" +
        "If this database is complete, delete $pendingMarker and run this script again.")
    }
    Step "Creating the demo data in $dbName (first run)"
    & node $devLocal --seed
    if ($LASTEXITCODE -ne 0) { Fail 'Creating the demo data failed. Fix the error above and run this script again.' }
    Add-SetupStep 'seed'
  }
  if (-not (Test-SetupStep 'migrate')) {
    Step 'Running the database migrations (first run)'
    & node $devLocal --migrate
    if ($LASTEXITCODE -ne 0) { Fail 'The migrations failed. Fix the error above and run this script again.' }
    Add-SetupStep 'migrate'
  }
  if (-not $NoRailNetwork -and -not (Test-SetupStep 'network')) {
    Step 'Loading the OpenStreetMap rail network snapshot (first run)'
    & node $devLocal --ingest-network --network-file $networkFile
    if ($LASTEXITCODE -ne 0) { Fail 'Loading the rail network failed. Fix the error above and run this script again.' }
    Add-SetupStep 'network'
  }
  if (-not (Test-SetupStep 'datasets')) {
    # Historical statistics in data\ (Rajya Sabha answers from data.gov.in): validated, staged, and
    # published only if validation passed; a dataset that needs review stays staged.
    Step 'Importing the historical freight datasets (first run)'
    & node $devLocal --datasets import all
    if ($LASTEXITCODE -eq 1) { Fail 'Importing the datasets failed. Fix the error above and run this script again.' }
    if ($LASTEXITCODE -eq 2) { Info 'Some dataset files failed validation and were not imported (see above).' }
    & node $devLocal --datasets publish all
    if ($LASTEXITCODE -ne 0) { Fail 'Publishing the datasets failed. Fix the error above and run this script again.' }
    Add-SetupStep 'datasets'
  }
  Remove-Item -LiteralPath $pendingMarker
  Info 'first-run setup finished'
}

# 5. ML service, API and UI ------------------------------------------------------------------
$jobs = if ($ScheduledJobs) { 'true' } else { 'false' }
$services = @(
  @{ Name = 'ML service'; Port = $MlPort; Dir = $ml
     Command = "& .\.venv-win\Scripts\python.exe -m uvicorn main:app --port $MlPort" },
  @{ Name = 'API'; Port = $ApiPort; Dir = $backend
     Command = ("`$env:LOCAL_MONGO_PORT = '$MongoPort'; `$env:LOCAL_DB_NAME = '$dbName'; `$env:LOCAL_BACKEND_PORT = '$ApiPort'; " +
       "`$env:LOCAL_FRONTEND_URL = 'http://localhost:$UiPort'; `$env:ML_SERVICE_URL = 'http://localhost:$MlPort'; " +
       "`$env:ENABLE_SCHEDULED_JOBS = '$jobs'; node scripts\dev-local.js") },
  @{ Name = 'UI'; Port = $UiPort; Dir = $frontend
     Command = "`$env:VITE_API_URL = 'http://localhost:$ApiPort/api'; npx vite --port $UiPort --strictPort" }
)
foreach ($s in $services) {
  Step "$($s.Name) on port $($s.Port)"
  if (Test-Port $s.Port) { Info 'already running'; continue }
  Start-Window "AFIS $($s.Name)" $s.Dir $s.Command
}
foreach ($s in $services) { Wait-Port $s.Port $s.Name 300 }

Step 'AFIS is running'
Info "Open http://localhost:$UiPort and sign in with a demo account"
Info '(listed in afis-backend\src\utils\seedData.ts, around lines 381-383).'
Info 'The map background tiles come from tile.openstreetmap.org and need an internet connection;'
Info 'stations and railway track come from the snapshot in this folder.'
Info 'Close the AFIS windows to stop it.'
if (-not $NoBrowser) { Start-Process "http://localhost:$UiPort/" }
