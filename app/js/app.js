import { SerialLink, serialSupported } from './serial.js';
import { NetLink } from './net.js';
import { P2PLink } from './p2p.js';
import { LineSplitter, parseLine, DataStore } from './parser.js';
import { qrSvg, scanQr, parseRoomLink } from './qr.js';

const $ = (id) => document.getElementById(id);
const els = Object.fromEntries([
  'serialBadge', 'p2pBadge', 'support', 'baud', 'dataBits', 'parity', 'stopBits', 'connectBtn', 'wakeLock',
  'p2pDialog', 'roomId', 'roomPw', 'p2pBtn', 'shareBtn', 'qrBtn', 'scanBtn', 'qrDialog', 'qrImage', 'qrRoom',
  'scanDialog', 'scanVideo', 'scanStatus', 'peerCount', 'hexView', 'timestamps', 'autoscroll', 'clearBtn',
  'saveLogBtn', 'output', 'sendForm', 'sendInput', 'lineEnd', 'dataInfo', 'clearDataBtn', 'exportBtn', 'dataBody',
  'source', 'serialFields', 'netFields', 'netMode', 'netUrl', 'rxTopic', 'txTopic', 'mqttUser', 'mqttPw', 'netHelp',
].map((id) => [id, $(id)]));

const serial = new SerialLink();
const net = new NetLink();
/** De bron die nu open is (seriële poort of netwerk), of null. */
const link = () => (serial.connected ? serial : net.connected ? net : null);
const p2p = new P2PLink();
const splitter = new LineSplitter();
const store = new DataStore();
const decoder = new TextDecoder();
const encoder = new TextEncoder();

// ---------- Instellingen bewaren ----------
const SETTINGS = ['baud', 'dataBits', 'parity', 'stopBits', 'roomId', 'lineEnd',
  'source', 'netMode', 'netUrl', 'rxTopic', 'txTopic', 'mqttUser'];
const CHECKS = ['hexView', 'timestamps', 'autoscroll', 'wakeLock'];
const saved = JSON.parse(localStorage.getItem('baudscope') || '{}');
SETTINGS.forEach((k) => { if (saved[k] != null) els[k].value = saved[k]; });
CHECKS.forEach((k) => { if (saved[k] != null) els[k].checked = saved[k]; });
const persist = () => localStorage.setItem('baudscope', JSON.stringify({
  ...Object.fromEntries(SETTINGS.map((k) => [k, els[k].value])),
  ...Object.fromEntries(CHECKS.map((k) => [k, els[k].checked])),
}));
[...SETTINGS, ...CHECKS].forEach((k) => els[k].addEventListener('change', persist));

// Kamer uit de link (#room=...&pw=...). Het deel na # gaat nooit naar een server.
const hash = new URLSearchParams(location.hash.slice(1));
const joinFromLink = !!hash.get('room');
if (joinFromLink) {
  els.roomId.value = hash.get('room');
  els.roomPw.value = hash.get('pw') || '';
  history.replaceState(null, '', location.pathname + location.search);
}

// ---------- Terminal ----------
const MAX_ENTRIES = 4000;
const log = []; // { kind: 'rx'|'tx'|'sys', bytes|text, time }
let pending = [];
let scheduled = false;
let atLineStart = true;

function addEntry(entry) {
  log.push(entry);
  if (log.length > MAX_ENTRIES) log.splice(0, log.length - MAX_ENTRIES);
  pending.push(entry);
  if (!scheduled) { scheduled = true; requestAnimationFrame(flush); }
}
const sys = (text) => addEntry({ kind: 'sys', text, time: Date.now() });

const pad = (n, l = 2) => String(n).padStart(l, '0');
const stamp = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)} `; };
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ') + ' ';

function renderEntry(entry, frag) {
  const span = document.createElement('span');
  span.className = entry.kind;
  if (entry.kind === 'sys') {
    span.textContent = `${atLineStart ? '' : '\n'}— ${entry.text}\n`;
    atLineStart = true;
  } else {
    let text = els.hexView.checked ? hex(entry.bytes) : decoder.decode(entry.bytes, { stream: entry.kind === 'rx' });
    if (els.hexView.checked && entry.kind === 'tx') text = `> ${text}\n`;
    if (els.timestamps.checked) {
      const ts = stamp(entry.time);
      if (atLineStart) text = ts + text;
      text = text.replace(/\n(?=.)/g, `\n${ts}`);
    }
    span.textContent = text;
    if (text) atLineStart = text.endsWith('\n');
  }
  frag.appendChild(span);
}

function flush() {
  scheduled = false;
  const frag = document.createDocumentFragment();
  pending.forEach((e) => renderEntry(e, frag));
  pending = [];
  els.output.appendChild(frag);
  while (els.output.childNodes.length > MAX_ENTRIES) els.output.firstChild.remove();
  if (els.autoscroll.checked) els.output.scrollTop = els.output.scrollHeight;
  renderData();
}

function rerender() {
  els.output.textContent = '';
  atLineStart = true;
  pending = log.slice();
  flush();
}
els.hexView.addEventListener('change', rerender);
els.timestamps.addEventListener('change', rerender);
els.clearBtn.addEventListener('click', () => { log.length = 0; rerender(); });

els.saveLogBtn.addEventListener('click', () => {
  const text = log.map((e) => (e.kind === 'sys' ? `\n— ${e.text}\n` : decoder.decode(e.bytes))).join('');
  download(`baudscope-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`, text, 'text/plain');
});

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- Data-extractie ----------
const lineDecoder = new TextDecoder();
function ingest(bytes) {
  for (const line of splitter.push(lineDecoder.decode(bytes, { stream: true }))) store.add(parseLine(line));
}

let lastDataRender = 0;
let dataTimer = null;
function renderData() {
  const now = performance.now();
  if (now - lastDataRender < 250) {
    // Niet vaker dan 4x per seconde, maar de laatste stand altijd tonen.
    dataTimer ??= setTimeout(() => { dataTimer = null; renderData(); }, 250);
    return;
  }
  lastDataRender = now;
  const rows = [...store.fields.values()].map((f) => {
    const tr = document.createElement('tr');
    [f.name, fmt(f.last), fmt(f.min), fmt(f.max), f.count].forEach((v) => {
      const td = document.createElement('td'); td.textContent = v ?? ''; tr.appendChild(td);
    });
    return tr;
  });
  els.dataBody.replaceChildren(...rows);
  els.dataInfo.textContent = store.fields.size ? `${store.fields.size} velden` : '';
}
const fmt = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? v : +v.toPrecision(8)) : v);
els.clearDataBtn.addEventListener('click', () => { store.clear(); lastDataRender = 0; renderData(); });
els.exportBtn.addEventListener('click', () => download('baudscope-data.csv', store.toCsv(), 'text/csv'));

// ---------- Seriële poort ----------
function onReceived(bytes) {
  addEntry({ kind: 'rx', bytes, time: Date.now() });
  ingest(bytes);
}

for (const src of [serial, net]) {
  src.addEventListener('data', (e) => {
    onReceived(e.detail);
    p2p.rx(e.detail); // doorgeven aan peers
  });
}
serial.addEventListener('error', (e) => sys(`Leesfout: ${e.detail.message}`));
net.addEventListener('error', (e) => sys(`Netwerkfout: ${e.detail?.message ?? e.detail}`));

/** Wat peers en de badge over de open bron te zien krijgen. */
function linkMeta() {
  if (serial.connected) return { serial: true, baud: Number(els.baud.value), label: `${els.baud.value} baud` };
  if (net.connected) return { serial: true, label: net.label };
  return { serial: false };
}

function onLinkStatus() {
  const m = linkMeta();
  const name = els.source.value === 'net' ? 'Netwerk' : 'Serieel';
  setBadge(els.serialBadge, m.serial, m.serial ? (net.connected ? `Netwerk: ${net.mode.toUpperCase()}` : `Serieel: ${els.baud.value}`) : `${name}: uit`);
  els.connectBtn.textContent = m.serial ? 'Verbreken' : 'Verbinden';
  els.source.disabled = m.serial;
  p2p.meta(m);
  updateWakeLock();
}

serial.addEventListener('status', (e) => {
  sys(e.detail.connected ? `Verbonden op ${els.baud.value} baud` : 'Poort gesloten');
  onLinkStatus();
});
net.addEventListener('status', (e) => {
  sys(e.detail.connected ? `Verbonden via ${e.detail.label}` : 'Netwerkverbinding gesloten');
  onLinkStatus();
});

// ---------- Netwerkbron (Waveshare e.d.) ----------
const NET_DEFAULTS = {
  mqtt: 'wss://broker.emqx.io:8084/mqtt',
  ws: 'ws://localhost:8765',
};
const NET_HELP = {
  mqtt: 'Zet het apparaat in MQTT-gatewaymodus met dezelfde broker (poort 1883). '
    + 'Wat het apparaat op de seriële poort ontvangt, publiceert het op zijn publish-topic; '
    + 'wat BaudScope naar zijn subscribe-topic stuurt, gaat de seriële poort uit. Werkt ook op je telefoon en vanaf elk netwerk. '
    + 'Een publieke broker is voor iedereen leesbaar: kies een uniek topic of een eigen broker.',
  ws: 'Zet het apparaat in TCP-servermodus en start op deze computer de brug: '
    + 'node tools/ws-bridge.mjs <ip-apparaat>:<poort> (of websockify 8765 <ip>:<poort>). '
    + 'Alleen op een computer in hetzelfde netwerk als het apparaat.',
};

function updateSourceUi(modeChanged = false) {
  const isNet = els.source.value === 'net';
  els.serialFields.hidden = isNet;
  els.netFields.hidden = !isNet;
  const mode = els.netMode.value;
  els.netFields.querySelector('.mqttOnly').hidden = mode !== 'mqtt';
  const url = els.netUrl.value.trim();
  if (!url || (modeChanged && Object.values(NET_DEFAULTS).includes(url))) els.netUrl.value = NET_DEFAULTS[mode];
  els.netUrl.placeholder = NET_DEFAULTS[mode];
  els.netHelp.textContent = NET_HELP[mode];
  els.connectBtn.disabled = !isNet && !serialSupported();
  if (!link()) setBadge(els.serialBadge, false, `${isNet ? 'Netwerk' : 'Serieel'}: uit`);
}
els.source.addEventListener('change', () => updateSourceUi());
els.netMode.addEventListener('change', () => { updateSourceUi(true); persist(); });

async function connectNet() {
  const mode = els.netMode.value;
  const url = els.netUrl.value.trim() || NET_DEFAULTS[mode];
  if (location.protocol === 'https:' && url.startsWith('ws://') && !/^ws:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(url)) {
    sys('Een beveiligde pagina mag geen ws:// naar een ander adres dan localhost openen. Gebruik wss:// of draai de brug op deze computer.');
    return;
  }
  sys(`Verbinden met ${url}…`);
  await net.open(mode, {
    url,
    rxTopic: els.rxTopic.value.trim(),
    txTopic: els.txTopic.value.trim(),
    username: els.mqttUser.value.trim(),
    password: els.mqttPw.value,
  });
}

els.connectBtn.addEventListener('click', async () => {
  try {
    if (serial.connected) { await serial.close(); return; }
    if (net.connected) { await net.close(); return; }
    if (els.source.value === 'net') { await connectNet(); return; }
    if (!(await serial.reuseGranted())) await serial.request();
    await serial.open({
      baudRate: Number(els.baud.value),
      dataBits: Number(els.dataBits.value),
      stopBits: Number(els.stopBits.value),
      parity: els.parity.value,
    });
  } catch (err) {
    if (err.name !== 'NotFoundError') sys(`Kan niet verbinden: ${err.message}`);
  }
});

// Andere poort kiezen: lang indrukken / rechtsklik op Verbinden.
els.connectBtn.addEventListener('contextmenu', async (e) => {
  e.preventDefault();
  if (serial.connected || els.source.value !== 'serial') return;
  try { await serial.request(); sys('Andere poort gekozen, druk op Verbinden'); } catch { /* geannuleerd */ }
});

if (serialSupported()) {
  navigator.serial.addEventListener('disconnect', () => sys('Apparaat losgekoppeld'));
}

// ---------- Versturen ----------
function parseInput(text) {
  const parts = text.trim().split(/\s+/);
  if (parts.length && parts.every((p) => /^0x[0-9a-f]{1,2}$/i.test(p))) {
    return Uint8Array.from(parts, (p) => parseInt(p, 16));
  }
  const end = els.lineEnd.value.replace('\\r', '\r').replace('\\n', '\n');
  return encoder.encode(text + end);
}

els.sendForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = els.sendInput.value;
  if (!text && !els.lineEnd.value) return;
  const bytes = parseInput(text);
  try {
    if (link()) await link().write(bytes);
    else if (p2p.peers.size) await p2p.tx(bytes);
    else { sys('Niet verbonden: open een poort, een netwerkbron of een kamer met een host'); return; }
    addEntry({ kind: 'tx', bytes, time: Date.now() });
    els.sendInput.value = '';
  } catch (err) {
    sys(`Versturen mislukt: ${err.message}`);
  }
});

// ---------- P2P ----------
p2p.addEventListener('rx', (e) => { if (!link()) onReceived(e.detail.data); });
p2p.addEventListener('tx', async (e) => {
  if (!link()) return;
  try {
    await link().write(e.detail.data);
    addEntry({ kind: 'tx', bytes: e.detail.data, time: Date.now() });
  } catch (err) { sys(`Peer-data niet verstuurd: ${err.message}`); }
});
p2p.addEventListener('meta', (e) => {
  const m = e.detail.data;
  if (m?.serial !== undefined) sys(m.serial ? `Host verbonden (${m.label ?? `${m.baud} baud`})` : 'Host heeft geen poort open');
});
p2p.addEventListener('peers', (e) => {
  const { count, joined, left } = e.detail;
  els.peerCount.textContent = p2p.active ? `${count} peer${count === 1 ? '' : 's'}` : '';
  setBadge(els.p2pBadge, p2p.active, p2p.active ? `P2P: ${count}` : 'P2P: uit');
  if (joined) {
    sys('Peer verbonden');
    if (link()) p2p.meta(linkMeta(), joined);
  }
  if (left) sys('Peer vertrokken');
});
p2p.addEventListener('error', (e) => sys(`P2P-fout: ${e.detail?.message ?? e.detail}`));

async function joinRoom() {
  const room = els.roomId.value.trim();
  if (!room) { els.roomId.focus(); return; }
  els.p2pBtn.disabled = true;
  try {
    await p2p.join(room, els.roomPw.value);
    els.p2pBtn.textContent = 'Kamer verlaten';
    els.shareBtn.disabled = els.qrBtn.disabled = false;
    setBadge(els.p2pBadge, true, 'P2P: 0');
    els.peerCount.textContent = 'wachten op peers…';
    sys(`Kamer "${room}" geopend`);
    persist();
  } catch (err) {
    sys(`Kamer openen mislukt: ${err.message}`);
  } finally {
    els.p2pBtn.disabled = false;
    updateWakeLock();
  }
}

async function leaveRoom() {
  await p2p.leave();
  els.p2pBtn.textContent = 'Kamer openen';
  els.shareBtn.disabled = els.qrBtn.disabled = true;
  sys('Kamer verlaten');
  updateWakeLock();
}

els.p2pBtn.addEventListener('click', () => (p2p.active ? leaveRoom() : joinRoom()));
els.p2pBadge.addEventListener('click', () => els.p2pDialog.showModal());

function roomUrl() {
  const params = new URLSearchParams({ room: els.roomId.value.trim() });
  if (els.roomPw.value) params.set('pw', els.roomPw.value);
  return `${location.origin}${location.pathname}#${params}`;
}

els.qrBtn.addEventListener('click', () => {
  els.qrImage.innerHTML = qrSvg(roomUrl());
  els.qrRoom.textContent = `Kamer: ${els.roomId.value.trim()}${els.roomPw.value ? ' (met wachtwoord)' : ''}`;
  els.qrDialog.showModal();
});

let scanAbort = null;
els.scanBtn.addEventListener('click', async () => {
  scanAbort = new AbortController();
  els.scanStatus.textContent = 'Richt de camera op de QR-code van de host.';
  els.scanDialog.showModal();
  try {
    for (;;) {
      const text = await scanQr(els.scanVideo, scanAbort.signal);
      if (!text) return; // geannuleerd
      const link = parseRoomLink(text);
      if (!link) {
        els.scanStatus.textContent = 'Dit is geen BaudScope-kamercode. Probeer opnieuw.';
        await new Promise((r) => setTimeout(r, 1200));
        continue;
      }
      els.scanDialog.close();
      els.roomId.value = link.room;
      els.roomPw.value = link.pw;
      if (p2p.active) await leaveRoom();
      await joinRoom();
      return;
    }
  } catch (err) {
    els.scanStatus.textContent = err.name === 'NotAllowedError'
      ? 'Geen toegang tot de camera. Sta die toe in de browser-instellingen.'
      : `Scannen mislukt: ${err.message}`;
  }
});
els.scanDialog.addEventListener('close', () => scanAbort?.abort());

els.shareBtn.addEventListener('click', async () => {
  const url = roomUrl();
  try {
    if (navigator.share) await navigator.share({ title: 'BaudScope-kamer', url });
    else { await navigator.clipboard.writeText(url); sys('Link gekopieerd'); }
  } catch { /* geannuleerd */ }
});

// ---------- Scherm aan houden ----------
let wakeLock = null;
async function updateWakeLock() {
  const want = els.wakeLock.checked && (link() || p2p.active) && document.visibilityState === 'visible';
  try {
    if (want && !wakeLock && 'wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!want && wakeLock) {
      await wakeLock.release();
    }
  } catch { /* niet toegestaan */ }
}
els.wakeLock.addEventListener('change', updateWakeLock);
document.addEventListener('visibilitychange', updateWakeLock);

// ---------- Overig ----------
function setBadge(el, on, text) {
  el.textContent = text;
  el.classList.toggle('on', on);
  el.classList.toggle('off', !on);
}

if (!serialSupported()) {
  els.support.hidden = false;
  els.support.textContent = 'Deze browser ondersteunt geen Web Serial. Gebruik Chrome of Edge op een computer, of Chrome 148+ op Android. '
    + 'Een netwerkbron (bijv. Waveshare via MQTT) werkt wel, en je kunt een kamer openen om data van een ander toestel te bekijken.';
}
updateSourceUi();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker niet geregistreerd', err));
}

sys('BaudScope klaar');
if (joinFromLink) joinRoom();
