// ============================================================
// Pantalla de PUBLICIDAD: reproduce en loop los videos MP4 locales
// que el operador cargo desde la caja. Va muteada por defecto para
// no pisar la musica. Se controla por WebSocket (rol 'ad').
// ============================================================
function $(id) { return document.getElementById(id); }

var v = $('v');
var ads = [];      // [{id,name}]
var idx = 0;
var sig = '';      // firma de la lista para detectar cambios

function playCurrent() {
  if (!ads.length) {
    $('idle').classList.remove('hidden');
    try { v.pause(); } catch (e) {}
    v.removeAttribute('src');
    return;
  }
  $('idle').classList.add('hidden');
  if (idx >= ads.length) idx = 0;
  var want = '/ad/media?id=' + encodeURIComponent(ads[idx].id);
  if (v.getAttribute('src') !== want) { v.setAttribute('src', want); v.load(); }
  var p = v.play();
  if (p && p.catch) p.catch(function () {});
}

v.addEventListener('ended', function () {
  idx = ads.length ? (idx + 1) % ads.length : 0;
  playCurrent();
});
v.addEventListener('error', function () {
  // si un archivo falla, salta al siguiente
  setTimeout(function () { idx = ads.length ? (idx + 1) % ads.length : 0; playCurrent(); }, 800);
});

function applyAds(newAds) {
  ads = newAds || [];
  var newSig = ads.map(function (a) { return a.id; }).join(',');
  if (!ads.length) { sig = ''; playCurrent(); return; }
  if (newSig !== sig) {
    sig = newSig;
    if (idx >= ads.length) idx = 0;
    if (!v.getAttribute('src')) playCurrent();   // arranca si no habia nada
  } else if (v.paused && v.getAttribute('src')) {
    var p = v.play(); if (p && p.catch) p.catch(function () {});
  }
}

// ---------------- WebSocket ----------------
var ws = null, lostSince = 0;
function connect() {
  var proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(proto + '://' + location.host + '/ws');
  ws.onopen = function () { lostSince = 0; ws.send(JSON.stringify({ action: 'role', role: 'ad' })); };
  ws.onclose = function () {
    if (!lostSince) lostSince = Date.now();
    if (Date.now() - lostSince > 12000) { window.close(); return; }
    setTimeout(connect, 1500);
  };
  ws.onerror = function () { try { ws.close(); } catch (e) {} };
  ws.onmessage = function (ev) {
    var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.type === 'shutdown') { try { v.pause(); } catch (e) {} window.close(); return; }
    if (m.type === 'state') { applyAds(m.state.ads || []); }
  };
}
connect();
