// Kleine MQTT 3.1.1-client over WebSocket (subprotocol "mqtt"), zonder externe module.
// Genoeg voor BaudScope: verbinden, één topic abonneren, publiceren met QoS 0,
// keep-alive. Inkomende QoS 1-berichten worden bevestigd.

const te = new TextEncoder();
const td = new TextDecoder();

// ---------- Codec (los te testen) ----------

export function encodeLength(n) {
  const out = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return out;
}

const str = (s) => { const b = te.encode(s); return [b.length >> 8, b.length & 0xff, ...b]; };
const bin = (b) => [b.length >> 8, b.length & 0xff, ...b];
const packet = (first, body) => Uint8Array.from([first, ...encodeLength(body.length), ...body]);

export function connectPacket({ clientId, username, password, keepAlive = 60, clean = true }) {
  let flags = clean ? 0x02 : 0;
  if (username) flags |= 0x80;
  if (password) flags |= 0x40;
  const body = [...str('MQTT'), 4, flags, keepAlive >> 8, keepAlive & 0xff, ...str(clientId)];
  if (username) body.push(...str(username));
  if (password) body.push(...bin(te.encode(password)));
  return packet(0x10, body);
}

export function subscribePacket(id, topic, qos = 0) {
  return packet(0x82, [id >> 8, id & 0xff, ...str(topic), qos]);
}

export function publishPacket(topic, payload, { retain = false } = {}) {
  const bytes = typeof payload === 'string' ? te.encode(payload) : payload;
  const head = str(topic);
  const body = new Uint8Array(head.length + bytes.length);
  body.set(head, 0);
  body.set(bytes, head.length);
  return Uint8Array.from([0x30 | (retain ? 1 : 0), ...encodeLength(body.length), ...body]);
}

export const pingPacket = () => Uint8Array.of(0xc0, 0);
export const disconnectPacket = () => Uint8Array.of(0xe0, 0);
const pubackPacket = (id) => Uint8Array.of(0x40, 2, id >> 8, id & 0xff);

/** Knipt een bytestroom in MQTT-pakketten; WebSocket-frames hoeven niet op pakketgrenzen te liggen. */
export class PacketReader {
  constructor() { this.buf = new Uint8Array(0); }

  push(chunk) {
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf);
    merged.set(chunk, this.buf.length);
    this.buf = merged;
    const packets = [];
    for (;;) {
      if (this.buf.length < 2) break;
      let len = 0;
      let mult = 1;
      let i = 1;
      let complete = false;
      for (; i < this.buf.length && i <= 4; i++) {
        len += (this.buf[i] & 0x7f) * mult;
        mult *= 128;
        if (!(this.buf[i] & 0x80)) { complete = true; i++; break; }
      }
      if (!complete) break;
      if (this.buf.length < i + len) break;
      packets.push({ type: this.buf[0] >> 4, flags: this.buf[0] & 0x0f, body: this.buf.slice(i, i + len) });
      this.buf = this.buf.slice(i + len);
    }
    return packets;
  }
}

/** Leest het topic, packet-id en de payload uit een PUBLISH-pakket. */
export function parsePublish({ flags, body }) {
  const tlen = (body[0] << 8) | body[1];
  const topic = td.decode(body.subarray(2, 2 + tlen));
  const qos = (flags >> 1) & 3;
  let off = 2 + tlen;
  let id = null;
  if (qos > 0) { id = (body[off] << 8) | body[off + 1]; off += 2; }
  return { topic, qos, id, retain: !!(flags & 1), payload: body.slice(off) };
}

/** Komt een topic overeen met een filter met + en #? */
export function topicMatches(filter, topic) {
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

const CONNACK_ERRORS = {
  1: 'protocolversie niet ondersteund',
  2: 'client-ID geweigerd',
  3: 'broker niet beschikbaar',
  4: 'gebruikersnaam of wachtwoord onjuist',
  5: 'niet gemachtigd',
};

// ---------- Client ----------

export class MqttClient extends EventTarget {
  constructor() {
    super();
    this.ws = null;
    this.ready = false;
    this.nextId = 1;
    this.pingTimer = null;
  }

  /**
   * Verbindt met een broker via ws:// of wss:// en wacht op CONNACK.
   * opts: { url, clientId, username, password, keepAlive, WebSocketImpl }
   */
  connect(opts) {
    const WS = opts.WebSocketImpl ?? globalThis.WebSocket;
    const keepAlive = opts.keepAlive ?? 30;
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err) => { if (!settled) { settled = true; reject(err); } };
      let ws;
      try { ws = new WS(opts.url, ['mqtt']); } catch (err) { fail(err); return; }
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      const reader = new PacketReader();

      ws.onopen = () => ws.send(connectPacket({ ...opts, keepAlive }));
      ws.onerror = () => fail(new Error(`Kan ${opts.url} niet bereiken`));
      ws.onclose = () => {
        clearInterval(this.pingTimer);
        const was = this.ready;
        this.ready = false;
        fail(new Error('Verbinding met broker gesloten'));
        if (was) this.emit('close');
      };
      ws.onmessage = (ev) => {
        const chunk = typeof ev.data === 'string' ? te.encode(ev.data) : new Uint8Array(ev.data);
        for (const p of reader.push(chunk)) {
          if (p.type === 2) { // CONNACK
            const code = p.body[1];
            if (code === 0) {
              this.ready = true;
              settled = true;
              this.pingTimer = setInterval(() => this.send(pingPacket()), keepAlive * 1000 * 0.75);
              resolve();
            } else {
              fail(new Error(`Broker weigert: ${CONNACK_ERRORS[code] ?? `code ${code}`}`));
              ws.close();
            }
          } else if (p.type === 3) { // PUBLISH
            const msg = parsePublish(p);
            if (msg.qos === 1) this.send(pubackPacket(msg.id));
            this.emit('message', msg);
          } else if (p.type === 9) { // SUBACK
            if (p.body[2] === 0x80) this.emit('error', new Error('Abonneren geweigerd door de broker'));
          }
        }
      };
    });
  }

  subscribe(topic, qos = 0) {
    const id = this.nextId;
    this.nextId = (this.nextId % 0xffff) + 1;
    this.send(subscribePacket(id, topic, qos));
  }

  publish(topic, payload, opts) { this.send(publishPacket(topic, payload, opts)); }

  send(bytes) {
    if (this.ws?.readyState !== 1) throw new Error('Niet verbonden met de broker');
    this.ws.send(bytes);
  }

  close() {
    clearInterval(this.pingTimer);
    if (this.ws?.readyState === 1) { try { this.ws.send(disconnectPacket()); } catch { /* al dicht */ } }
    this.ws?.close();
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
}
