# ============================================================
#  Crea un acceso directo "Billar Music" en el escritorio,
#  con el icono del logo. Genera logo.ico desde logo.png.
# ============================================================
$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

$png = Join-Path $PSScriptRoot 'logo.png'
if (-not (Test-Path $png)) { $png = Join-Path $PSScriptRoot 'public\logo.png' }
$ico = Join-Path $PSScriptRoot 'logo.ico'

# Convertir logo.png -> logo.ico (si hace falta)
if ((Test-Path $png) -and -not (Test-Path $ico)) {
  try {
    Add-Type -AssemblyName System.Drawing
    $src = [System.Drawing.Image]::FromFile($png)
    $size = 256
    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($src, 0, 0, $size, $size)
    $g.Dispose()
    $hicon = $bmp.GetHicon()
    $icon = [System.Drawing.Icon]::FromHandle($hicon)
    $fs = [System.IO.File]::Open($ico, 'Create')
    $icon.Save($fs)
    $fs.Close()
    $icon.Dispose(); $bmp.Dispose(); $src.Dispose()
  } catch {
    Write-Host "No pude generar el icono (se usara el icono por defecto): $($_.Exception.Message)"
  }
}

$bat = Join-Path $PSScriptRoot 'Iniciar La Chula.bat'
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desktop 'La Chula Musica.lnk'

$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($lnk)
$sc.TargetPath = $bat
$sc.WorkingDirectory = $PSScriptRoot
if (Test-Path $ico) { $sc.IconLocation = "$ico,0" }
$sc.Description = 'Licorera La Chula - Musica'
$sc.Save()

Write-Host ""
Write-Host "Acceso directo 'Billar Music' creado en el escritorio." -ForegroundColor Green
