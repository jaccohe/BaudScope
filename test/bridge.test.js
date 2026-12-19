// Integratietest: NetLink (route ws) -> tools/ws-bridge.mjs -> TCP-echoserver.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { NetLink } from '../app/js/net.js';

// Node's WebSocket stuurt geen Origin; een browser wel. Doe alsof we de app op localhost zijn.
const NodeWebSocket = globalThis.WebSocket;
class BrowserLikeWebSocket extends NodeWebSocket {
  constructor(url, protocols) { super(url, { protocols, headers: { origin: 'http://localhost:8080' } }); }
}

async function startBridge(targetPort) {
  const wsPort = 20000 + Math.floor(Math.random() * 20000);
  const bridge = spawn(process.execPath, ['tools/ws-bridge.mjs', `127.0.0.1:${targetPort}`, '--port', String(wsPort)]);
  await new Promise((resolve, reject) => {
    bridge.stdout.on('data', (d) => { if (String(d).includes('luistert')) resolve(); });
    bridge.on('exit', (c) => reject(new Error(`brug stopte (${c})`)));
  });
  return { bridge, wsPort };
}

/** Ruwe upgrade-handshake; geeft de socket en de statusregel. */
async function rawUpgrade(wsPort, origin) {
  const sock = net.connect(wsPort, '127.0.0.1');
  await once(sock, 'connect');
  sock.write(`GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n${origin ? `Origin: ${origin}\r\n` : ''}\r\n`);
  const [first] = await once(sock, 'data');
  return { sock, status: String(first).split('\r\n')[0] };
}

test('brug zet bytes heen en weer tussen WebSocket en TCP', { skip: typeof WebSocket === 'undefined' }, async () => {
  const echo = net.createServer((s) => s.on('data', (d) => s.write(Buffer.concat([Buffer.from('echo:'), d]))));
  echo.listen(0, '127.0.0.1');
  await once(echo, 'listening');
  const { bridge, wsPort } = await startBridge(echo.address().port);
  globalThis.WebSocket = BrowserLikeWebSocket;
  try {
    const link = new NetLink();
    const got = [];
    link.addEventListener('data', (e) => got.push(...e.detail));
    await link.open('ws', { url: `ws://127.0.0.1:${wsPort}` });
    assert.ok(link.connected);
    const big = new Uint8Array(70000).fill(0x41); // > 64 KiB: lange frame-lengte
    await link.write('hoi');
    await link.write(big);
    const text = () => new TextDecoder().decode(Uint8Array.from(got));
    const countA = () => (text().match(/A/g) || []).length;
    for (let i = 0; i < 150 && countA() < 70000; i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(text().startsWith('echo:hoi'));
    assert.equal(countA(), 70000);
    const closed = once(link, 'status');
    await link.close();
    assert.equal((await closed)[0].detail.connected, false);
  } finally {
    globalThis.WebSocket = NodeWebSocket;
    bridge.kill();
    echo.close();
  }
});

test('brug weigert vreemde origins, geen origin, ongemaskeerde en te grote frames', async () => {
  const sink = net.createServer((s) => s.on('data', () => {}));
  sink.listen(0, '127.0.0.1');
  await once(sink, 'listening');
  const { bridge, wsPort } = await startBridge(sink.address().port);
  try {
    assert.match((await rawUpgrade(wsPort, null)).status, /403/);
    assert.match((await rawUpgrade(wsPort, 'https://kwaadaardig.example')).status, /403/);

    const a = await rawUpgrade(wsPort, 'https://jaccohe.github.io');
    assert.match(a.status, /101/);
    a.sock.write(Buffer.from([0x82, 0x02, 0x41, 0x42])); // ongemaskeerd
    await once(a.sock, 'close');

    const b = await rawUpgrade(wsPort, 'https://jaccohe.github.io');
    const head = Buffer.alloc(14);
    head[0] = 0x82; head[1] = 0x80 | 127; head.writeBigUInt64BE(2n * 1024n * 1024n, 2); // 2 MiB, gemaskeerd
    b.sock.write(head);
    await once(b.sock, 'close');
  } finally {
    bridge.kill();
    sink.close();
  }
});

test('brug kent geen --host meer', async () => {
  const p = spawn(process.execPath, ['tools/ws-bridge.mjs', '127.0.0.1:1', '--host', '0.0.0.0']);
  const [code] = await once(p, 'exit');
  assert.equal(code, 1);
});
