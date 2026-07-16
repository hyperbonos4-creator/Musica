// ============================================================
// Control (caja): busqueda, cola, historial, listas, repetir
// y silencio rapido. Habla con el servidor por WebSocket.
// ============================================================

function $(id) { return document.getElementById(id); }
function escapeHtml(s) {
  return (s || '').replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// ---------------- Estado local (espejo del servidor) ----------------
var state = { queue: [], now: null, nowFromRadio: false, isPlaying: false, volume: 80, ducked: false, repeat: 'off', autoplay: true, history: [], playlists: [] };
var volTouching = false;
var seekTouching = false;
var lastDuration = 0;
var dragFrom = null;        // indice del tema que se esta arrastrando en la cola
var tvWin = null;           // referencia a la ventana de TV abierta desde aqui
var adScreens = [];         // pantallas detectadas para publicidad
// Acciones que generan reproduccion: si no hay TV abierta, la abrimos sola.
var PLAY_ACTIONS = {
  playNow: 1, enqueue: 1, playIndex: 1, replayHistory: 1, enqueueHistory: 1,
  playPlaylist: 1, enqueuePlaylist: 1, play: 1, next: 1, prev: 1
};
var currentTab = 'results';
var expanded = {};          // ids de listas desplegadas
var pendingTrack = null;    // track a agregar desde el modal
var pendingPlaylistId = null; // lista a reproducir desde el modal

// ---------------- WebSocket ----------------
var ws = null;
function connect() {
  var proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(proto + '://' + location.host + '/ws');
  ws.onopen = function () { setServerStatus(true); send('role', { role: 'control' }); };
  ws.onclose = function () { setServerStatus(false); setTimeout(connect, 1500); };
  ws.onerror = function () { try { ws.close(); } catch (e) {} };
  ws.onmessage = function (ev) {
    var msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.type === 'state') { state = msg.state; render(); }
    else if (msg.type === 'progress') { onProgress(msg.time, msg.duration); }
  };
}
function send(action, extra) {
  if (!ws || ws.readyState !== 1) return;
  var msg = { action: action };
  if (extra) for (var k in extra) msg[k] = extra[k];
  ws.send(JSON.stringify(msg));
}
function setServerStatus(on) {
  $('srvdot').classList.toggle('on', on);
  $('srvtxt').textContent = on ? 'Conectado' : 'Reconectando...';
}

// ---------------- Barra de progreso ----------------
function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  var h = Math.floor(sec / 3600);
  var m = Math.floor((sec % 3600) / 60);
  var s = sec % 60;
  var ss = (s < 10 ? '0' : '') + s;
  if (h > 0) { var mm = (m < 10 ? '0' : '') + m; return h + ':' + mm + ':' + ss; }
  return m + ':' + ss;
}

function onProgress(time, duration) {
  lastDuration = duration || 0;
  var seek = $('seek');
  $('durtime').textContent = fmtTime(duration);
  if (!seekTouching) {
    seek.max = Math.max(1, Math.floor(duration));
    seek.value = Math.floor(time);
    $('curtime').textContent = fmtTime(time);
  }
}

function resetProgress() {
  $('seek').value = 0;
  $('curtime').textContent = '0:00';
  $('durtime').textContent = '0:00';
  lastDuration = 0;
}

// ---------------- Render principal ----------------
function render() {
  renderQueue();

  // Ahora suena (puede ser un pedido o una sugerida de la radio)
  var now = $('now');
  if (state.now) {
    var tag = state.nowFromRadio ? ' <span style="color:var(--muted);font-size:12px">· sugerida</span>' : '';
    now.innerHTML = (state.isPlaying ? 'Sonando: <b>' : 'En pausa: <b>') + escapeHtml(state.now.title) + '</b>' + tag;
  } else { now.textContent = 'Nada sonando'; resetProgress(); }

  $('playpause').innerHTML = state.isPlaying ? '⏸ Pausa' : '▶︎ Play';

  // Silencio rapido
  var duck = $('duck');
  duck.classList.toggle('active', !!state.ducked);
  duck.innerHTML = state.ducked ? '🔊 Restaurar volumen' : '🔇 Silencio rapido';

  // Repetir
  var rep = $('repeat');
  var label = { off: '🔁 Repetir: Off', one: '🔂 Repetir: Una' }[state.repeat] || '🔁 Repetir';
  rep.innerHTML = label;
  rep.classList.toggle('active', state.repeat !== 'off');

  // Radio (autoplay de relacionadas)
  var rad = $('radio');
  rad.innerHTML = state.autoplay ? '📻 Radio: On' : '📻 Radio: Off';
  rad.classList.toggle('active', !!state.autoplay);

  // Volumen
  if (!volTouching) { $('vol').value = state.volume; $('volval').textContent = state.volume; }

  renderHistory();
  renderPlaylists();
  renderAds();
  renderOffline();
  renderNetBanner();

  if (ws && ws.readyState === 1) {
    $('srvtxt').textContent = state.hasPlayer ? 'Conectado · TV lista' : 'Conectado · sin TV';
  }
}

function renderQueue() {
  var box = $('queue');
  if (!state.queue.length) { box.innerHTML = '<div class="empty">No hay pedidos en cola.<br><span style="font-size:12px">Aca van solo las canciones que pidan los clientes.</span></div>'; return; }
  box.innerHTML = '';
  state.queue.forEach(function (t, i) {
    var el = document.createElement('div');
    el.className = 'qitem';
    el.draggable = true;
    el.innerHTML =
      '<span class="grip" title="Arrastra para mover">⠿</span>' +
      '<img src="' + t.thumb + '" alt="">' +
      '<div class="qtitle">' + escapeHtml(t.title) + '</div>' +
      '<button class="x" title="Quitar">✕</button>';
    el.querySelector('.qtitle').onclick = function () { send('playIndex', { index: i }); };
    el.querySelector('.x').onclick = function () { send('remove', { index: i }); };

    el.addEventListener('dragstart', function (e) {
      dragFrom = i;
      el.classList.add('dragging');
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); } catch (err) {}
    });
    el.addEventListener('dragend', function () {
      dragFrom = null;
      clearDropMarks();
      el.classList.remove('dragging');
    });
    el.addEventListener('dragover', function (e) {
      if (dragFrom === null) return;
      e.preventDefault();
      var rect = el.getBoundingClientRect();
      var after = (e.clientY - rect.top) > rect.height / 2;
      clearDropMarks();
      el.classList.add(after ? 'drop-after' : 'drop-before');
    });
    el.addEventListener('drop', function (e) {
      if (dragFrom === null) return;
      e.preventDefault();
      var rect = el.getBoundingClientRect();
      var after = (e.clientY - rect.top) > rect.height / 2;
      var beforeOriginal = after ? i + 1 : i;
      var to = dragFrom < beforeOriginal ? beforeOriginal - 1 : beforeOriginal;
      var n = state.queue.length;
      to = Math.max(0, Math.min(n - 1, to));
      if (to !== dragFrom) send('moveQueue', { from: dragFrom, to: to });
      clearDropMarks();
      dragFrom = null;
    });

    box.appendChild(el);
  });
}

function clearDropMarks() {
  var els = document.querySelectorAll('.qitem.drop-before, .qitem.drop-after');
  for (var k = 0; k < els.length; k++) els[k].classList.remove('drop-before', 'drop-after');
}

// ---------------- Barra de busqueda ----------------
function updateQClear() {
  $('qclear').style.display = $('q').value ? '' : 'none';
}
function clearSearch() {
  $('q').value = '';
  updateQClear();
  $('q').focus();
}

// ---------------- Resultados de busqueda ----------------
function doSearch() {
  var q = $('q').value.trim();
  if (!q) return;
  showTab('results');
  runSearch(q, {});
}

// runSearch hace el pedido; si hay pocos resultados y existe una sugerencia,
// autocorrige (busca la sugerencia) y muestra un aviso para volver a lo tipeado.
function runSearch(q, opts) {
  opts = opts || {};
  updateQClear();
  $('results').innerHTML = '<div class="spin">Buscando...</div>';
  fetch('/api/search?q=' + encodeURIComponent(q))
    .then(function (r) { return r.json(); })
    .then(function (data) {
      if (data.error) { $('results').innerHTML = '<div class="empty">' + escapeHtml(data.error) + '</div>'; return; }
      var results = data.results || [];
      var suggestions = data.suggestions || [];

      // Autocorreccion: pocos resultados + hay sugerencia -> buscar la sugerencia
      if (!opts.noAuto && results.length < 4 && suggestions.length) {
        runSearch(suggestions[0], { noAuto: true, banner: { searched: suggestions[0], original: q } });
        return;
      }
      renderResults(results, suggestions, opts.banner || null);
    })
    .catch(function () { $('results').innerHTML = '<div class="empty">No se pudo buscar. Revisa la conexion a internet.</div>'; });
}

function trackRow(it) {
  return {
    el: (function () {
      var el = document.createElement('div');
      el.className = 'item';
      el.innerHTML =
        '<img src="' + it.thumb + '" alt="">' +
        '<div class="meta">' +
          '<div class="title">' + escapeHtml(it.title) + '</div>' +
          '<div class="sub">' + escapeHtml(it.author) + (it.duration ? ' · ' + escapeHtml(it.duration) : '') + '</div>' +
        '</div>' +
        '<div class="actions">' +
          '<button class="btn mini primary play">Reproducir</button>' +
          '<button class="btn mini add">+ Cola</button>' +
          '<button class="btn mini pl" title="Agregar a una lista">+ Lista</button>' +
          '<button class="btn mini dl" title="Descargar para usar sin internet">⬇</button>' +
        '</div>';
      return el;
    })()
  };
}

function renderResults(items, suggestions, banner) {
  var box = $('results');
  box.innerHTML = '';

  if (banner) {
    // Autocorreccion: mostrando resultados de la sugerencia
    var bn = document.createElement('div');
    bn.className = 'suggest';
    bn.innerHTML = 'Mostrando resultados para <b style="color:var(--gold2)">' + escapeHtml(banner.searched) + '</b>. ';
    var orig = document.createElement('button');
    orig.className = 'chip';
    orig.textContent = 'Buscar «' + banner.original + '» igual';
    orig.onclick = function () { $('q').value = banner.original; runSearch(banner.original, { noAuto: true }); };
    bn.appendChild(orig);
    box.appendChild(bn);
  } else if (suggestions && suggestions.length) {
    // "Quisiste decir?": sugerencias / correccion ortografica
    var sb = document.createElement('div');
    sb.className = 'suggest';
    sb.appendChild(document.createTextNode('¿Quisiste decir?'));
    suggestions.forEach(function (sg) {
      var chip = document.createElement('button');
      chip.className = 'chip';
      chip.textContent = sg;
      chip.onclick = function () { $('q').value = sg; runSearch(sg, { noAuto: true }); };
      sb.appendChild(chip);
    });
    box.appendChild(sb);
  }

  if (!items.length) {
    box.appendChild(Object.assign(document.createElement('div'), { className: 'empty', textContent: 'Sin resultados.' }));
    return;
  }
  items.forEach(function (it) {
    var track = { id: it.id, title: it.title, author: it.author, duration: it.duration, thumb: it.thumb };
    var row = trackRow(it).el;
    row.querySelector('.play').onclick = function () { send('playNow', { track: track }); clearSearch(); };
    row.querySelector('.add').onclick = function () { send('enqueue', { track: track }); clearSearch(); };
    row.querySelector('.pl').onclick = function () { openAddModal(track); clearSearch(); };
    row.querySelector('.dl').onclick = function () { send('downloadTrack', { track: track }); };
    box.appendChild(row);
  });
}

// ---------------- Historial ----------------
function timeAgo(ts) {
  if (!ts) return '';
  var s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'recien';
  var m = Math.floor(s / 60);
  if (m < 60) return 'hace ' + m + ' min';
  return 'hace ' + Math.floor(m / 60) + ' h';
}

function renderHistory() {
  var box = $('history');
  var hist = state.history || [];
  $('clearhist').style.display = (currentTab === 'history' && hist.length) ? '' : 'none';
  if (!hist.length) { box.innerHTML = '<div class="empty">Todavia no reprodujiste nada.</div>'; return; }
  box.innerHTML = '';
  hist.forEach(function (t, i) {
    var el = document.createElement('div');
    el.className = 'item histitem';
    el.innerHTML =
      '<img src="' + t.thumb + '" alt="">' +
      '<div class="meta">' +
        '<div class="title">' + escapeHtml(t.title) + '</div>' +
        '<div class="sub">' + escapeHtml(t.author) + '<span class="when"> · ' + timeAgo(t.at) + '</span></div>' +
      '</div>' +
      '<div class="actions">' +
        '<button class="btn mini primary play">Reproducir</button>' +
        '<button class="btn mini add">+ Cola</button>' +
        '<button class="btn mini pl">+ Lista</button>' +
        '<button class="btn mini dl" title="Descargar (offline)">⬇</button>' +
      '</div>';
    el.querySelector('.play').onclick = function () { send('replayHistory', { index: i }); };
    el.querySelector('.add').onclick = function () { send('enqueueHistory', { index: i }); };
    el.querySelector('.pl').onclick = function () { openAddModal({ id: t.id, title: t.title, author: t.author, duration: t.duration, thumb: t.thumb }); };
    el.querySelector('.dl').onclick = function () { send('downloadTrack', { track: { id: t.id, title: t.title, author: t.author, duration: t.duration, thumb: t.thumb } }); };
    box.appendChild(el);
  });
}

// ---------------- Listas de reproduccion ----------------
function renderPlaylists() {
  var box = $('playlists');
  var pls = state.playlists || [];
  if (!pls.length) { box.innerHTML = '<div class="empty">No tenes listas todavia.<br>Crea una arriba o guarda la cola como lista.</div>'; return; }
  box.innerHTML = '';
  pls.forEach(function (pl) {
    var open = !!expanded[pl.id];
    var el = document.createElement('div');
    el.className = 'playlist' + (open ? ' open' : '');

    var tracksHtml = '';
    pl.tracks.forEach(function (t, i) {
      tracksHtml +=
        '<div class="pl-track">' +
          '<span class="n">' + (i + 1) + '</span>' +
          '<span class="t">' + escapeHtml(t.title) + '</span>' +
          '<span class="tools">' +
            '<button data-act="up" data-i="' + i + '" title="Subir">▲</button>' +
            '<button data-act="down" data-i="' + i + '" title="Bajar">▼</button>' +
            '<button class="del" data-act="del" data-i="' + i + '" title="Quitar">✕</button>' +
          '</span>' +
        '</div>';
    });
    if (!pl.tracks.length) tracksHtml = '<div class="empty" style="padding:14px">Lista vacia. Agrega temas desde Resultados o Historial con "+ Lista".</div>';

    el.innerHTML =
      '<div class="pl-head">' +
        '<span class="caret">' + (open ? '▼' : '▶') + '</span>' +
        '<span class="pl-name">' + escapeHtml(pl.name) + '</span>' +
        '<span class="pl-count">' + pl.tracks.length + ' temas</span>' +
      '</div>' +
      '<div class="pl-actions">' +
        '<button class="btn mini primary" data-act="play">▶︎ Reproducir</button>' +
        '<button class="btn mini" data-act="enqueue">+ Cola</button>' +
        '<button class="btn mini" data-act="shuffle">🔀 Desordenar</button>' +
        '<button class="btn mini" data-act="download">⬇ Bajar</button>' +
        '<button class="btn mini" data-act="rename">✏ Renombrar</button>' +
        '<button class="btn mini danger" data-act="delete">🗑 Borrar</button>' +
      '</div>' +
      '<div class="pl-tracks">' + tracksHtml + '</div>';

    // Desplegar / contraer
    el.querySelector('.pl-head').onclick = function () {
      expanded[pl.id] = !expanded[pl.id];
      renderPlaylists();
    };

    // Acciones de la lista
    el.querySelector('.pl-actions').addEventListener('click', function (e) {
      var act = e.target.getAttribute('data-act');
      if (!act) return;
      if (act === 'play') { openPlayModal(pl); }
      else if (act === 'enqueue') { send('enqueuePlaylist', { id: pl.id }); }
      else if (act === 'shuffle') { send('shufflePlaylist', { id: pl.id }); }
      else if (act === 'download') { send('downloadPlaylist', { id: pl.id }); alert('Descargando la lista "' + pl.name + '" para uso sin internet. Mira el progreso en la pestana Offline.'); }
      else if (act === 'rename') {
        var nm = prompt('Nuevo nombre de la lista:', pl.name);
        if (nm && nm.trim()) send('renamePlaylist', { id: pl.id, name: nm.trim() });
      } else if (act === 'delete') {
        if (confirm('Borrar la lista "' + pl.name + '"?')) send('deletePlaylist', { id: pl.id });
      }
    });

    // Acciones de cada track
    var tracksEl = el.querySelector('.pl-tracks');
    if (tracksEl) tracksEl.addEventListener('click', function (e) {
      var act = e.target.getAttribute('data-act');
      if (!act) return;
      var i = parseInt(e.target.getAttribute('data-i'), 10);
      if (act === 'del') send('removeFromPlaylist', { id: pl.id, index: i });
      else if (act === 'up' && i > 0) send('movePlaylistTrack', { id: pl.id, from: i, to: i - 1 });
      else if (act === 'down' && i < pl.tracks.length - 1) send('movePlaylistTrack', { id: pl.id, from: i, to: i + 1 });
    });

    box.appendChild(el);
  });
}

// ---------------- Modal: agregar a lista ----------------
function openAddModal(track) {
  pendingTrack = track;
  var list = $('addmodal-list');
  var pls = state.playlists || [];
  if (!pls.length) {
    list.innerHTML = '<div class="empty" style="padding:14px">No tenes listas. Crea una abajo.</div>';
  } else {
    list.innerHTML = '';
    pls.forEach(function (pl) {
      var row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = '<span class="nm">' + escapeHtml(pl.name) + '</span><span class="ct">' + pl.tracks.length + ' temas</span>';
      row.onclick = function () { send('addToPlaylist', { id: pl.id, track: pendingTrack }); $('addmodal').close(); };
      list.appendChild(row);
    });
  }
  $('addmodal-new').value = '';
  $('addmodal').showModal();
}
$('addmodal-close').onclick = function () { $('addmodal').close(); };
$('addmodal-create').onclick = function () {
  var nm = $('addmodal-new').value.trim();
  if (!nm) return;
  send('createPlaylist', { name: nm, tracks: pendingTrack ? [pendingTrack] : [] });
  $('addmodal').close();
};

// ---------------- Modal: reproducir lista (orden / desorden) ----------------
function openPlayModal(pl) {
  pendingPlaylistId = pl.id;
  $('playmodal-title').textContent = 'Reproducir "' + pl.name + '"';
  $('playmodal').showModal();
}
$('playmodal-order').onclick = function () { send('playPlaylist', { id: pendingPlaylistId, shuffle: false }); $('playmodal').close(); };
$('playmodal-shuffle').onclick = function () { send('playPlaylist', { id: pendingPlaylistId, shuffle: true }); $('playmodal').close(); };
$('playmodal-close').onclick = function () { $('playmodal').close(); };

// ---------------- Publicidad ----------------
function loadScreens() {
  $('ad-screens').innerHTML = '<span style="color:var(--muted)">Detectando pantallas...</span>';
  fetch('/api/screens').then(function (r) { return r.json(); }).then(function (d) {
    adScreens = d.screens || [];
    renderAds();
  }).catch(function () { $('ad-screens').innerHTML = '<span style="color:var(--muted)">No se pudieron detectar.</span>'; });
}

function renderAds() {
  // Pantallas detectadas (chips seleccionables)
  var sc = $('ad-screens');
  if (adScreens.length) {
    sc.innerHTML = '';
    adScreens.forEach(function (s) {
      var chip = document.createElement('button');
      chip.className = 'chip' + (state.adScreen === s.index ? ' sel' : '');
      var nm = (s.friendly && s.friendly.trim()) ? s.friendly.trim() : ('Pantalla ' + (s.index + 1));
      var conn = s.connection ? (s.connection + ' · ') : '';
      chip.textContent = conn + nm + (s.primary ? ' (principal)' : '') + ' · ' + s.width + '×' + s.height;
      chip.onclick = function () { send('setAdScreen', { index: s.index }); };
      sc.appendChild(chip);
    });
  } else if (!sc.innerHTML || sc.textContent.indexOf('Detectando') === -1) {
    if (!sc.innerHTML) sc.innerHTML = '<span style="color:var(--muted)">Toca "Detectar pantallas".</span>';
  }

  // Estado
  var st = $('ad-status');
  st.textContent = state.adPlaying ? '● En pantalla' : '';
  st.style.color = state.adPlaying ? 'var(--ok)' : 'var(--muted)';

  // Lista de videos
  var box = $('ads-list');
  var ads = state.ads || [];
  if (!ads.length) {
    box.innerHTML = '<div class="empty">No cargaste videos.<br>Toca "Agregar videos" y elegi los MP4 de tu PC.</div>';
    return;
  }
  box.innerHTML = '';
  var last = ads.length - 1;
  ads.forEach(function (a, i) {
    var el = document.createElement('div');
    el.className = 'qitem';
    el.innerHTML =
      '<span class="adn">' + (i + 1) + '</span>' +
      '<div class="qtitle">🎬 ' + escapeHtml(a.name) + '</div>' +
      '<span class="qtools">' +
        '<button class="up"' + (i === 0 ? ' disabled' : '') + '>▲</button>' +
        '<button class="down"' + (i === last ? ' disabled' : '') + '>▼</button>' +
        '<button class="x">✕</button>' +
      '</span>';
    el.querySelector('.up').onclick = function () { send('moveAd', { from: i, to: i - 1 }); };
    el.querySelector('.down').onclick = function () { send('moveAd', { from: i, to: i + 1 }); };
    el.querySelector('.x').onclick = function () { send('removeAd', { id: a.id }); };
    box.appendChild(el);
  });
}

// ---------------- Offline ----------------
function renderOffline() {
  var st = $('off-status');
  if (state.dlStatus) {
    st.textContent = state.dlStatus + (state.dlPending > 1 ? '  ·  ' + state.dlPending + ' en cola' : '');
    st.style.color = 'var(--gold2)';
  } else {
    st.textContent = state.localMode ? '● Reproduciendo offline' : '';
    st.style.color = 'var(--ok)';
  }
  var box = $('offline-list');
  var all = state.localTracks || [];
  var q = ($('off-search') && $('off-search').value || '').toLowerCase().trim();
  var libs = q ? all.filter(function (t) { return ((t.title || t.name || '').toLowerCase().indexOf(q) >= 0); }) : all;
  if (!all.length) {
    box.innerHTML = '<div class="empty">No hay canciones descargadas.<br>Usa el boton ⬇ en Resultados, Historial o Listas.</div>';
    return;
  }
  if (!libs.length) {
    box.innerHTML = '<div class="empty">No hay descargadas que coincidan con "' + escapeHtml(q) + '".</div>';
    return;
  }
  box.innerHTML = '';
  libs.forEach(function (t, i) {
    var el = document.createElement('div');
    el.className = 'qitem';
    el.innerHTML =
      '<span class="adn">' + (i + 1) + '</span>' +
      '<div class="qtitle">🎵 ' + escapeHtml(t.title || t.name) + '</div>' +
      '<span class="qtools"><button class="x" title="Quitar descarga">✕</button></span>';
    el.querySelector('.x').onclick = function () { send('removeOffline', { id: t.id }); };
    box.appendChild(el);
  });
}

// Aviso de "sin internet" con opcion de reproducir lo descargado.
function renderNetBanner() {
  var b = $('netbanner');
  if (state.online === false) {
    var hasOff = (state.localTracks || []).length > 0;
    b.className = 'netbanner show';
    b.innerHTML = '⚠ Sin internet. ' + (hasOff ? 'Podes seguir con la musica descargada.' : 'No hay canciones descargadas para reproducir.') + ' ';
    if (hasOff) {
      var btn = document.createElement('button');
      btn.className = 'btn mini';
      btn.textContent = '▶︎ Reproducir offline';
      btn.onclick = function () { send('playOffline', { shuffle: true }); };
      b.appendChild(btn);
    }
  } else {
    b.className = 'netbanner';
    b.innerHTML = '';
  }
}

// ---------------- TV ----------------
// Abre la pantalla TV solo si no hay una abierta (sin robar foco si ya existe).
function ensureTV() {
  if (state.hasPlayer) return;   // ya hay una TV conectada (ventana o kiosko)
  if (!tvWin || tvWin.closed) {
    tvWin = window.open('/player.html', 'tv_billar', 'width=1280,height=720');
  }
}
// Boton "Abrir pantalla TV": abre o trae al frente la ventana.
function openTV() {
  if (tvWin && !tvWin.closed) { try { tvWin.focus(); } catch (e) {} }
  else { tvWin = window.open('/player.html', 'tv_billar', 'width=1280,height=720'); }
}

// ---------------- Tabs ----------------
function showTab(which) {
  currentTab = which;
  $('tab-results').classList.toggle('active', which === 'results');
  $('tab-history').classList.toggle('active', which === 'history');
  $('tab-playlists').classList.toggle('active', which === 'playlists');
  $('tab-ads').classList.toggle('active', which === 'ads');
  $('tab-offline').classList.toggle('active', which === 'offline');
  $('results').classList.toggle('hidden', which !== 'results');
  $('history').classList.toggle('hidden', which !== 'history');
  $('playlists-wrap').classList.toggle('hidden', which !== 'playlists');
  $('ads-wrap').classList.toggle('hidden', which !== 'ads');
  $('offline-wrap').classList.toggle('hidden', which !== 'offline');
  if (which === 'ads' && !adScreens.length) loadScreens();
  render();
}

// ---------------- Eventos UI ----------------
$('opentv').onclick = openTV;
$('tvfull').onclick = function () { send('tvKiosk'); };
$('searchbtn').onclick = doSearch;
$('q').addEventListener('keydown', function (e) { if (e.key === 'Enter') doSearch(); });
$('q').addEventListener('input', updateQClear);
$('qclear').onclick = clearSearch;
$('playpause').onclick = function () { send(state.isPlaying ? 'pause' : 'play'); };
$('next').onclick = function () { send('next'); };
$('prev').onclick = function () { send('prev'); };
$('clear').onclick = function () { if (confirm('Vaciar toda la cola?')) send('clear'); };
$('duck').onclick = function () { send('toggleMute'); };
$('repeat').onclick = function () { send('cycleRepeat'); };
$('radio').onclick = function () { send('toggleAutoplay'); };
$('clearhist').onclick = function () { if (confirm('Borrar el historial?')) send('clearHistory'); };

$('tab-results').onclick = function () { showTab('results'); };
$('tab-history').onclick = function () { showTab('history'); };
$('tab-playlists').onclick = function () { showTab('playlists'); };
$('tab-ads').onclick = function () { showTab('ads'); };

$('ad-add').onclick = function () { send('pickAdVideos'); };
$('ad-play').onclick = function () { send('playAds'); };
$('ad-stop').onclick = function () { send('stopAds'); };
$('ad-refresh').onclick = loadScreens;

$('tab-offline').onclick = function () { showTab('offline'); };
$('off-play').onclick = function () { send('playOffline', { shuffle: false }); };
$('off-shuffle').onclick = function () { send('playOffline', { shuffle: true }); };
$('off-clear').onclick = function () { if (confirm('Borrar TODAS las canciones descargadas?')) send('clearOffline'); };
$('off-search').addEventListener('input', renderOffline);

$('createpl').onclick = function () {
  var nm = $('newpl').value.trim();
  if (!nm) return;
  send('createPlaylist', { name: nm });
  $('newpl').value = '';
};
$('newpl').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('createpl').click(); });

$('saveq').onclick = function () {
  if (!state.queue.length) { alert('La cola esta vacia.'); return; }
  var nm = prompt('Nombre para la nueva lista:', 'Lista del ' + new Date().toLocaleDateString());
  if (nm && nm.trim()) send('saveQueueAsPlaylist', { name: nm.trim() });
};

// Deslizador de volumen
var volEl = $('vol');
volEl.addEventListener('input', function () {
  volTouching = true;
  $('volval').textContent = this.value;
  send('volume', { value: parseInt(this.value, 10) });
});
volEl.addEventListener('change', function () {
  volTouching = false;
  send('volume', { value: parseInt(this.value, 10) }); // asegura el valor final
});

// Barra de progreso (adelantar/atrasar)
var seekEl = $('seek');
seekEl.addEventListener('input', function () {
  seekTouching = true;
  $('curtime').textContent = fmtTime(parseInt(this.value, 10));
});
seekEl.addEventListener('change', function () {
  send('seek', { value: parseInt(this.value, 10) });
  seekTouching = false;
});

// Silencio rapido con tecla M (si no estas escribiendo)
document.addEventListener('keydown', function (e) {
  if (e.target && e.target.tagName === 'INPUT') return;
  if (e.key === 'm' || e.key === 'M') { e.preventDefault(); send('toggleMute'); }
});

connect();
