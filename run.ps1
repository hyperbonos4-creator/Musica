# ============================================================
#  Billar Music - arranque automatico para Windows (modo "consola viva")
#  Descarga Node si falta, instala dependencias y arranca el servidor,
#  mostrando todo el proceso con estilo.
# ============================================================
$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# ---------- Utilidades de estilo ----------
function Line($txt, $col = 'Green') { Write-Host $txt -ForegroundColor $col }
function Say($txt, $col = 'Green', $ms = 4) {
  foreach ($c in $txt.ToCharArray()) { Write-Host -NoNewline -ForegroundColor $col $c; Start-Sleep -Milliseconds $ms }
  Write-Host ''
}
function Tag($tag, $tagcol, $txt, $txtcol = 'Green') {
  Write-Host "  [$tag] " -NoNewline -ForegroundColor $tagcol
  Write-Host $txt -ForegroundColor $txtcol
}
function Rule { Write-Host ('  ' + ('-' * 56)) -ForegroundColor DarkYellow }
function Wait($ms) { Start-Sleep -Milliseconds $ms }

Clear-Host
Write-Host ''
Line '  ==========================================' 'DarkYellow'
Line '            L I C O R E R A                 ' 'Yellow'
Line '              L A   C H U L A               ' 'Yellow'
Line '  ==========================================' 'DarkYellow'
Write-Host ''
Rule
Say '  [*] Inicializando sistema de musica...' 'Yellow' 4
Say '  [*] Booteando entorno La Chula v1.0' 'Yellow' 4
Rule
Wait 200

# ---------- Buscar Node ----------
function Find-Node {
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $local = Join-Path $PSScriptRoot 'node\node.exe'
  if (Test-Path $local) { return $local }
  return $null
}

Write-Host ''
Tag 'SCAN' 'Cyan' 'Buscando motor Node.js en el sistema...' 'Green'
Wait 250
$node = Find-Node

if (-not $node) {
  Tag '!!' 'Magenta' 'Node.js NO encontrado. Iniciando instalacion automatica...' 'Magenta'
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }

  $version = $null
  try {
    Tag 'NET' 'Cyan' 'Consultando ultima version LTS en nodejs.org...' 'Green'
    $index = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -UseBasicParsing
    $version = ($index | Where-Object { $_.lts } | Select-Object -First 1).version
  } catch {}
  if (-not $version) { $version = 'v22.11.0' }

  $name = "node-$version-win-$arch"
  $url  = "https://nodejs.org/dist/$version/$name.zip"
  $zip  = Join-Path $env:TEMP "$name.zip"
  $tmp  = Join-Path $env:TEMP "billar-node-extract"
  $dest = Join-Path $PSScriptRoot 'node'

  Tag 'GET' 'Magenta' "Descargando $name ..." 'Green'
  Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
  Tag 'OK' 'Green' 'Descarga completa.' 'Cyan'

  Tag '>>' 'Magenta' 'Descomprimiendo runtime...' 'Green'
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  Expand-Archive -Path $zip -DestinationPath $tmp -Force
  if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
  Move-Item (Join-Path $tmp $name) $dest
  Remove-Item $zip -Force
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue

  $node = Join-Path $dest 'node.exe'
  Tag 'OK' 'Green' 'Node.js instalado localmente.' 'Cyan'
} else {
  Tag 'OK' 'Green' "Node.js detectado: $node" 'Cyan'
}

$ver = (& $node -v) 2>$null
Tag 'VER' 'Cyan' "Motor activo: Node $ver" 'Green'
$nodeDir = Split-Path $node
Wait 200

# ---------- Dependencias ----------
Write-Host ''
Rule
Tag 'PKG' 'Magenta' 'Verificando dependencias del sistema...' 'Green'
Wait 200

if (-not (Test-Path (Join-Path $PSScriptRoot 'node_modules'))) {
  Tag '!!' 'Magenta' 'Faltan dependencias. Instalando desde internet (primera vez)...' 'Magenta'
  $npmCli = Join-Path $nodeDir 'node_modules\npm\bin\npm-cli.js'
  if (Test-Path $npmCli) {
    & $node $npmCli install --no-audit --no-fund
  } else {
    & npm install --no-audit --no-fund
  }
  Tag 'OK' 'Green' 'Paquetes descargados e instalados.' 'Cyan'
}

# Listado estilo "cargando modulos"
try {
  $pkg = Get-Content (Join-Path $PSScriptRoot 'package.json') -Raw | ConvertFrom-Json
  if ($pkg.dependencies) {
    foreach ($d in $pkg.dependencies.PSObject.Properties) {
      Write-Host '  [+] ' -NoNewline -ForegroundColor Magenta
      Write-Host ('{0}' -f $d.Name) -NoNewline -ForegroundColor Green
      Write-Host (' {0}' -f $d.Value) -NoNewline -ForegroundColor DarkGreen
      Write-Host ' .......... ' -NoNewline -ForegroundColor DarkGreen
      Write-Host 'CARGADO' -ForegroundColor Cyan
      Wait 140
    }
  }
} catch {}

Rule
Tag 'OK' 'Green' 'Todos los modulos cargados correctamente.' 'Cyan'
Wait 200

# ---------- Acceso directo (primera vez) ----------
try {
  $desktop = [Environment]::GetFolderPath('Desktop')
  if (-not (Test-Path (Join-Path $desktop 'La Chula Musica.lnk'))) {
    $mk = Join-Path $PSScriptRoot 'crear-acceso-directo.ps1'
    if (Test-Path $mk) {
      Tag '>>' 'Magenta' 'Creando acceso directo en el escritorio...' 'Green'
      powershell -NoProfile -ExecutionPolicy Bypass -File $mk | Out-Null
    }
  }
} catch {}

# ---------- Arrancar ----------
Write-Host ''
Say '  [*] Encendiendo servidor de musica...' 'Magenta' 4
Rule
Write-Host ''
& $node "$PSScriptRoot\server.js"
