// P2P-link via Trystero (WebRTC, signaling over publieke Nostr-relays).
// Geen eigen server: peers vinden elkaar via appId + kamernaam (+ wachtwoord).
// Trystero staat lokaal in vendor/ (zie trystero.LICENSE): geen code van een CDN.

const TRYSTERO_URL = '../vendor/trystero.mjs';
// Grootste bericht dat we van een peer aannemen (Trystero staat standaard 256 MB toe).
const MAX_RECEIVE_BYTES = 1024 * 1024;
const APP_ID = 'github.com/jaccohe/BaudScope';

export class P2PLink extends EventTarget {
  constructor() {
    super();
    this.room = null;
    this.peers = new Set();
  }

  get active() { return !!this.room; }

  async join(roomId, password) {
    if (this.room) await this.leave();
    const { joinRoom } = await import(TRYSTERO_URL);
    const config = { appId: APP_ID, maxReceiveBytes: MAX_RECEIVE_BYTES };
    if (password) config.password = password;
    this.room = joinRoom(config, roomId);

    // rx: bytes van de seriële poort (host -> peers)
    // tx: bytes om naar de poort te schrijven (peer -> host)
    // meta: status van de poort (baud, verbonden)
    const rx = this.room.makeAction('rx');
    const tx = this.room.makeAction('tx');
    const meta = this.room.makeAction('meta');
    this.sendRx = rx.send;
    this.sendTx = tx.send;
    this.sendMeta = meta.send;

    rx.onMessage((data, ctx) => this.emit('rx', { data: toBytes(data), peerId: ctx.peerId }));
    tx.onMessage((data, ctx) => this.emit('tx', { data: toBytes(data), peerId: ctx.peerId }));
    meta.onMessage((data, ctx) => this.emit('meta', { data, peerId: ctx.peerId }));

    this.room.onPeerJoin(({ peerId }) => { this.peers.add(peerId); this.emit('peers', { count: this.peers.size, joined: peerId }); });
    this.room.onPeerLeave(({ peerId }) => { this.peers.delete(peerId); this.emit('peers', { count: this.peers.size, left: peerId }); });
    this.room.onError?.((err) => this.emit('error', err));
  }

  async leave() {
    const room = this.room;
    this.room = null;
    this.peers.clear();
    this.sendRx = this.sendTx = this.sendMeta = null;
    await room?.leave();
    this.emit('peers', { count: 0 });
  }

  rx(bytes) { if (this.peers.size) this.sendRx?.(bytes).catch(() => {}); }
  tx(bytes) { if (this.peers.size) return this.sendTx?.(bytes); }
  meta(obj, peerId) { if (this.peers.size) this.sendMeta?.(obj, peerId ? { target: peerId } : undefined).catch(() => {}); }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
}

function toBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof data === 'string') return new TextEncoder().encode(data);
  return new Uint8Array(data);
}
