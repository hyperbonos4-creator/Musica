// ============================================================
// Reproductor (TV): refleja el estado del servidor en el
// reproductor embebido de YouTube. No tiene controles propios;
// solo obedece lo que llega por WebSocket desde la caja.
// ============================================================

var player = null;
var ytReady = false;
var unlocked = false;
var standby = false;   // true cuando otra ventana de TV tomo el control

// Estado deseado (ultimo recibido del servidor)
var desired = { queue: [], now: null, isPlaying: false, volume: 80, playToken: 0 };
// Estado aplicado (lo que el reproductor ya esta haciendo)
var appliedToken = -1;
var appliedPlaying = false;
var appliedVolume = -1;
var curEngine = 'none';   // 'yt' | 'local' | 'none'

function $(id) { return document.getElementById(id); }
var localvid = document.getElementById('localvid');

// ---------------- API de YouTube ----------------
function onYouTubeIframeAPIReady() {
  player = new YT.Player('player', {
    width: '100%',
    height: '100%',
    playerVars: {
      autoplay: 1,
      controls: 0,
      rel: 0,
      modestbranding: 1,
      iv_load_policy: 3,
      fs: 0,
      disablekb: 1,
      playsinline: 1
    },
    events: {
      onReady: function () { ytReady = true; reconcile(); },
      onStateChange: onState,
      onError: onYtError
    }
  });
}

// El video de YouTube no se pudo reproducir (bloqueado por el sello, no
// disponible, etc.) -> avisar al servidor para que ponga una alternativa.
function onYtError(e) {
  if (curEngine !== 'yt') return;
  if (desired.now && desired.now.type !== 'local') {
    send({ action: 'playError', id: desired.now.id, code: e.data });
  }
}

function onState(e) {
  if (curEngine !== 'yt') return;   // ignora eventos de YouTube si suena lo offline
  var st = e.data;

  if (st === YT.PlayerState.ENDED) {
    send({ action: 'ended' });
    return;
  }

  // Sincroniza los botones de la caja cuando se pausa/reanuda DESDE la TV.
  if (st === YT.PlayerState.PLAYING) {
    appliedPlaying = true;
    if (!desired.isPlaying) send({ action: 'playerState', playing: true });
  } else if (st === YT.PlayerState.PAUSED) {
    appliedPlaying = false;
    if (desired.isPlaying) send({ action: 'playerState', playing: false });
  }

  var active = (st === YT.PlayerState.PLAYING ||
                st === YT.PlayerState.BUFFERING ||
                st === YT.PlayerState.PAUSED);
  $('idle').classList.toggle('hidden', active || !!desired.now);
}

// Aplica el volumen a ambos motores (mute real en 0).
function applyVolumeBoth(v) {
  try { if (v <= 0) player.mute(); else { player.unMute(); player.setVolume(v); } } catch (e) {}
  if (localvid) { try { localvid.muted = (v <= 0); localvid.volume = Math.max(0, Math.min(1, v / 100)); } catch (e) {} }
}

function stopBoth() {
  try { player.stopVideo(); } catch (e) {}
  if (localvid) { try { localvid.pause(); localvid.removeAttribute('src'); localvid.load(); localvid.style.display = 'none'; } catch (e) {} }
  var ln = document.getElementById('localnow'); if (ln) ln.classList.remove('show');
}

// ---------------- Reconciliacion estado deseado -> reproductor ----------------
// Soporta dos motores: YouTube (online) y <video> local (offline). El motor
// local NO necesita el API de YouTube, asi que funciona sin internet.
function reconcile() {
  if (!unlocked || standby) return;

  var target = desired.now || null;

  if (desired.volume !== appliedVolume) { applyVolumeBoth(desired.volume); appliedVolume = desired.volume; }

  if (!target) {
    stopBoth();
    appliedToken = desired.playToken;
    appliedPlaying = false;
    curEngine = 'none';
    $('idle').classList.remove('hidden');
    return;
  }

  $('idle').classList.add('hidden');
  var eng = (target.type === 'local') ? 'local' : 'yt';

  if (eng === 'local') {
    if (curEngine !== 'local') {
      try { player.pauseVideo(); } catch (e) {}
      localvid.style.display = 'block';
      curEngine = 'local';
    }
    // Offline es solo audio: mostramos el logo + titulo en vez de video negro.
    $('localtitle').textContent = target.title || '';
    $('localnow').classList.add('show');
    if (desired.playToken !== appliedToken) {
      localvid.src = '/local/media?id=' + encodeURIComponent(target.id);
      try { localvid.load(); } catch (e) {}
      var p = localvid.play(); if (p && p.catch) p.catch(function () {});
      appliedToken = desired.playToken;
      appliedPlaying = true;
    }
    if (desired.isPlaying && localvid.paused) { var pp = localvid.play(); if (pp && pp.catch) pp.catch(function () {}); appliedPlaying = true; }
    else if (!desired.isPlaying && !localvid.paused) { localvid.pause(); appliedPlaying = false; }
    return;
  }

  // Motor YouTube (necesita el API cargado)
  if (!ytReady) return;
  if (curEngine !== 'yt') {
    try { localvid.pause(); } catch (e) {}
    localvid.style.display = 'none';
    $('localnow').classList.remove('show');
    curEngine = 'yt';
  }
  if (desired.playToken !== appliedToken) {
    try { player.loadVideoById(target.id); } catch (e) {}
    appliedToken = desired.playToken;
    appliedPlaying = true;
  }
  if (desired.isPlaying && !appliedPlaying) {
    try { player.playVideo(); } catch (e) {}
    appliedPlaying = true;
  } else if (!desired.isPlaying && appliedPlaying) {
    try { player.pauseVideo(); } catch (e) {}
    appliedPlaying = false;
  }
}

// El video local termino -> avisar al servidor para pasar al siguiente.
if (localvid) {
  localvid.addEventListener('ended', function () { send({ action: 'ended' }); });
  localvid.addEventListener('error', function () { if (curEngine === 'local') setTimeout(function () { send({ action: 'ended' }); }, 800); });
}

// ---------------- WebSocket ----------------
var ws = null;
var lostSince = 0;   // momento en que se perdio la conexion con el servidor
function connect() {
  var proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(proto + '://' + location.host + '/ws');
  ws.onopen = function () { lostSince = 0; send({ action: 'role', role: 'player' }); };
  ws.onclose = function () {
    if (!lostSince) lostSince = Date.now();
    // Si el servidor (la caja) lleva caido >12s, esta pantalla se cierra sola.
    if (Date.now() - lostSince > 12000) {
      stopBoth();
      window.close();
      return;
    }
    setTimeout(connect, 1500);
  };
  ws.onerror = function () { try { ws.close(); } catch (e) {} };
  ws.onmessage = function (ev) {
    var msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.type === 'standby') { goStandby(); return; }
    if (msg.type === 'shutdown') {
      stopBoth();
      window.close();
      // si el navegador no permite cerrar (pestana abierta a mano), al menos callar y avisar
      setTimeout(function () { stopBoth(); goStandby(); }, 300);
      return;
    }
    if (msg.type === 'seek') {
      if (!standby) {
        if (curEngine === 'local' && localvid) { try { localvid.currentTime = msg.value; } catch (e) {} }
        else { try { player.seekTo(msg.value, true); } catch (e) {} }
      }
      return;
    }
    if (msg.type === 'state') { desired = msg.state; reconcile(); }
  };
}
function send(msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }

// Informa tiempo/duracion a la caja una vez por segundo (del motor activo).
setInterval(function () {
  if (standby) return;
  try {
    if (curEngine === 'local' && localvid) {
      var ld = localvid.duration || 0, lt = localvid.currentTime || 0;
      if (ld > 0 && isFinite(ld)) send({ action: 'progress', time: lt, duration: ld });
    } else if (ytReady && player) {
      var d = player.getDuration ? player.getDuration() : 0;
      var t = player.getCurrentTime ? player.getCurrentTime() : 0;
      if (d && d > 0) send({ action: 'progress', time: t, duration: d });
    }
  } catch (e) {}
}, 1000);

// Esta pantalla fue reemplazada por otra ventana de TV: callarse.
function goStandby() {
  standby = true;
  stopBoth();
  appliedPlaying = false;
  document.getElementById('standby').classList.add('show');
}

// ---------------- Desbloqueo de audio + pantallas ----------------
function unlockAudio() {
  unlocked = true;
  $('unlock').classList.add('hidden');
  reconcile();
}

function showToast(text, ms) {
  var t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(function () { t.classList.remove('show'); }, ms || 6000);
}

// Elige la pantalla extendida (la TV): no primaria y, si se puede, externa.
function pickExtendedScreen(details) {
  var screens = details.screens || [];
  var cur = details.currentScreen;
  var cands = screens.filter(function (s) { return !s.isPrimary; });
  if (!cands.length) cands = screens.filter(function (s) { return s !== cur; });
  var ext = cands.filter(function (s) { return s.isInternal === false; });
  return ext[0] || cands[0] || null;
}

// Detecta la pantalla extendida, mueve esta ventana ahi y la pone en grande.
async function sendToExtendedScreen() {
  if (!window.getScreenDetails) {
    showToast('Tu navegador no permite mover la ventana solo. Arrastrala a la TV y apreta "Pantalla completa".');
    return;
  }
  try {
    var details = await window.getScreenDetails();
    var target = pickExtendedScreen(details);
    if (!target) {
      showToast('No detecte una pantalla extendida. Arrastra la ventana a la TV manualmente.');
      return;
    }
    try { window.moveTo(target.left, target.top); } catch (e) {}
    try { window.resizeTo(target.availWidth, target.availHeight); } catch (e) {}
    try {
      await document.documentElement.requestFullscreen({ screen: target });
    } catch (e) {
      try { await document.documentElement.requestFullscreen(); } catch (e2) {
        showToast('Ya la movi a la TV. Si no quedo en grande, apreta "Pantalla completa".', 8000);
      }
    }
  } catch (e) {
    showToast('No pude mover la ventana (permiso denegado?). Arrastrala a la TV y apreta "Pantalla completa".', 8000);
  }
}

// Activar (sin pantalla completa): solo habilita el sonido; la ventana queda chica.
$('activar').addEventListener('click', function () { unlockAudio(); });

// Activar y enviar a la TV: habilita sonido + mueve a la pantalla extendida en grande.
$('activar-tv').addEventListener('click', function () { unlockAudio(); sendToExtendedScreen(); });

$('sendtv').addEventListener('click', function () { sendToExtendedScreen(); });

$('fsbtn').addEventListener('click', function () {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(function () {});
  else document.exitFullscreen();
});

// Reactivar: recargar para volver a tomar el control como reproductor activo.
$('reactivar').addEventListener('click', function () { location.reload(); });

// Modo kiosko (lanzado desde la caja en pantalla completa): Chrome ya permite
// autoplay, asi que activamos solo, sin pedir el toque de "Activar pantalla".
if (/[?&]kiosk=1/.test(location.search)) {
  unlocked = true;
  var _u = document.getElementById('unlock');
  if (_u) _u.classList.add('hidden');
}

connect();
