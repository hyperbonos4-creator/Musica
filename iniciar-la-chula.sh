#!/usr/bin/env bash
# ============================================================
#  Licorera La Chula - arranque automatico para Linux
#  (Debian / Ubuntu). Igual que "Iniciar La Chula.bat" en Windows:
#  instala solo lo que falte (navegador, curl, zenity), se da
#  permisos solo, descarga Node.js local si falta (sin tocar el
#  sistema), instala dependencias y arranca el servidor.
#
#  Primera vez:   bash iniciar-la-chula.sh
#  Despues:       doble clic en el acceso directo del escritorio
# ============================================================
set -e
cd "$(dirname "$0")"

AMARILLO='\033[1;33m'; VERDE='\033[0;32m'; CIAN='\033[0;36m'; ROJO='\033[0;31m'; FIN='\033[0m'

echo ""
echo -e "${AMARILLO}  ==========================================${FIN}"
echo -e "${AMARILLO}            L I C O R E R A                 ${FIN}"
echo -e "${AMARILLO}              L A   C H U L A               ${FIN}"
echo -e "${AMARILLO}  ==========================================${FIN}"
echo ""

# ---------- Permisos automaticos (para los proximos arranques) ----------
chmod +x "$0" 2>/dev/null || true

# ---------- Instalar lo que falte (navegador, curl, zenity, xrandr) ----------
# Detecta que falta y lo instala con apt en un solo paso. Pide la contraseña
# UNA vez y solo la primera vez (despues ya esta todo instalado).
FALTAN=""
command -v curl   >/dev/null 2>&1 || FALTAN="$FALTAN curl"
command -v zenity >/dev/null 2>&1 || FALTAN="$FALTAN zenity"
command -v xrandr >/dev/null 2>&1 || FALTAN="$FALTAN x11-xserver-utils"

# Navegador: sirve Chrome, Brave o Chromium. Si no hay NINGUNO, instala Chromium.
HAY_NAVEGADOR=0
for b in google-chrome-stable google-chrome brave-browser brave chromium chromium-browser; do
  if command -v "$b" >/dev/null 2>&1; then HAY_NAVEGADOR=1; break; fi
done
[ "$HAY_NAVEGADOR" = "0" ] && FALTAN="$FALTAN chromium"

if [ -n "$FALTAN" ]; then
  echo -e "${CIAN}  [!] Falta instalar:${FALTAN}${FIN}"
  echo -e "${CIAN}      Se instala solo (una unica vez). Te va a pedir tu contraseña;${FIN}"
  echo -e "${CIAN}      al escribirla no se ve nada, es normal: escribila y Enter.${FIN}"
  echo ""
  if command -v sudo >/dev/null 2>&1; then
    sudo apt-get update -qq || true
    # shellcheck disable=SC2086
    sudo apt-get install -y $FALTAN || echo -e "${ROJO}  [X] No se pudo instalar. Proba a mano: sudo apt install$FALTAN${FIN}"
  else
    # Debian sin sudo configurado: usar la cuenta root directamente.
    echo -e "${CIAN}      (Esta PC no tiene 'sudo': te pide la contraseña de ROOT.)${FIN}"
    su root -c "apt-get update -qq; apt-get install -y $FALTAN" || echo -e "${ROJO}  [X] No se pudo instalar. Proba a mano como root: apt install$FALTAN${FIN}"
  fi
  echo ""
fi

# ---------- Buscar Node ----------
NODE=""
if command -v node >/dev/null 2>&1; then
  NODE="$(command -v node)"
elif [ -x "./node/bin/node" ]; then
  NODE="./node/bin/node"
fi

# ---------- Descargar Node local si falta (sin sudo) ----------
if [ -z "$NODE" ]; then
  echo -e "${CIAN}  [!] Node.js no encontrado. Descargando copia local (primera vez)...${FIN}"
  ARCH="$(uname -m)"
  case "$ARCH" in
    x86_64)  NARCH="x64" ;;
    aarch64) NARCH="arm64" ;;
    *) echo -e "${ROJO}  [X] Arquitectura no soportada: $ARCH${FIN}"; exit 1 ;;
  esac
  # Ultima LTS (si falla la consulta, usa una version conocida)
  VER=""
  if command -v python3 >/dev/null 2>&1; then
    VER="$(curl -fsSL https://nodejs.org/dist/index.json 2>/dev/null | python3 -c 'import sys,json; print(next(e["version"] for e in json.load(sys.stdin) if e.get("lts")))' 2>/dev/null || true)"
  fi
  [ -z "$VER" ] && VER="v22.11.0"
  NAME="node-$VER-linux-$NARCH"
  URL="https://nodejs.org/dist/$VER/$NAME.tar.xz"
  echo -e "${CIAN}  [>] Bajando $NAME ...${FIN}"
  TMP="$(mktemp -d)"
  if command -v curl >/dev/null 2>&1; then
    curl -fL "$URL" -o "$TMP/node.tar.xz"
  else
    wget -q "$URL" -O "$TMP/node.tar.xz"
  fi
  tar -xJf "$TMP/node.tar.xz" -C "$TMP"
  rm -rf ./node
  mv "$TMP/$NAME" ./node
  rm -rf "$TMP"
  NODE="./node/bin/node"
  echo -e "${VERDE}  [OK] Node.js instalado localmente.${FIN}"
fi

echo -e "${VERDE}  [OK] Motor: Node $($NODE -v)${FIN}"
NODE_DIR="$(dirname "$NODE")"
export PATH="$PWD/$NODE_DIR:$PATH"

# ---------- Dependencias (primera vez) ----------
if [ ! -d node_modules ]; then
  echo -e "${CIAN}  [!] Instalando dependencias (primera vez, necesita internet)...${FIN}"
  if command -v npm >/dev/null 2>&1; then
    npm install --no-audit --no-fund
  else
    "$NODE" "$NODE_DIR/../lib/node_modules/npm/bin/npm-cli.js" install --no-audit --no-fund
  fi
  echo -e "${VERDE}  [OK] Dependencias instaladas.${FIN}"
fi

# ---------- Acceso directo en el escritorio (primera vez) ----------
DESK="$HOME/Escritorio"; [ -d "$DESK" ] || DESK="$HOME/Desktop"
if [ -d "$DESK" ] && [ ! -f "$DESK/la-chula-musica.desktop" ]; then
  cat > "$DESK/la-chula-musica.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Licorera La Chula
Comment=Musica para el billar
Exec=bash -c 'cd "$PWD" && ./iniciar-la-chula.sh'
Icon=$PWD/public/logo.png
Terminal=true
Categories=AudioVideo;
EOF
  chmod +x "$DESK/la-chula-musica.desktop"
  # GNOME (Debian/Ubuntu modernos) pide marcarlo como confiable:
  command -v gio >/dev/null 2>&1 && gio set "$DESK/la-chula-musica.desktop" metadata::trusted true 2>/dev/null || true
  echo -e "${VERDE}  [OK] Acceso directo creado en el escritorio.${FIN}"
fi

# ---------- Arrancar ----------
echo ""
echo -e "${AMARILLO}  [*] Encendiendo servidor de musica...${FIN}"
echo ""
exec "$NODE" server.js
