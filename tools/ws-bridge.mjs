#!/usr/bin/env node
// WebSocket-naar-TCP-brug voor BaudScope, zonder dependencies (Node 18+).
//
// Een browser kan geen ruwe TCP-verbinding openen. Deze brug draait op je eigen
// computer, luistert op ws://localhost:<poort> en zet elke WebSocket-verbinding
// door naar een seriële apparaatserver in TCP-servermodus, zoals de Waveshare
// RS232/485/422 TO POE ETH (B).
//
//   node tools/ws-bridge.mjs 192.168.1.200:4196
//   node tools/ws-bridge.mjs 192.168.1.200:4196 --port 8765 --origin https://jaccohe.github.io
//
// Daarna in BaudScope: Bron = Netwerk, Route = WebSocket-brug, URL ws://localhost:8765.
//
// Standaard luistert de brug alleen op 127.0.0.1 en accepteert hij alleen pagina's
// van jaccohe.github.io en localhost, zodat een willekeurige website je apparaat
// niet kan bereiken.

import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return def;
  const [v] = args.splice(i, 2).slice(1);
  return v;
};
const port = Number(opt('port', 8765));
const host = opt('host', '127.0.0.1');
const origins = (opt('origin', 'https://jaccohe.github.io')).split(',');
const target = args[0];

if (!target || !/^[^:]+:\d+$/.test(target)) {
  console.error('Gebruik: node tools/ws-bridge.mjs <ip-apparaat>:<tcp-poort> [--port 8765] [--host 127.0.0.1] [--origin https://...]');
  process.exit(1);
}
const [targetHost, targetPort] = [target.split(':')[0], Number(target.split(':')[1])];

const originAllowed = (o) => !o || origins.includes(o) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);

// ---------- WebSocket-frames (RFC 6455) ----------

function frame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, payload]);
}

/** Leest complete frames uit buf; geeft { frames, rest }. */
function readFrames(buf) {
  const frames = [];
  let off = 0;
  while (buf.length - off >= 2) {
    const b0 = buf[off];
    const b1 = buf[off + 1];
    let len = b1 & 0x7f;
    let p = off + 2;
    if (len === 126) { if (buf.length < p + 2) break; len = buf.readUInt16BE(p); p += 2; }
    else if (len === 127) { if (buf.length < p + 8) break; len = Number(buf.readBigUInt64BE(p)); p += 8; }
    const masked = !!(b1 & 0x80);
    const mask = masked ? buf.subarray(p, p + 4) : null;
    if (masked) p += 4;
    if (buf.length < p + len) break;
    const payload = Buffer.from(buf.subarray(p, p + len));
    if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    frames.push({ fin: !!(b0 & 0x80), opcode: b0 & 0x0f, payload });
    off = p + len;
  }
  return { frames, rest: buf.subarray(off) };
}

// ---------- Server ----------

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(`BaudScope-brug: ws://${req.headers.host} -> ${target}\n`);
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || req.headers.upgrade?.toLowerCase() !== 'websocket') { socket.destroy(); return; }
  if (!originAllowed(req.headers.origin)) {
    console.warn(`Geweigerd: origin ${req.headers.origin}`);
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    return;
  }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  const protos = (req.headers['sec-websocket-protocol'] || '').split(',').map((s) => s.trim());
  const proto = protos.includes('binary') ? 'Sec-WebSocket-Protocol: binary\r\n' : '';
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n${proto}\r\n`);
  socket.setNoDelay(true);

  const who = `${req.socket.remoteAddress} (${req.headers.origin ?? 'geen origin'})`;
  console.log(`Verbonden: ${who} -> ${target}`);
  const tcp = net.connect(targetPort, targetHost);
  tcp.setNoDelay(true);
  let buf = Buffer.alloc(0);
  let closed = false;
  const shutdown = (why) => {
    if (closed) return;
    closed = true;
    console.log(`Gesloten: ${who}${why ? ` (${why})` : ''}`);
    try { socket.end(frame(0x8, Buffer.alloc(0))); } catch { /* al dicht */ }
    tcp.destroy();
  };

  tcp.on('data', (d) => { if (!closed) socket.write(frame(0x2, d)); });
  tcp.on('error', (err) => shutdown(`apparaat: ${err.message}`));
  tcp.on('close', () => shutdown('apparaat sloot de verbinding'));

  socket.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    const { frames, rest } = readFrames(buf);
    buf = Buffer.from(rest);
    for (const f of frames) {
      if (f.opcode === 0x8) { shutdown(); return; }
      if (f.opcode === 0x9) socket.write(frame(0xa, f.payload));
      else if (f.opcode <= 0x2 && f.payload.length) tcp.write(f.payload);
    }
  });
  socket.on('error', () => shutdown());
  socket.on('close', () => shutdown());
});

server.listen(port, host, () => {
  console.log(`BaudScope-brug luistert op ws://${host === '0.0.0.0' ? 'localhost' : host}:${port} -> ${target}`);
  console.log(`Toegestane pagina's: ${origins.join(', ')} en localhost`);
});
