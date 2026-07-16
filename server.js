/**
 * Billar Music - servidor
 * -----------------------------------------------------------
 * - Sirve la pantalla de control (caja) y la del reproductor (TV).
 * - Expone /api/search usando youtubei.js (InnerTube): busqueda
 *   ilimitada de YouTube SIN API key ni cuotas.
 * - Mantiene el estado (cola, que suena, volumen) y lo sincroniza
 *   por WebSocket entre todos los clientes (caja, TV, celular...).
 */

const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const { Innertube } = require('youtubei.js');

// Silenciar los warnings ruidosos del parser de youtubei.js en la consola.
try { const L = require('youtubei.js').Log; L.setLevel(L.Level.NONE); } catch (e) {}

const PORT = process.env.PORT || 5055;
const IS_WIN = process.platform === 'win32';   // true en Windows, false en Linux (Debian/Ubuntu)
const PLAYLISTS_FILE = path.join(__dirname, 'playlists.json');
const OFFLINE_DIR = path.join(__dirname, 'offline');            // canciones descargadas
// Descargador yt-dlp: .exe en Windows, binario standalone en Linux (se baja solo).
const YTDLP = path.join(__dirname, 'tools', IS_WIN ? 'yt-dlp.exe' : 'yt-dlp');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

// Servir la app SIN cache para que siempre cargue la ultima version
// (evita que el navegador se quede con JS/CSS viejos tras una actualizacion).
app.use(express.static(path.join(__dirname, 'public'), {
  etag: false,
  lastModified: false,
  setHeaders: (res) => { res.setHeader('Cache-Control', 'no-store'); }
}));

// La raiz abre la pantalla de control (caja)
app.get('/', (req, res) => res.redirect('/control.html'));

// Marca para reconocer si una instancia nuestra ya esta corriendo en un puerto.
app.get('/api/ping', (req, res) => res.json({ app: 'billar-music' }));

// Lista las pantallas (HDMI) conectadas a la PC.
// Windows: screens.ps1 (PowerShell). Linux: xrandr (viene con el escritorio).
app.get('/api/screens', (req, res) => {
  if (IS_WIN) {
    const script = path.join(__dirname, 'screens.ps1');
    require('child_process').execFile('powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script],
      { timeout: 9000 }, (err, stdout) => {
        if (err) return res.json({ screens: [] });
        let data = [];
        try { const j = JSON.parse(stdout); data = Array.isArray(j) ? j : [j]; } catch (e) {}
        res.json({ screens: data });
      });
  } else {
    linuxScreens((screens) => res.json({ screens }));
  }
});

// Linux: parsea "xrandr --query" para listar los monitores conectados.
// Ej: "HDMI-1 connected 1920x1080+1920+0 ..." -> conexion HDMI, 1920x1080 en (1920,0).
function linuxScreens(cb) {
  require('child_process').execFile('xrandr', ['--query'], { timeout: 9000 }, (err, stdout) => {
    if (err) return cb([]);
    const screens = [];
    const re = /^(\S+) connected (primary )?(\d+)x(\d+)\+(-?\d+)\+(-?\d+)/;
    for (const line of stdout.toString().split('\n')) {
      const m = re.exec(line);
      if (!m) continue;
      const name = m[1];
      let conn = '';
      if (/^HDMI/i.test(name)) conn = 'HDMI';
      else if (/^DP|DisplayPort/i.test(name)) conn = 'DisplayPort';
      else if (/^VGA/i.test(name)) conn = 'VGA';
      else if (/^DVI/i.test(name)) conn = 'DVI';
      else if (/^eDP|^LVDS/i.test(name)) conn = 'Interna';
      screens.push({
        index: screens.length, primary: !!m[2], device: name, friendly: name,
        connection: conn,
        left: parseInt(m[5], 10), top: parseInt(m[6], 10),
        width: parseInt(m[3], 10), height: parseInt(m[4], 10)
      });
    }
    cb(screens);
  });
}

// Devuelve por callback {left, top} de la pantalla pedida:
// - avoidIndex: elige una extendida (no primaria) que NO sea esa (para la musica).
// - wantIndex: elige exactamente esa (para la publicidad).
function getScreenPosition(opts, cb) {
  const done = (list) => {
    if (!list.length) return cb({ left: 0, top: 0 });
    let t = null;
    if (typeof opts.wantIndex === 'number' && opts.wantIndex >= 0 && opts.wantIndex < list.length) {
      t = list[opts.wantIndex];
    } else {
      const avoid = (typeof opts.avoidIndex === 'number') ? opts.avoidIndex : -1;
      t = list.find((s, i) => !s.primary && i !== avoid) ||
          list.find((s, i) => i !== avoid) || list[0];
    }
    cb({ left: t.left, top: t.top });
  };
  if (IS_WIN) {
    // En Windows se resuelve con PowerShell (System.Windows.Forms.Screen).
    const cp = require('child_process');
    const psCmd = 'Add-Type -AssemblyName System.Windows.Forms; ' +
      '[System.Windows.Forms.Screen]::AllScreens | ForEach-Object { $b=$_.Bounds; ' +
      'Write-Output ("{0}|{1}|{2}|{3}" -f $b.Left,$b.Top,[int]$_.Primary,$b.Width) }';
    cp.execFile('powershell', ['-NoProfile', '-Command', psCmd], { timeout: 6000 }, (err, stdout) => {
      if (err) return cb({ left: 0, top: 0 });
      const list = stdout.toString().trim().split('\n').map((l) => {
        const p = l.trim().split('|');
        return { left: parseInt(p[0], 10) || 0, top: parseInt(p[1], 10) || 0, primary: p[2] === '1' };
      });
      done(list);
    });
  } else {
    linuxScreens(done);
  }
}

// Sirve un archivo de musica local (solo los que estan en la lista local).
app.get('/local/media', (req, res) => {
  const item = state.localTracks.find((a) => a.id === req.query.id);
  if (!item) return res.status(404).end();
  streamFile(item.path, req, res);
});

// Sirve un video local de publicidad (solo los que estan en la lista de ads).
app.get('/ad/media', (req, res) => {
  const item = state.ads.find((a) => a.id === req.query.id);
  if (!item) return res.status(404).end();
  streamFile(item.path, req, res);
});

// Envia un archivo local con soporte de rango (para video/audio).
function streamFile(filePath, req, res) {
  fs.stat(filePath, (err, stat) => {
    if (err) return res.status(404).end();
    const ext = path.extname(filePath).toLowerCase();
    const type = ({
      '.mp4': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
      '.mov': 'video/quicktime', '.avi': 'video/x-msvideo', '.m4v': 'video/mp4',
      '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
      '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.flac': 'audio/flac'
    })[ext] || 'application/octet-stream';
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d+)-(\d*)/.exec(range) || [];
      const start = parseInt(m[1], 10) || 0;
      const end = m[2] ? parseInt(m[2], 10) : stat.size - 1;
      res.writeHead(206, {
        'Content-Range': 'bytes ' + start + '-' + end + '/' + stat.size,
        'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Content-Type': type
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Length': stat.size, 'Content-Type': type, 'Accept-Ranges': 'bytes' });
      fs.createReadStream(filePath).pipe(res);
    }
  });
}

// ----------------------------------------------------------------
// Cliente de YouTube (InnerTube). Se crea una sola vez y se reusa.
// ----------------------------------------------------------------
let yt = null;
let ytPromise = null;
async function getYT() {
  if (yt) return yt;
  if (!ytPromise) {
    ytPromise = Innertube.create({ retrieve_player: false })
      .then((instance) => { yt = instance; return yt; })
      .catch((err) => { ytPromise = null; throw err; });
  }
  return ytPromise;
}
// Inicializa al arrancar (sin bloquear).
getYT().then(() => console.log('YouTube listo.')).catch((e) => console.error('No se pudo iniciar YouTube:', e.message));

// ----------------------------------------------------------------
// Normaliza un resultado de youtubei.js a un objeto simple y estable.
// Tolerante a cambios de forma entre versiones de la libreria.
// ----------------------------------------------------------------
function pick(...vals) {
  for (const v of vals) if (v !== undefined && v !== null && v !== '') return v;
  return undefined;
}

function normalizeVideo(v) {
  if (!v) return null;
  const id = pick(v.id, v.video_id, v.videoId);
  if (!id) return null;

  const title = pick(
    v.title && v.title.text,
    typeof v.title === 'string' ? v.title : undefined,
    v.title && v.title.toString && v.title.toString()
  ) || 'Sin titulo';

  const author = pick(
    v.author && v.author.name,
    v.author && typeof v.author === 'string' ? v.author : undefined,
    v.short_byline && v.short_byline.text,
    ''
  ) || '';

  const duration = pick(
    v.duration && v.duration.text,
    v.length_text && v.length_text.text,
    v.duration && typeof v.duration === 'string' ? v.duration : undefined,
    ''
  ) || '';

  let thumb = '';
  const thumbs = pick(
    v.thumbnails,
    v.thumbnail && v.thumbnail.contents,
    v.thumbnail
  );
  if (Array.isArray(thumbs) && thumbs.length) {
    thumb = thumbs[0].url || '';
  }
  if (!thumb && id) {
    thumb = `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
  }

  return { id, title, author, duration, thumb };
}

function isVideoNode(v) {
  if (!v) return false;
  const t = v.type || '';
  if (t && /Video|CompactVideo|GridVideo|MovieRenderer/i.test(t) && !/Playlist|Channel|Shelf|Mix/i.test(t)) return true;
  // fallback: tiene id de 11 chars y titulo
  const id = pick(v.id, v.video_id, v.videoId);
  return !!(id && typeof id === 'string' && id.length === 11);
}

// ----------------------------------------------------------------
// API de busqueda
// ----------------------------------------------------------------
app.get('/api/search', async (req, res) => {
  const q = (req.query.q || '').toString().trim();
  if (!q) return res.json({ results: [], suggestions: [] });

  const LIMIT = 50;
  const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

  try {
    const client = await getYT();

    // Sugerencias / correccion ortografica (estilo "quisiste decir") en paralelo.
    const suggPromise = client.getSearchSuggestions(q).catch(() => []);

    let page = await client.search(q, { type: 'video' });

    const out = [];
    const seen = new Set();
    function collect(list) {
      for (const item of (list || [])) {
        if (out.length >= LIMIT) break;
        if (!isVideoNode(item)) continue;
        const n = normalizeVideo(item);
        if (n && !seen.has(n.id)) { seen.add(n.id); out.push(n); }
      }
    }

    collect(page.results || page.videos || page.contents);

    // Trae paginas siguientes hasta juntar LIMIT (o agotar resultados).
    let guard = 0;
    while (out.length < LIMIT && guard < 5) {
      guard++;
      let hasMore = false;
      try { hasMore = !!page.has_continuation; } catch (e) {}
      if (!hasMore) break;
      try { page = await page.getContinuation(); } catch (e) { break; }
      collect(page.results || page.videos || page.contents);
    }

    let suggestions = [];
    try {
      const sugg = await suggPromise;
      if (Array.isArray(sugg)) {
        const nq = norm(q);
        const seenS = new Set();
        for (const s of sugg) {
          const ns = norm(s);
          if (!s || ns === nq || seenS.has(ns)) continue;
          seenS.add(ns);
          suggestions.push(s);
          if (suggestions.length >= 4) break;
        }
      }
    } catch (e) {}

    res.json({ results: out, suggestions });
  } catch (err) {
    console.error('Error en busqueda:', err.message);
    res.status(500).json({ error: 'No se pudo buscar en YouTube. Reintenta en unos segundos.' });
  }
});

// ----------------------------------------------------------------
// Estado compartido + WebSocket
// ----------------------------------------------------------------
const DUCK_LEVEL = 15;       // volumen al que baja el "silencio rapido"
const HISTORY_MAX = 30;      // cantidad de temas guardados en el historial

const state = {
  queue: [],           // SOLO pedidos de clientes (pendientes, aun sin sonar)
  now: null,           // lo que suena AHORA { id,title,author,duration,thumb } o null
  nowFromRadio: false, // true si lo que suena es una sugerida (radio), no un pedido
  isPlaying: false,
  volume: 80,
  ducked: false,       // true cuando esta en "silencio rapido"
  repeat: 'off',       // 'off' | 'one' (repetir el tema actual)
  playToken: 0,        // se incrementa cuando hay que (re)cargar el tema desde cero
  hasPlayer: false,    // hay al menos una pantalla de TV conectada
  autoplay: true,      // radio: si no hay pedidos, sigue con relacionadas (sin listarlas)
  history: [],         // [{id,title,author,duration,thumb,at}] - lo ultimo reproducido
  playlists: [],       // [{id,name,tracks:[...]}] - listas guardadas (persisten en disco)
  ads: [],             // publicidad: videos locales [{id,name,path}]
  adScreen: null,      // indice de pantalla (HDMI) elegida para publicidad
  adPlaying: false,    // true si la publicidad esta abierta en pantalla
  localTracks: [],     // canciones DESCARGADAS (offline) [{id,name,title,author,thumb,path}]
  localMode: false,    // true cuando esta sonando la musica offline
  dlStatus: '',        // texto de estado de la descarga en curso
  dlPending: 0,        // cuantas descargas quedan en cola
  online: true         // hay conexion a internet
};

let preDuckVolume = 80;      // volumen previo para restaurar al salir del silencio
let lastHistId = null;       // ultimo tema registrado en historial (evita duplicados seguidos)
let serverPort = null;       // puerto en el que quedo escuchando
let kioskProc = null;        // proceso Chrome de la TV en pantalla completa (kiosko)
let adProc = null;           // proceso Chrome de la publicidad (otra pantalla)

const clients = new Set();

// ---------------- Persistencia del estado ----------------
// Guarda en disco lo que debe SOBREVIVIR un reinicio de la PC: las listas,
// el historial y los ajustes (volumen, repeticion, autoplay). NO se guarda la
// cola ni "lo que suena": son transitorios y no deben revivir solos al bootear.
const DATA_FILE = path.join(__dirname, 'data.json');

function buildPersist() {
  return {
    playlists: state.playlists,
    history: state.history,
    // si esta en "silencio rapido", guarda el volumen real (no el bajado)
    volume: state.ducked ? preDuckVolume : state.volume,
    repeat: state.repeat,
    autoplay: state.autoplay,
    ads: state.ads,
    adScreen: state.adScreen,
    localTracks: state.localTracks
  };
}

// Guardado diferido: agrupa varios cambios seguidos en una sola escritura.
let saveTimer = null;
function saveData() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const tmp = DATA_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(buildPersist(), null, 2), 'utf8');
      fs.renameSync(tmp, DATA_FILE); // reemplazo atomico: nunca queda a medias
    } catch (e) {
      console.error('No se pudo guardar el estado:', e.message);
    }
  }, 400);
}

// Guarda YA (sincrono): para usar justo antes de cerrar el proceso.
function saveDataNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(buildPersist(), null, 2), 'utf8');
  } catch (e) {
    console.error('No se pudo guardar el estado:', e.message);
  }
}

function loadData() {
  // 1) Formato nuevo: data.json con todo el estado durable.
  try {
    if (fs.existsSync(DATA_FILE)) {
      const d = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (d && typeof d === 'object') {
        if (Array.isArray(d.playlists)) state.playlists = d.playlists;
        if (Array.isArray(d.history)) state.history = d.history;
        if (typeof d.volume === 'number') { state.volume = clamp(d.volume, 0, 100); preDuckVolume = state.volume; }
        if (d.repeat === 'one' || d.repeat === 'off') state.repeat = d.repeat;
        if (typeof d.autoplay === 'boolean') state.autoplay = d.autoplay;
        if (Array.isArray(d.ads)) state.ads = d.ads;
        if (typeof d.adScreen === 'number') state.adScreen = d.adScreen;
        if (Array.isArray(d.localTracks)) state.localTracks = d.localTracks;
        // Si la carpeta se copio de otra PC (o de Windows a Linux), las rutas
        // guardadas pueden no existir: re-apuntarlas al archivo en offline/.
        state.localTracks = state.localTracks.filter((t) => {
          if (t && t.path && fs.existsSync(t.path)) return true;
          const f = t && t.id ? findOfflineFile(t.id) : null;
          if (f) { t.path = f; return true; }
          return false;   // no esta el archivo: sacarla de la lista
        });
        // recuerda el ultimo tema del historial para no re-registrarlo igual
        lastHistId = state.history[0] ? state.history[0].id : null;
        return;
      }
    }
  } catch (e) {
    console.error('No se pudo leer el estado:', e.message);
  }
  // 2) Compatibilidad: instalaciones viejas solo tenian playlists.json.
  try {
    if (fs.existsSync(PLAYLISTS_FILE)) {
      const data = JSON.parse(fs.readFileSync(PLAYLISTS_FILE, 'utf8'));
      if (Array.isArray(data)) { state.playlists = data; saveData(); }
    }
  } catch (e) {
    console.error('No se pudieron leer las listas:', e.message);
  }
}

loadData();

try { fs.mkdirSync(OFFLINE_DIR, { recursive: true }); } catch (e) {}

// Guarda el estado antes de cerrar (Ctrl+C o cierre de la ventana).
function gracefulExit() { saveDataNow(); process.exit(0); }
process.on('SIGINT', gracefulExit);
process.on('SIGTERM', gracefulExit);
process.on('SIGHUP', gracefulExit);

function genId() {
  return 'pl_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function findPlaylist(id) {
  return state.playlists.find((p) => p.id === id) || null;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function cleanTrack(t) {
  if (!t || !t.id) return null;
  return {
    id: t.id, title: t.title || '', author: t.author || '',
    duration: t.duration || '', thumb: t.thumb || '',
    type: t.type === 'local' ? 'local' : 'yt'
  };
}

// Registra en el historial el tema que esta sonando (sin duplicar el ultimo).
function recordHistory() {
  if (state.now && state.now.id !== lastHistId) {
    lastHistId = state.now.id;
    state.history.unshift({
      id: state.now.id, title: state.now.title, author: state.now.author,
      duration: state.now.duration, thumb: state.now.thumb, at: Date.now()
    });
    if (state.history.length > HISTORY_MAX) state.history.length = HISTORY_MAX;
    saveData();
  }
}

function broadcast() {
  const data = JSON.stringify({ type: 'state', state });
  for (const ws of clients) {
    if (ws.readyState === 1) ws.send(data);
  }
}

// Envia un mensaje solo a las cajas (control) o solo a los reproductores (TV).
function relayToControls(obj) {
  const d = JSON.stringify(obj);
  for (const c of clients) if (c.role === 'control' && c.readyState === 1) c.send(d);
}
function relayToPlayers(obj) {
  const d = JSON.stringify(obj);
  for (const c of clients) if (c.role === 'player' && c.readyState === 1) c.send(d);
}

function countRole(role) {
  let n = 0;
  for (const c of clients) if (c.role === role && c.readyState === 1) n++;
  return n;
}

// Cierra todas las pantallas de TV (player y standby).
function shutdownPlayers() {
  const d = JSON.stringify({ type: 'shutdown' });
  for (const c of clients) {
    if (c.readyState === 1 && (c.role === 'player' || c.role === 'standby' || c.role === 'ad')) c.send(d);
  }
  killKiosk();
  killAdKiosk();
  state.adPlaying = false;
}

function updatePlayers() {
  state.hasPlayer = countRole('player') > 0;
}

// Cuando se cierra la ultima caja, dar unos segundos de gracia (por si es
// solo un refresco) y si no vuelve ninguna, cerrar las pantallas de TV.
let shutdownTimer = null;
function scheduleShutdownCheck() {
  if (shutdownTimer) clearTimeout(shutdownTimer);
  shutdownTimer = setTimeout(() => {
    shutdownTimer = null;
    if (countRole('control') === 0) shutdownPlayers();
  }, 3000);
}

function clamp(n, min, max) {
  n = parseInt(n, 10);
  if (isNaN(n)) return min;
  return Math.max(min, Math.min(max, n));
}

// ---------------- Reproduccion: pedidos (cola) + radio de fondo ----------------
let kioskCooldown = 0;
let radioBuffer = [];     // sugeridas pre-cargadas (NO se listan en la cola)
let bufferingRadio = false;
let localOrder = [];      // orden de reproduccion offline (indices de localTracks)
let localPos = 0;

// Trae videos relacionados (estilo "a continuacion" de YouTube) de un video.
async function getRelated(videoId) {
  try {
    const client = await getYT();
    const info = await client.getInfo(videoId);
    const feed = info.watch_next_feed || [];
    const out = [];
    const seen = new Set();
    for (const it of feed) {
      const id = it.content_id || it.id || it.video_id;
      if (!id || typeof id !== 'string' || id.length !== 11) continue; // solo videos
      if (seen.has(id)) continue;
      seen.add(id);
      let title = '';
      if (it.metadata && it.metadata.title) title = it.metadata.title.text || '';
      else if (it.title) title = it.title.text || (typeof it.title === 'string' ? it.title : '');
      out.push({ id, title: title || 'Relacionada', author: '', duration: '', thumb: 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg' });
      if (out.length >= 20) break;
    }
    return out;
  } catch (e) {
    return [];
  }
}

function startPlaying() { state.isPlaying = true; state.playToken++; }

// Pone un tema a sonar. Si es un pedido (no radio), limpia el buffer de radio
// porque cambia el "genero base".
function setNow(track, fromRadio) {
  state.now = track;
  state.nowFromRadio = !!fromRadio;
  if (track && track.type !== 'local') state.localMode = false; // un pedido/YouTube corta el modo offline
  if (!fromRadio) radioBuffer = [];
  startPlaying();
}

// Pasa al siguiente PEDIDO de la cola. Devuelve true si habia uno.
function playFromQueue() {
  if (state.queue.length) {
    setNow(state.queue.shift(), false);
    return true;
  }
  return false;
}

// Reproduce una sugerida (radio) SIN listarla en la cola.
async function playRadio() {
  const baseId = state.now ? state.now.id : (state.history[0] ? state.history[0].id : null);
  let pick = radioBuffer.shift() || null;
  if (!pick && baseId) {
    const rel = await getRelated(baseId);
    const recent = new Set(state.history.slice(0, 30).map((h) => h.id));
    pick = rel.find((r) => !recent.has(r.id)) || rel[0] || null;
  }
  if (pick) {
    state.now = pick;
    state.nowFromRadio = true;
    startPlaying();
    recordHistory();
    broadcast();
    maybeBufferRadio();
  } else {
    state.now = null; state.nowFromRadio = false; state.isPlaying = false;
    broadcast();
  }
}

// Al terminar un tema (o "siguiente"): primero pedidos de clientes; si no hay y
// la radio esta activa, sigue con sugeridas de fondo; si no, para.
function advance() {
  if (state.localMode) { playNextLocal(); return; }  // modo offline: siguiente descargada
  if (playFromQueue()) return;
  if (state.autoplay) { playRadio(); }   // async, hace su propio broadcast
  else { state.now = null; state.nowFromRadio = false; state.isPlaying = false; }
}

// Mantiene unas pocas sugeridas pre-cargadas (solo cuando no hay pedidos en cola).
async function maybeBufferRadio() {
  if (state.localMode) return;
  if (!state.autoplay || !state.isPlaying || !state.now) return;
  if (state.queue.length > 0) return;
  if (radioBuffer.length >= 3 || bufferingRadio) return;
  bufferingRadio = true;
  try {
    const rel = await getRelated(state.now.id);
    const recent = new Set(state.history.slice(0, 30).map((h) => h.id));
    const inBuf = new Set(radioBuffer.map((t) => t.id));
    for (const r of rel) {
      if (recent.has(r.id) || inBuf.has(r.id) || (state.now && r.id === state.now.id)) continue;
      radioBuffer.push(r); inBuf.add(r.id);
      if (radioBuffer.length >= 3) break;
    }
  } catch (e) {}
  bufferingRadio = false;
}

// Si hay reproduccion y no hay ninguna TV conectada, abre sola la pantalla
// completa (kiosko) en la pantalla extendida.
function ensurePlayer() {
  if (countRole('player') > 0) return;
  if (Date.now() < kioskCooldown) return;
  kioskCooldown = Date.now() + 10000;
  launchKiosk(serverPort);
}

// ---------------- Musica offline (descargar y reproducir) ----------------
function findOfflineFile(id) {
  try {
    const files = fs.readdirSync(OFFLINE_DIR);
    const f = files.find((n) => n.startsWith(id + '.'));
    return f ? path.join(OFFLINE_DIR, f) : null;
  } catch (e) { return null; }
}

function playCurrentLocal() {
  if (!localOrder.length) { state.localMode = false; return; }
  if (localPos < 0 || localPos >= localOrder.length) localPos = 0;
  const t = state.localTracks[localOrder[localPos]];
  if (!t) { state.localMode = false; return; }
  state.localMode = true;
  setNow({ id: t.id, title: t.title || t.name, author: t.author || '', duration: '', thumb: t.thumb || '', type: 'local' }, false);
}
function playNextLocal() { localPos++; if (localPos >= localOrder.length) localPos = 0; playCurrentLocal(); }

function startLocalPlayback(doShuffle) {
  if (!state.localTracks.length) return;
  const idxs = state.localTracks.map((t, i) => i);
  localOrder = doShuffle ? shuffle(idxs) : idxs;
  localPos = 0;
  state.localMode = true;
  playCurrentLocal();
}

// --- Descargas con yt-dlp (se baja solo la primera vez) ---
let dlQueue = [];
let dlBusy = false;
let lastBc = 0;
function bcThrottled() { const n = Date.now(); if (n - lastBc > 500) { lastBc = n; broadcast(); } }

function ensureYtDlp(cb) {
  if (fs.existsSync(YTDLP)) return cb(true);
  try { fs.mkdirSync(path.dirname(YTDLP), { recursive: true }); } catch (e) {}
  state.dlStatus = 'Preparando el descargador (solo la primera vez)...'; broadcast();
  if (IS_WIN) {
    const target = YTDLP.replace(/'/g, "''");
    const psc = "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; " +
      "Invoke-WebRequest -Uri 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -OutFile '" + target + "' -UseBasicParsing";
    require('child_process').execFile('powershell', ['-NoProfile', '-Command', psc], { timeout: 180000 }, (err) => {
      cb(!err && fs.existsSync(YTDLP));
    });
  } else {
    // Linux: binario standalone de yt-dlp (no necesita Python del sistema).
    const url = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
    const cp = require('child_process');
    const finish = (err) => {
      if (!err && fs.existsSync(YTDLP)) {
        try { fs.chmodSync(YTDLP, 0o755); } catch (e) {}   // darle permiso de ejecucion
        return cb(true);
      }
      cb(false);
    };
    // curl casi siempre esta; si no, probamos wget.
    cp.execFile('curl', ['-L', '--fail', '-o', YTDLP, url], { timeout: 180000 }, (err) => {
      if (!err) return finish(null);
      cp.execFile('wget', ['-q', '-O', YTDLP, url], { timeout: 180000 }, finish);
    });
  }
}

function enqueueDownload(track) {
  const t = cleanTrack(track);
  if (!t) return;
  if (state.localTracks.some((x) => x.id === t.id)) return; // ya esta descargada
  if (dlQueue.some((x) => x.id === t.id)) return;           // ya esta en cola
  dlQueue.push({ id: t.id, title: t.title, author: t.author, thumb: t.thumb });
  state.dlPending = dlQueue.length; broadcast();
  processDlQueue();
}

function processDlQueue() {
  if (dlBusy) return;
  const job = dlQueue[0];
  if (!job) { state.dlStatus = ''; state.dlPending = 0; broadcast(); return; }
  dlBusy = true;
  ensureYtDlp((ok) => {
    if (!ok) {
      state.dlStatus = 'No pude preparar el descargador (sin internet?).';
      dlQueue = []; state.dlPending = 0; dlBusy = false; broadcast();
      return;
    }
    const existing = findOfflineFile(job.id);
    if (existing) { finishJob(job, existing); return; } // ya existe el archivo -> no repetir
    state.dlStatus = 'Descargando: ' + job.title; broadcast();
    // Solo AUDIO y en la calidad mas baja disponible: archivos chiquitos (sin video).
    const args = ['-f', 'worstaudio[ext=m4a]/worstaudio/bestaudio[ext=m4a]/bestaudio',
      '--no-playlist', '--no-warnings', '--newline',
      '-o', path.join(OFFLINE_DIR, '%(id)s.%(ext)s'), 'https://www.youtube.com/watch?v=' + job.id];
    let child;
    try { child = require('child_process').spawn(YTDLP, args, { windowsHide: true }); }
    catch (e) { failJob(job); return; }
    child.stdout.on('data', (d) => {
      const m = /\[download\]\s+([\d.]+)%/.exec(d.toString());
      if (m) { state.dlStatus = 'Descargando: ' + job.title + ' (' + Math.floor(parseFloat(m[1])) + '%)'; bcThrottled(); }
    });
    child.on('error', () => failJob(job));
    child.on('close', (code) => {
      const f = findOfflineFile(job.id);
      if (code === 0 && f) finishJob(job, f);
      else failJob(job);
    });
  });
}

function finishJob(job, filePath) {
  if (!state.localTracks.some((x) => x.id === job.id)) {
    state.localTracks.push({ id: job.id, name: job.title, title: job.title, author: job.author, thumb: job.thumb, path: filePath });
    saveData();
  }
  dlQueue.shift(); state.dlPending = dlQueue.length; dlBusy = false;
  state.dlStatus = dlQueue.length ? state.dlStatus : ('Descargada: ' + job.title);
  broadcast();
  setTimeout(() => { if (!dlQueue.length) { state.dlStatus = ''; broadcast(); } processDlQueue(); }, 400);
}

function failJob(job) {
  dlQueue.shift(); state.dlPending = dlQueue.length; dlBusy = false;
  state.dlStatus = 'Error al descargar: ' + job.title;
  broadcast();
  setTimeout(processDlQueue, 400);
}

// ---------------- Deteccion de internet ----------------
function setOnline(v) { if (state.online !== v) { state.online = v; broadcast(); } }
function checkInternet() {
  try {
    const req = require('https').get(
      { host: 'www.gstatic.com', path: '/generate_204', timeout: 5000 },
      (res) => { setOnline(true); res.resume(); }
    );
    req.on('error', () => setOnline(false));
    req.on('timeout', () => { req.destroy(); setOnline(false); });
  } catch (e) { setOnline(false); }
}
setInterval(checkInternet, 15000);
checkInternet();

// ---------------- Videos bloqueados por el sello: buscar alternativa ----------------
let errorRetry = { forId: null, candidates: [], tries: 0 };

async function getAlternatives(failedId, title) {
  const list = [];
  const seen = new Set([failedId]);
  if (title) {
    try {
      const client = await getYT();
      const search = await client.search(title, { type: 'video' });
      const raw = search.results || search.videos || search.contents || [];
      for (const it of raw) {
        if (!isVideoNode(it)) continue;
        const n = normalizeVideo(it);
        if (n && !seen.has(n.id)) { seen.add(n.id); list.push(n); }
        if (list.length >= 12) break;
      }
    } catch (e) {}
  }
  try {
    const rel = await getRelated(failedId);
    for (const r of rel) { if (!seen.has(r.id)) { seen.add(r.id); list.push(r); } }
  } catch (e) {}
  return list;
}

async function handlePlayError(failedId) {
  const wasRadio = state.nowFromRadio;
  // Nueva sesion de reintento solo si no venimos ya buscando alternativas.
  if (errorRetry.forId !== failedId && !errorRetry.candidates.length) {
    const title = state.now ? state.now.title : '';
    const prevTries = errorRetry.tries || 0;
    errorRetry = { forId: failedId, candidates: await getAlternatives(failedId, title), tries: prevTries };
  }
  errorRetry.tries++;
  const recent = new Set(state.history.slice(0, 6).map((h) => h.id));
  let pick = null;
  while (errorRetry.candidates.length) {
    const c = errorRetry.candidates.shift();
    if (!c || recent.has(c.id)) continue;
    pick = c; break;
  }
  if (pick && errorRetry.tries <= 10) {
    setNow(pick, wasRadio);   // reemplaza lo que fallo por una alternativa que si se pueda
    recordHistory();
    broadcast();
  } else {
    errorRetry = { forId: null, candidates: [], tries: 0 };
    advance();
    broadcast();
  }
}
function resetErrorRetry() { errorRetry = { forId: null, candidates: [], tries: 0 }; }

function handleAction(msg) {
  const q = state.queue;

  switch (msg.action) {
    // ---------------- Pedidos de clientes ----------------
    case 'playNow':
      // Reproducir YA (pedido). No va a la cola: pasa a "sonando".
      if (msg.track) { resetErrorRetry(); setNow(cleanTrack(msg.track), false); }
      break;

    case 'enqueue':
      // Agregar a la cola de pedidos. Si no suena nada (o suena radio), arranca el pedido.
      if (msg.track) {
        const c = cleanTrack(msg.track);
        if (!c) break;   // track invalido (sin id): no meter basura a la cola
        q.push(c);
        if (!state.now || state.nowFromRadio) playFromQueue();
      }
      break;

    case 'playIndex':
      // Reproducir YA un pedido pendiente (se saca de la cola).
      if (msg.index >= 0 && msg.index < q.length) { resetErrorRetry(); setNow(q.splice(msg.index, 1)[0], false); }
      break;

    case 'remove':
      if (msg.index >= 0 && msg.index < q.length) q.splice(msg.index, 1);
      break;

    case 'moveQueue': {
      const from = msg.from, to = msg.to;
      if (from >= 0 && from < q.length && to >= 0 && to < q.length && from !== to) {
        const [it] = q.splice(from, 1);
        q.splice(to, 0, it);
      }
      break;
    }

    case 'next':
      resetErrorRetry();   // pasar de tema: la sesion de alternativas ya no aplica
      if (state.repeat === 'one' && state.now) startPlaying();
      else advance();
      break;

    case 'prev':
      if (state.now) startPlaying(); // reinicia el tema actual desde el principio
      break;

    case 'play':
      if (!state.now) advance();         // nada sonando: arranca (cola o radio)
      else state.isPlaying = true;       // reanuda sin reiniciar
      break;

    case 'pause':
      state.isPlaying = false;
      break;

    case 'playerState':
      if (typeof msg.playing === 'boolean') state.isPlaying = msg.playing;
      break;

    case 'progress':
      relayToControls({ type: 'progress', time: msg.time, duration: msg.duration });
      return;

    case 'seek':
      relayToPlayers({ type: 'seek', value: msg.value });
      return;

    case 'playError':
      // el reproductor no pudo tocar el video (bloqueado por el sello): buscar alternativa
      if (state.now && state.now.id === msg.id) handlePlayError(msg.id);
      return;

    case 'tvKiosk':
      launchKiosk(serverPort);
      return;

    // ---------------- Publicidad ----------------
    case 'pickAdVideos':
      pickAdVideos();          // abre el dialogo; agrega y avisa al terminar
      return;

    case 'removeAd':
      state.ads = state.ads.filter((a) => a.id !== msg.id);
      break;

    case 'moveAd': {
      const from = msg.from, to = msg.to;
      if (from >= 0 && from < state.ads.length && to >= 0 && to < state.ads.length && from !== to) {
        const [it] = state.ads.splice(from, 1);
        state.ads.splice(to, 0, it);
      }
      break;
    }

    case 'clearAds':
      state.ads = [];
      break;

    case 'setAdScreen':
      state.adScreen = (typeof msg.index === 'number') ? msg.index : null;
      break;

    case 'playAds':
      state.adPlaying = true;
      launchAdKiosk(serverPort);
      break;

    case 'stopAds':
      state.adPlaying = false;
      killAdKiosk();
      break;

    // ---------------- Offline (descargas) ----------------
    case 'downloadTrack':
      if (msg.track) enqueueDownload(msg.track);
      return;

    case 'downloadCurrent':
      if (state.now && state.now.type !== 'local') enqueueDownload(state.now);
      return;

    case 'downloadPlaylist': {
      const pl = findPlaylist(msg.id);
      if (pl) pl.tracks.forEach((t) => enqueueDownload(t));
      return;
    }

    case 'removeOffline': {
      const it = state.localTracks.find((x) => x.id === msg.id);
      if (it) {
        try { if (it.path) fs.unlinkSync(it.path); } catch (e) {}
        state.localTracks = state.localTracks.filter((x) => x.id !== msg.id);
      }
      break;
    }

    case 'clearOffline':
      state.localTracks.forEach((x) => { try { if (x.path) fs.unlinkSync(x.path); } catch (e) {} });
      state.localTracks = [];
      state.localMode = false;
      break;

    case 'playOffline':
      resetErrorRetry();
      startLocalPlayback(!!msg.shuffle);
      break;

    case 'stopLocal':
      state.localMode = false;
      state.now = null;
      state.isPlaying = false;
      break;

    case 'ended':
      resetErrorRetry();   // el tema termino bien: limpiar alternativas y contador de reintentos
      if (state.repeat === 'one' && state.now) startPlaying();
      else advance();
      break;

    case 'cycleRepeat':
      state.repeat = (state.repeat === 'off') ? 'one' : 'off';
      break;

    case 'toggleAutoplay':
      state.autoplay = !state.autoplay;
      if (state.autoplay) maybeBufferRadio();
      break;

    case 'volume':
      state.volume = clamp(msg.value, 0, 100);
      state.ducked = false;       // ajustar a mano cancela el silencio rapido
      preDuckVolume = state.volume;
      break;

    case 'toggleMute':
      if (!state.ducked) {
        preDuckVolume = state.volume;
        state.volume = DUCK_LEVEL;
        state.ducked = true;
      } else {
        state.volume = preDuckVolume;
        state.ducked = false;
      }
      break;

    case 'replayHistory': {
      const h = state.history[msg.index];
      if (h) { resetErrorRetry(); setNow(cleanTrack(h), false); }
      break;
    }

    case 'enqueueHistory': {
      const h = state.history[msg.index];
      if (h) {
        const c = cleanTrack(h);
        if (!c) break;
        q.push(c);
        if (!state.now || state.nowFromRadio) playFromQueue();
      }
      break;
    }

    case 'clearHistory':
      state.history = [];
      lastHistId = state.now ? state.now.id : null;
      saveData();
      broadcast();
      return;

    case 'clear':
      // vacia SOLO la cola de pedidos (no corta lo que suena)
      state.queue = [];
      broadcast();
      return;

    // ---------------- Listas de reproduccion ----------------
    case 'createPlaylist': {
      const name = (msg.name || '').toString().trim() || 'Lista sin nombre';
      const tracks = Array.isArray(msg.tracks) ? msg.tracks.map(cleanTrack).filter(Boolean) : [];
      state.playlists.push({ id: genId(), name, tracks });
      saveData();
      break;
    }

    case 'renamePlaylist': {
      const pl = findPlaylist(msg.id);
      if (pl) { pl.name = (msg.name || '').toString().trim() || pl.name; saveData(); }
      break;
    }

    case 'deletePlaylist':
      state.playlists = state.playlists.filter((p) => p.id !== msg.id);
      saveData();
      break;

    case 'addToPlaylist': {
      const pl = findPlaylist(msg.id);
      const t = cleanTrack(msg.track);
      if (pl && t) { pl.tracks.push(t); saveData(); }
      break;
    }

    case 'removeFromPlaylist': {
      const pl = findPlaylist(msg.id);
      if (pl && msg.index >= 0 && msg.index < pl.tracks.length) {
        pl.tracks.splice(msg.index, 1);
        saveData();
      }
      break;
    }

    case 'movePlaylistTrack': {
      const pl = findPlaylist(msg.id);
      if (pl) {
        const from = msg.from, to = msg.to;
        if (from >= 0 && from < pl.tracks.length && to >= 0 && to < pl.tracks.length) {
          const [it] = pl.tracks.splice(from, 1);
          pl.tracks.splice(to, 0, it);
          saveData();
        }
      }
      break;
    }

    case 'shufflePlaylist': {
      const pl = findPlaylist(msg.id);
      if (pl) { pl.tracks = shuffle(pl.tracks); saveData(); }
      break;
    }

    case 'playPlaylist': {
      const pl = findPlaylist(msg.id);
      if (pl && pl.tracks.length) {
        resetErrorRetry();
        const tracks = (msg.shuffle ? shuffle(pl.tracks) : pl.tracks).map(cleanTrack).filter(Boolean);
        state.queue = tracks;     // la lista pasa a ser la cola de pedidos
        playFromQueue();          // arranca el primero
      }
      break;
    }

    case 'enqueuePlaylist': {
      const pl = findPlaylist(msg.id);
      if (pl && pl.tracks.length) {
        const tracks = msg.shuffle ? shuffle(pl.tracks) : pl.tracks;
        tracks.forEach((t) => { const c = cleanTrack(t); if (c) q.push(c); });
        if (!state.now || state.nowFromRadio) playFromQueue();
      }
      break;
    }

    case 'saveQueueAsPlaylist': {
      const name = (msg.name || '').toString().trim() || 'Lista sin nombre';
      const tracks = state.queue.map(cleanTrack).filter(Boolean);
      if (state.now && !state.nowFromRadio) tracks.unshift(cleanTrack(state.now));
      if (tracks.length) {
        state.playlists.push({ id: genId(), name, tracks });
        saveData();
      }
      break;
    }

    default:
      return; // accion desconocida -> no romper ni avisar
  }
  recordHistory();
  broadcast();
  saveData();   // persiste ajustes (volumen/repeticion/autoplay) y demas cambios

  // Radio de fondo (sin listar) + abrir TV sola si no hay ninguna.
  if (state.isPlaying && state.now) {
    if (state.autoplay) maybeBufferRadio();
    if (countRole('player') === 0) ensurePlayer();
  }
}

// Asigna el rol de un cliente. Solo puede haber UN reproductor activo:
// si llega uno nuevo, los anteriores pasan a "standby" y se callan.
function setRole(ws, role) {
  ws.role = role;
  if (role === 'control') {
    // volvio (o llego) una caja: cancelar cierre programado de las TVs
    if (shutdownTimer) { clearTimeout(shutdownTimer); shutdownTimer = null; }
  }
  if (role === 'player') {
    for (const c of clients) {
      if (c !== ws && c.role === 'player' && c.readyState === 1) {
        c.role = 'standby';
        c.send(JSON.stringify({ type: 'standby' }));
      }
    }
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'state', state }));
  }
  updatePlayers();
  broadcast();
}

wss.on('connection', (ws) => {
  clients.add(ws);
  // estado inicial para el cliente que se conecta
  ws.send(JSON.stringify({ type: 'state', state }));

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg) return;
    if (msg.action === 'role') { setRole(ws, msg.role); return; }
    if (msg.action) handleAction(msg);
  });

  ws.on('close', () => {
    const wasControl = ws.role === 'control';
    clients.delete(ws);
    updatePlayers();
    broadcast();
    if (wasControl && countRole('control') === 0) scheduleShutdownCheck();
  });
  ws.on('error', () => clients.delete(ws));
});

// Evita que un error del servidor http tumbe el WebSocketServer sin manejar.
wss.on('error', () => {});

let browserOpened = false;
server.on('listening', () => {
  const port = server.address().port;
  serverPort = port;
  const url = 'http://localhost:' + port + '/';
  console.log('====================================================');
  console.log(' Licorera La Chula encendida');
  console.log(' Control (caja):   ' + url);
  console.log(' Pantalla TV:      http://localhost:' + port + '/player.html');
  console.log('====================================================');
  if (!browserOpened && process.env.NO_OPEN !== '1') {
    browserOpened = true;
    openBrowser(port);
  }
});

// Arranca el servidor; si el puerto esta ocupado, prueba el siguiente.
function startServer(port, attemptsLeft) {
  server.once('error', function onError(err) {
    if (err.code === 'EADDRINUSE' && attemptsLeft > 0) {
      console.log('Puerto ' + port + ' ocupado, probando ' + (port + 1) + '...');
      setTimeout(() => startOrAttach(port + 1, attemptsLeft - 1), 200);
    } else {
      console.error('No se pudo iniciar el servidor:', err.message);
      process.exit(1);
    }
  });
  server.listen(port);
}

// Averigua si en ese puerto ya hay OTRA instancia nuestra corriendo.
// Devuelve 'ours' (Billar Music), 'free' (libre) u 'other' (otra app).
function probePort(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: 'localhost', port, path: '/api/ping', timeout: 700 }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try {
          const j = JSON.parse(data);
          resolve(j && j.app === 'billar-music' ? 'ours' : 'other');
        } catch { resolve('other'); }
      });
    });
    req.on('error', () => resolve('free'));       // conexion rechazada = puerto libre
    req.on('timeout', () => { req.destroy(); resolve('other'); });
  });
}

// Busca el navegador para las pantallas. Prioridad: Chrome, luego Brave,
// luego Chromium/Edge (todos son Chromium por dentro: mismos flags de kiosko).
function findChrome() {
  const fs = require('fs');
  if (IS_WIN) {
    const PF = process.env['ProgramFiles'] || 'C:\\Program Files';
    const PFx = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const LAD = process.env['LOCALAPPDATA'] || '';
    const list = [
      PF + '\\Google\\Chrome\\Application\\chrome.exe',
      PFx + '\\Google\\Chrome\\Application\\chrome.exe',
      (LAD ? LAD + '\\Google\\Chrome\\Application\\chrome.exe' : null),
      PF + '\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
      PFx + '\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
      (LAD ? LAD + '\\BraveSoftware\\Brave-Browser\\Application\\brave.exe' : null),
      PF + '\\Microsoft\\Edge\\Application\\msedge.exe',
      PFx + '\\Microsoft\\Edge\\Application\\msedge.exe'
    ].filter(Boolean);
    for (const exe of list) { try { if (fs.existsSync(exe)) return exe; } catch (e) {} }
    return null;
  }
  // Linux (Debian/Ubuntu): Chrome -> Brave -> Chromium -> Edge, segun lo instalado.
  const list = [
    '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome',
    '/usr/bin/brave-browser', '/usr/bin/brave', '/snap/bin/brave', '/opt/brave.com/brave/brave-browser',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
    '/usr/bin/microsoft-edge'
  ];
  for (const exe of list) { try { if (fs.existsSync(exe)) return exe; } catch (e) {} }
  return null;
}

// Abre el navegador en la app (control). Prioriza Chrome; si no, Edge/Chromium;
// si no, el navegador por defecto del sistema.
function openBrowser(port) {
  if (process.env.NO_OPEN === '1') return;
  const cp = require('child_process');
  const url = 'http://localhost:' + port + '/';
  const browser = findChrome();
  if (browser) {
    try { cp.spawn(browser, [url], { detached: true, stdio: 'ignore' }).unref(); return; } catch (e) {}
  }
  if (IS_WIN) {
    try { cp.spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref(); } catch (e) {}
  } else {
    try { cp.spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref(); } catch (e) {}
  }
}

// Mata un proceso hijo (arbol completo) sin importar el sistema.
function killProcTree(proc) {
  if (!proc || !proc.pid) return;
  if (IS_WIN) {
    try { require('child_process').exec('taskkill /PID ' + proc.pid + ' /T /F'); } catch (e) {}
  } else {
    try { process.kill(-proc.pid, 'SIGTERM'); } catch (e) {   // grupo de procesos (detached)
      try { proc.kill('SIGTERM'); } catch (e2) {}
    }
  }
}

// Mata la ventana kiosko de la TV si esta abierta.
function killKiosk() {
  killProcTree(kioskProc);
  kioskProc = null;
}

// Lanza la TV en PANTALLA COMPLETA (modo kiosko de Chrome) en la pantalla
// extendida: sin barra de tareas, sin URL, solo el video, y con autoplay.
function launchKiosk(port) {
  if (process.env.NO_OPEN === '1') return;
  const cp = require('child_process');
  const os = require('os');
  const path = require('path');
  const url = 'http://localhost:' + port + '/player.html?kiosk=1';
  const browser = findChrome();

  if (!browser) {
    openBrowser(port);   // sin Chrome/Chromium: al menos abrir en el navegador que haya
    return;
  }

  // Pantalla extendida (no primaria) para la musica, EVITANDO la de publicidad.
  const ad = (typeof state.adScreen === 'number') ? state.adScreen : -1;
  getScreenPosition({ avoidIndex: ad }, (pos) => {
    const profile = path.join(os.tmpdir(), 'billar-tv-profile');
    const args = [
      '--user-data-dir=' + profile,           // perfil propio: hace que los flags apliquen
      '--app=' + url,                          // ventana limpia: sin pestanas ni barra de URL
      '--autoplay-policy=no-user-gesture-required', // suena sin tener que tocar nada
      '--window-position=' + pos.left + ',' + pos.top, // sobre la pantalla extendida (TV)
      '--start-fullscreen',                    // pantalla completa
      '--no-first-run', '--no-default-browser-check', '--disable-translate'
    ];
    killKiosk(); // cerrar una kiosko anterior si la hubiera
    try {
      kioskProc = cp.spawn(browser, args, { detached: true, stdio: 'ignore' });
      kioskProc.unref();
    } catch (e) {}
  });
}

// ---------------- Publicidad (otra pantalla) ----------------
function killAdKiosk() {
  killProcTree(adProc);
  adProc = null;
}

// Abre la publicidad en PANTALLA COMPLETA en la pantalla elegida (state.adScreen).
function launchAdKiosk(port) {
  if (process.env.NO_OPEN === '1') return;
  const cp = require('child_process');
  const os = require('os');
  const url = 'http://localhost:' + port + '/ad.html';
  const browser = findChrome();
  if (!browser) {
    openBrowser(port);
    return;
  }
  const idx = (typeof state.adScreen === 'number') ? state.adScreen : -1;
  getScreenPosition({ wantIndex: idx }, (pos) => {
    const profile = path.join(os.tmpdir(), 'billar-ad-profile');
    const args = [
      '--user-data-dir=' + profile,
      '--app=' + url,
      '--autoplay-policy=no-user-gesture-required',
      '--window-position=' + pos.left + ',' + pos.top,
      '--start-fullscreen',
      '--no-first-run', '--no-default-browser-check', '--disable-translate'
    ];
    killAdKiosk();
    try {
      adProc = cp.spawn(browser, args, { detached: true, stdio: 'ignore' });
      adProc.unref();
    } catch (e) {}
  });
}

// Abre el dialogo del sistema para elegir videos de publicidad.
// Windows: OpenFileDialog. Linux: zenity (viene con GNOME) o kdialog (KDE).
function pickAdVideos() {
  const cp = require('child_process');
  const addFiles = (stdout, sep) => {
    if (!stdout) return;
    const files = stdout.toString().split(sep).map((s) => s.trim()).filter(Boolean);
    let added = 0;
    for (const p of files) { state.ads.push({ id: genId(), name: path.basename(p), path: p }); added++; }
    if (added) { saveData(); broadcast(); }
  };
  if (IS_WIN) {
    const ps = 'Add-Type -AssemblyName System.Windows.Forms | Out-Null; ' +
      '$f=New-Object System.Windows.Forms.OpenFileDialog; $f.Multiselect=$true; ' +
      "$f.Title='Elegi los videos de publicidad'; " +
      "$f.Filter='Videos|*.mp4;*.webm;*.mkv;*.mov;*.avi;*.m4v'; " +
      "if($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK){ [Console]::Out.Write(($f.FileNames -join \"`n\")) }";
    cp.execFile('powershell', ['-STA', '-NoProfile', '-Command', ps], { timeout: 180000 }, (err, stdout) => {
      if (err) return;
      addFiles(stdout, /\r?\n/);
    });
  } else {
    const zargs = ['--file-selection', '--multiple', '--separator=\n',
      '--title=Elegi los videos de publicidad',
      '--file-filter=Videos | *.mp4 *.webm *.mkv *.mov *.avi *.m4v'];
    cp.execFile('zenity', zargs, { timeout: 180000 }, (err, stdout) => {
      if (!err) return addFiles(stdout, /\r?\n/);
      // Alternativa KDE
      cp.execFile('kdialog', ['--getopenfilename', '.', 'Videos (*.mp4 *.webm *.mkv *.mov *.avi *.m4v)', '--multiple', '--separate-output'],
        { timeout: 180000 }, (err2, stdout2) => { if (!err2) addFiles(stdout2, /\r?\n/); });
    });
  }
}

// Si ya hay una instancia nuestra, abre el navegador en esa y NO levanta otra.
async function startOrAttach(port, attemptsLeft) {
  const status = await probePort(port);
  if (status === 'ours') {
    console.log('Licorera La Chula ya estaba abierta en el puerto ' + port + '. Abriendo esa ventana...');
    openBrowser(port);
    process.exit(0);
  }
  // 'free' u 'other': intentamos escuchar; si choca, startServer salta al siguiente.
  startServer(port, attemptsLeft);
}

startOrAttach(PORT, 20);
