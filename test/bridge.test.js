// Integratietest: NetLink (route ws) -> tools/ws-bridge.mjs -> TCP-echoserver.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { NetLink } from '../app/js/net.js';

test('brug zet bytes heen en weer tussen WebSocket en TCP', { skip: typeof WebSocket === 'undefined' }, async () => {
  const echo = net.createServer((s) => s.on('data', (d) => s.write(Buffer.concat([Buffer.from('echo:'), d]))));
  echo.listen(0, '127.0.0.1');
  await once(echo, 'listening');
  const wsPort = 20000 + Math.floor(Math.random() * 20000);
  const bridge = spawn(process.execPath, ['tools/ws-bridge.mjs', `127.0.0.1:${echo.address().port}`, '--port', String(wsPort)]);
  try {
    await new Promise((resolve, reject) => {
      bridge.stdout.on('data', (d) => { if (String(d).includes('luistert')) resolve(); });
      bridge.on('exit', (c) => reject(new Error(`brug stopte (${c})`)));
    });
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
    bridge.kill();
    echo.close();
  }
});
