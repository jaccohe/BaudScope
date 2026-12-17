// Dunne laag over de Web Serial API (Chrome/Edge desktop, Chrome Android 148+).

export const serialSupported = () => 'serial' in navigator;

export class SerialLink extends EventTarget {
  constructor() {
    super();
    this.port = null;
    this.reader = null;
    this.keepReading = false;
    this.encoder = new TextEncoder();
  }

  get connected() { return !!this.port?.readable; }

  /** Vraagt de gebruiker een poort te kiezen (moet vanuit een klik). */
  async request() {
    this.port = await navigator.serial.requestPort();
    return this.port;
  }

  /** Probeert een eerder toegestane poort zonder prompt opnieuw te gebruiken. */
  async reuseGranted() {
    const ports = await navigator.serial.getPorts();
    this.port = ports[0] ?? null;
    return this.port;
  }

  async open(options) {
    if (!this.port) throw new Error('Geen poort gekozen');
    await this.port.open({
      baudRate: options.baudRate,
      dataBits: options.dataBits ?? 8,
      stopBits: options.stopBits ?? 1,
      parity: options.parity ?? 'none',
      flowControl: options.flowControl ?? 'none',
      bufferSize: 64 * 1024,
    });
    this.dispatchEvent(new CustomEvent('status', { detail: { connected: true, info: this.port.getInfo?.() ?? {} } }));
    this.keepReading = true;
    this.readLoop();
  }

  async readLoop() {
    while (this.port?.readable && this.keepReading) {
      this.reader = this.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          if (value?.length) this.dispatchEvent(new CustomEvent('data', { detail: value }));
        }
      } catch (err) {
        // Niet-fatale fouten (bijv. framing/buffer overrun): doorgaan met een nieuwe reader.
        this.dispatchEvent(new CustomEvent('error', { detail: err }));
      } finally {
        this.reader.releaseLock();
        this.reader = null;
      }
    }
    await this.port?.close().catch(() => {});
    this.dispatchEvent(new CustomEvent('status', { detail: { connected: false } }));
  }

  async write(data) {
    if (!this.port?.writable) throw new Error('Niet verbonden');
    const bytes = typeof data === 'string' ? this.encoder.encode(data) : data;
    const writer = this.port.writable.getWriter();
    try { await writer.write(bytes); } finally { writer.releaseLock(); }
  }

  async setSignals(signals) { await this.port?.setSignals(signals); }

  async close() {
    this.keepReading = false;
    if (this.reader) await this.reader.cancel().catch(() => {});
    else await this.port?.close().catch(() => {});
  }
}
