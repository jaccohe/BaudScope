// Netwerkbron naast Web Serial, voor seriële apparaatservers zoals de
// Waveshare RS232/485/422 TO POE ETH (B). Een browser kan geen ruwe TCP openen,
// dus er zijn twee routes:
//
//  - mqtt: het apparaat staat in MQTT-gatewaymodus en publiceert de seriële data
//          op een broker; BaudScope verbindt met die broker via MQTT over WebSocket.
//  - ws:   een WebSocket-naar-TCP-brug (tools/ws-bridge.mjs of websockify) op de
//          eigen computer; het apparaat staat in TCP-servermodus.
//
// Zelfde interface als SerialLink: events 'data', 'status', 'error'; write(), close().

import { MqttClient, topicMatches } from './mqtt.js';

const te = new TextEncoder();

export class NetLink extends EventTarget {
  constructor() {
    super();
    this.mode = null;
    this.mqtt = null;
    this.ws = null;
    this.opts = null;
  }

  get connected() {
    if (this.mode === 'mqtt') return !!this.mqtt?.ready;
    if (this.mode === 'ws') return this.ws?.readyState === 1;
    return false;
  }

  get label() {
    if (!this.opts) return '';
    return this.mode === 'mqtt' ? `MQTT ${new URL(this.opts.url).hostname}` : `WS ${new URL(this.opts.url).host}`;
  }

  /**
   * opts voor mqtt: { url, rxTopic, txTopic, username, password }
   * opts voor ws:   { url }
   */
  async open(mode, opts) {
    if (this.connected) await this.close();
    this.mode = mode;
    this.opts = opts;
    try {
      if (mode === 'mqtt') await this.openMqtt(opts);
      else if (mode === 'ws') await this.openWs(opts);
      else throw new Error(`Onbekende netwerkmodus: ${mode}`);
    } catch (err) {
      this.mode = this.opts = null;
      this.ws?.close();
      this.ws = null;
      throw err;
    }
    this.emit('status', { connected: true, label: this.label });
  }

  async openMqtt(opts) {
    if (!opts.rxTopic) throw new Error('Vul het topic in waarop het apparaat publiceert');
    const client = new MqttClient();
    const clientId = `baudscope-${Math.random().toString(36).slice(2, 10)}`;
    await client.connect({ url: opts.url, clientId, username: opts.username, password: opts.password });
    this.mqtt = client;
    client.addEventListener('message', (e) => {
      const { topic, payload } = e.detail;
      if (topicMatches(opts.rxTopic, topic) && payload.length) this.emit('data', payload);
    });
    client.addEventListener('error', (e) => this.emit('error', e.detail));
    client.addEventListener('close', () => { if (this.mqtt === client) this.closed(); });
    client.subscribe(opts.rxTopic);
  }

  openWs(opts) {
    return new Promise((resolve, reject) => {
      let ws;
      try { ws = new WebSocket(opts.url); } catch (err) { reject(err); return; }
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      let open = false;
      ws.onopen = () => { open = true; resolve(); };
      ws.onerror = () => { if (!open) reject(new Error(`Kan ${opts.url} niet bereiken. Draait de brug?`)); };
      ws.onclose = () => { if (open && this.ws === ws) this.closed(); };
      ws.onmessage = (ev) => {
        const bytes = typeof ev.data === 'string' ? te.encode(ev.data) : new Uint8Array(ev.data);
        if (bytes.length) this.emit('data', bytes);
      };
    });
  }

  async write(data) {
    const bytes = typeof data === 'string' ? te.encode(data) : data;
    if (!this.connected) throw new Error('Niet verbonden');
    if (this.mode === 'mqtt') {
      if (!this.opts.txTopic) throw new Error('Geen topic om naar te versturen ingesteld');
      this.mqtt.publish(this.opts.txTopic, bytes);
    } else {
      this.ws.send(bytes);
    }
  }

  async close() {
    const { mqtt, ws } = this;
    this.mqtt = this.ws = null;
    mqtt?.close();
    ws?.close();
    if (mqtt || ws) this.closed();
  }

  closed() {
    if (this.mode === null) return;
    this.mode = null;
    this.mqtt = this.ws = null;
    this.emit('status', { connected: false });
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
}
