# 🎵 Licorera La Chula

Sistema para poner musica/videos de YouTube en las TVs del billar y controlarlo
**desde la caja**, sin levantarte y sin que el cliente vea lo que hacés.

- **Buscás por nombre** (sin pegar links) y reproducís al instante.
- Las TVs solo muestran el video; vos manejás todo desde tu monitor.
- Cola de reproduccion: encolás temas y van pasando solos.
- **Silencio rapido**: un boton (o la tecla **M**) baja el volumen al toque
  cuando tenes que atender, y lo restaura cuando volves.
- **Repetir**: off / repetir el tema actual.
- **Modo Offline (sin internet)**: podes DESCARGAR canciones (boton ⬇) para que
  queden guardadas en la PC y sonar aunque se caiga internet. No se descargan
  repetidas. La descarga usa yt-dlp (se baja solo la primera vez).
- **La cola es SOLO para pedidos de clientes.** Lo que pide la gente se lista ahi
  y se va reproduciendo en orden. Las sugeridas de la radio NO se listan.
- **Radio / autoplay**: si no hay pedidos en cola, sigue solo con canciones
  relacionadas al genero que venis escuchando (como YouTube), de fondo y sin
  ocupar la cola. Apenas un cliente pide algo, ese pedido toma prioridad.
- **TV automatica a pantalla completa**: al darle play, si no hay TV abierta,
  se abre sola en pantalla completa en la pantalla extendida (modo kiosko).
- **Publicidad en otra pantalla**: pestaña "Publicidad" para elegir en que
  pantalla (HDMI) va, cargar tus videos MP4 locales, ordenarlos y reproducirlos
  en loop a pantalla completa, mientras las otras pantallas siguen con la musica.
- **Barra de progreso**: ves cuanto va y cuanto dura el tema, y la podes arrastrar
  para adelantar o atrasar la cancion.
- **Tolerante a errores de tipeo**: si escribis mal, te sugiere "¿Quisiste decir?"
  con la correccion (estilo YouTube). Tocas la sugerencia y busca eso.
- **Historial**: pestaña con lo ultimo que sono, para repetir un tema con un clic.
- **Listas de reproduccion**: crea listas con nombre, agregale temas, ordenalas
  o desordenalas y reproducilas en orden o aleatorio. Se guardan en disco.
- Disenado con la identidad de **Licorera La Chula** (negro, dorado y azul).
- 100% open source y se ejecuta en tu propia PC. Sin cuentas ni cuotas.

## Tecnologia

- **Node.js + Express** sirve la app.
- **WebSocket (ws)** sincroniza el estado entre la caja y la TV en tiempo real.
- **[youtubei.js](https://github.com/LuanRT/YouTube.js)** (InnerTube, MIT) hace la
  busqueda en YouTube **sin API key ni limite de cuota**.
- **YouTube IFrame Player** reproduce el video en la TV (oficial y robusto).

## Como usarlo

**Funciona en Windows y en Linux (Debian / Ubuntu).**

### En Windows

1. Doble clic en **`Iniciar La Chula.bat`**. La **primera vez** prepara todo solo:
   si la PC no tiene Node.js, descarga una copia local (no necesita administrador)
   e instala las dependencias. Necesita internet en ese primer arranque. Despues
   abre la consola y el navegador en la pantalla de control (caja).
2. En la pantalla de control, apreta **"Abrir pantalla TV"**. Se abre una ventana nueva.
3. Arrastra esa ventana a la pantalla extendida (las TVs) y elegi una opcion:
   - **"Activar (la muevo yo)"**: habilita el sonido y deja la ventana chica para
     que vos la arrastres a la TV y la agrandes a mano.
   - **"Activar y enviar a la TV"**: detecta la pantalla extendida y manda la
     ventana sola, en grande. La primera vez el navegador te pide permiso para
     "administrar ventanas en tus pantallas": tocá **Permitir**.
   (Tambien tenes "Enviar a TV" y "Pantalla completa" arriba a la derecha de la TV.)
4. Desde la caja: buscas, das **Reproducir** o **+ Cola**, y controlas play/pausa,
   siguiente, anterior y volumen.

### En Linux (Debian / Ubuntu) — paso a paso

Si nunca usaste Linux, segui esto tal cual. **El script instala todo solo**
(navegador, herramientas, Node.js): solo hay que arrancarlo la primera vez
desde la terminal.

1. **Abrir una terminal**: apreta la tecla de Windows (o "Actividades"),
   escribi `terminal` y abri la aplicacion negra que aparece.
2. **Ir a la carpeta del programa**. Si copiaste la carpeta `Billar` al
   escritorio, escribi (con Tab se autocompleta el nombre):

   ```bash
   cd ~/Escritorio/Billar
   ```

   (En sistemas en ingles la carpeta se llama `Desktop`: `cd ~/Desktop/Billar`)
3. **Arrancar** (la primera vez con `bash` adelante; despues ya no hace falta):

   ```bash
   bash iniciar-la-chula.sh
   ```

   La primera vez el script hace todo solo:
   - Instala lo que falte (Chromium si no hay navegador, curl, zenity...).
     Te pide **tu contraseña una sola vez** (al escribirla no se ve nada,
     es normal: escribila y Enter).
   - Descarga Node.js en una carpeta local y las dependencias.
   - Se da permisos de ejecucion solo.
   - **Crea el acceso directo "Licorera La Chula" en el escritorio**: los
     proximos dias arrancas con doble clic ahi, sin abrir la terminal.
     (Si al hacer doble clic pregunta, elegi "Ejecutar" o "Confiar y ejecutar".)

Despues es igual que en Windows: se abre el navegador con la pantalla de
control, apretas "Abrir pantalla TV" y listo. Todo lo demas (cola, radio,
offline, publicidad, listas) funciona igual.

**Notas de Linux:**
- **Navegador**: usa Google Chrome si esta instalado; si no, **Brave**; si no,
  Chromium (el que instala solo). Los tres funcionan igual para esto.
- Para **apagar** el programa: cerra la ventana del navegador y en la terminal
  apreta `Ctrl+C` (o cerra la terminal).
- Si quedaron procesos colgados y suenan dos canciones a la vez, en una
  terminal corre: `pkill -f "node server.js"` y volve a arrancar.

### Silencio rapido
Cuando se te acerca un cliente, apreta el boton **🔇 Silencio rapido** (o la tecla **M**):
el volumen baja al instante. Apretalo de nuevo (o **M**) y vuelve al volumen anterior.
Si moves el volumen a mano, el silencio rapido se cancela solo.

### Historial
En el panel izquierdo, la pestaña **Historial** muestra lo ultimo que sono.
Con **Reproducir** lo pones de nuevo al toque, o con **+ Cola** lo agregas al final.
El boton **Borrar historial** lo vacia.

### Repetir
El boton **🔁 Repetir** alterna entre dos modos:
- **Off**: al terminar la cola, sigue la radio (o para).
- **Una** (🔂): repite el tema actual una y otra vez.

### Listas de reproduccion
En la pestaña **Listas** podes:
- **Crear** una lista con nombre (arriba de todo).
- Agregar temas a una lista con el boton **+ Lista** que aparece en cada resultado
  de busqueda y en el historial.
- **Guardar como lista** toda la cola actual (boton arriba de la cola).
- Abrir una lista para ver sus temas, **subir/bajar** el orden o **quitar** temas.
- **🔀 Desordenar** la lista, **✏ Renombrar** o **🗑 Borrar**.
- **▶︎ Reproducir** una lista en orden o desordenada (te pregunta cual).

Las listas se guardan en el archivo **`playlists.json`**, asi que siguen ahi
aunque cierres y abras el programa.

### Publicidad (otra pantalla / otro negocio)
En la pestaña **Publicidad**:
1. **Detectar pantallas** y elegir en cual va la publicidad (por ejemplo la de 90").
2. **Agregar videos**: se abre el explorador de Windows para elegir tus MP4 locales.
3. Ordenarlos con ▲▼ y quitar con ✕.
4. **Poner en pantalla**: abre esos videos en loop, a pantalla completa, en la
   pantalla elegida. Las demas pantallas siguen mostrando la musica.
5. **Detener** para cerrar la publicidad.

Nota: la publicidad va **muteada** por defecto para no pisar la musica del billar.

### Offline (sin internet)
Para no quedarte sin musica si se cae internet:
1. Cuando tengas internet, descarga tus canciones: en Resultados, Historial o
   Listas, toca el boton **⬇**. Tambien podes bajar una lista completa.
2. Las descargas quedan en la carpeta `offline/` (no se repiten).
3. En la pestaña **Offline** ves lo descargado y su progreso.
4. Si se cae internet, entra a **Offline** y toca **Reproducir offline** (o
   Aleatorio): suena todo lo descargado, sin internet.

La primera descarga baja el motor `yt-dlp` (una sola vez, requiere internet).

### Bonus: controlar desde el celular
Mientras la PC corre el programa, desde el celular (misma red wifi) entra a
`http://IP-DE-LA-PC:5055/`. Para saber la IP:
- **Windows**: en la consola corre `ipconfig` y usa la "Direccion IPv4".
- **Linux**: en una terminal corre `hostname -I` (la primera que aparece).

## Pasarlo a otra PC (liviano)

`node_modules` son miles de archivos y la transferencia se hace eterna. Por eso:

1. En esta PC, doble clic en **`Empaquetar para llevar.bat`**. Crea **`BillarMusic.zip`**
   (un solo archivo, ~1.6 MB) con lo esencial, **sin** node_modules ni Node.
2. Pasa **ese unico archivo** por USB o LocalSend (vuela, es uno solo).
3. En la otra PC:
   - **Windows**: descomprimi el zip y doble clic en **`Iniciar La Chula.bat`**.
   - **Linux (Debian/Ubuntu)**: descomprimi el zip, abri una terminal en esa
     carpeta y corre `bash iniciar-la-chula.sh` (instala todo solo).

   La primera vez descarga Node y las dependencias solo (necesita internet, que la
   PC del billar ya tiene para YouTube).

## Acceso directo en el escritorio

- El **primer arranque** crea solo un acceso directo **"Licorera La Chula"** en el
  escritorio, con el icono del logo.
- Si querés crearlo a mano (o recrearlo), doble clic en **`Crear acceso directo.bat`**.

## Arranque manual (opcional, si ya tenes Node)

```bash
npm install   # solo la primera vez
npm start
```

Luego abri http://localhost:5055/ (control) y http://localhost:5055/player.html (TV).

## Notas

- Si el audio no arranca solo la primera vez, asegurate de haber tocado
  "Activar pantalla" en la ventana de la TV.
- **No hace falta abrir la pantalla TV a mano**: al darle Reproducir, si no hay
  una TV abierta, se abre sola. La primera vez tocá "Activar pantalla" una vez.
- **Cerrar la caja cierra todo.** Si cerras el panel principal (o la consola del
  servidor), las pantallas de TV se cierran solas en unos segundos.
- **Usa una sola ventana de TV.** Si abris otra, la anterior se pone en espera y
  se silencia sola (para que nunca suenen dos a la vez).
- **El programa corre una sola vez.** Si lo abris de nuevo mientras ya estaba
  prendido, no levanta otro: solo abre el navegador en el que ya estaba.
- Tu splitter HDMI manda la misma imagen a las 2 TVs, por eso con una sola
  ventana de reproductor alcanza para las dos.
- Si el puerto 5055 estuviera ocupado, el programa salta solo al siguiente
  (5056, 5057...) y muestra la direccion correcta en la consola.

## Si escuchas dos canciones a la vez (solucion)

Esto pasa solo si quedaron procesos viejos del programa corriendo (por ejemplo,
de pruebas o de haberlo cerrado mal). Para limpiar:

1. Cerra todas las ventanas del navegador del programa y todas las consolas negras.
2. Mata los procesos viejos de Node:
   - **Windows**: abri **PowerShell como administrador** y corre:

     ```powershell
     Get-Process node | Stop-Process -Force
     ```

   - **Linux**: abri una terminal y corre:

     ```bash
     pkill -f "node server.js"
     ```

   (O simplemente **reinicia la PC** una vez.)
3. Volve a abrir con `Iniciar La Chula.bat` (Windows) o `./iniciar-la-chula.sh` (Linux).

Con la version actual esto casi no deberia pasar, porque el programa ya evita
levantarse dos veces y solo deja una pantalla de TV sonando.

## Descargarlo y actualizarlo con Git (GitHub)

El proyecto vive en: **https://github.com/hyperbonos4-creator/Musica**

### Bajarlo en una PC nueva (Linux)

```bash
cd ~/Escritorio          # o donde lo quieras
git clone https://github.com/hyperbonos4-creator/Musica.git Billar
cd Billar
bash iniciar-la-chula.sh
```

(Si `git` no esta instalado: `sudo apt install -y git`)

En Windows: instala [Git para Windows](https://git-scm.com/download/win) y corre
el mismo `git clone` en una terminal; despues doble clic en `Iniciar La Chula.bat`.

### Traer las ultimas actualizaciones (en cualquier PC)

```bash
cd ~/Escritorio/Billar
git pull
```

### Subir cambios al repositorio (con token)

Para **subir** (push) hace falta un token de GitHub (para bajar/clonar no,
porque el repo es publico). El token NO se guarda en el repo: guardalo en un
archivo `token.txt` en tu PC (esta ignorado por git, nunca se sube) o tenelo
anotado aparte.

1. El token se crea/regenera en: GitHub → tu foto → **Settings** →
   **Developer settings** → **Personal access tokens** → **Fine-grained tokens**.
   Dale acceso al repo `Musica` con permiso **Contents: Read and write**.
2. Para subir tus cambios:

   ```bash
   cd ~/Escritorio/Billar
   git add <archivos que cambiaste>
   git commit -m "descripcion del cambio"
   git push https://TU_TOKEN@github.com/hyperbonos4-creator/Musica.git main
   ```

   (Reemplaza `TU_TOKEN` por el token completo, el que empieza con `github_pat_...`)

> ⚠️ **Nunca pegues el token dentro de un archivo del repo** (README, scripts,
> etc.): GitHub escanea los repos publicos y si encuentra un token lo **revoca
> automaticamente** y bloquea el push. Por eso va solo en el comando o en
> `token.txt` (que esta en `.gitignore`).
