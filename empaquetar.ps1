# ============================================================
#  Crea BillarMusic.zip liviano para llevar a otra PC.
#  Incluye SOLO lo esencial (sin node_modules ni la copia de Node),
#  porque el arranque los instala/descarga solos la primera vez.
# ============================================================
$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

$out = Join-Path $PSScriptRoot 'BillarMusic.zip'
if (Test-Path $out) { Remove-Item $out -Force }

$wanted = @(
  'server.js',
  'package.json',
  'package-lock.json',
  'run.ps1',
  'screens.ps1',
  'Iniciar La Chula.bat',
  'iniciar-la-chula.sh',
  'Crear acceso directo.bat',
  'crear-acceso-directo.ps1',
  'README.md',
  'public'
)

$items = @()
foreach ($w in $wanted) {
  $p = Join-Path $PSScriptRoot $w
  if (Test-Path $p) { $items += $p }
}

Compress-Archive -Path $items -DestinationPath $out -Force

$mb = [math]::Round((Get-Item $out).Length / 1MB, 2)
Write-Host ""
Write-Host "Listo: $out  ($mb MB)" -ForegroundColor Green
Write-Host "Pasa ESE unico archivo a la otra PC, descomprimilo y ejecuta 'Iniciar La Chula.bat'."
