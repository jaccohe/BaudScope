import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateCode, codeProblem, topicsFor, checkTopics, isPublicBroker, deviceSettings, channelLink, parseChannelLink, CODE_LENGTH,
} from '../app/js/channel.js';

test('kanaalcode is lang, willekeurig en veilig', () => {
  const a = generateCode();
  const b = generateCode();
  assert.equal(a.length, CODE_LENGTH);
  assert.notEqual(a, b);
  assert.match(a, /^[a-hjkmnp-z2-9]+$/);
  assert.equal(codeProblem(a), null);
  assert.ok(codeProblem('kort'));
  assert.ok(codeProblem('aaaaaaaaaaaaaaaaaaaa'));
});

test('topics uit de kanaalcode passen de controle en zijn kort', () => {
  const t = topicsFor(generateCode());
  assert.deepEqual(checkTopics({ rxTopic: t.deviceOut, txTopic: t.deviceIn }), []);
  assert.ok(t.deviceOut.length <= 30);
});

test('zwakke, wildcard- en gelijke topics worden afgekeurd', () => {
  assert.ok(checkTopics({ rxTopic: 'test', txTopic: 'test2' }).length >= 2);
  assert.ok(checkTopics({ rxTopic: 'bs/#', txTopic: 'bs/in' }).some((p) => p.includes('+ of #')));
  const c = generateCode();
  assert.ok(checkTopics({ rxTopic: `x/${c}`, txTopic: `x/${c}` }).some((p) => p.includes('hetzelfde')));
});

test('publieke broker en apparaat-instellingen', () => {
  assert.ok(isPublicBroker('wss://broker.emqx.io:8084/mqtt'));
  assert.ok(!isPublicBroker('wss://mqtt.example.nl/mqtt'));
  const rows = Object.fromEntries(deviceSettings('wss://broker.emqx.io:8084/mqtt', 'abc').map((r) => [r.label, r.value]));
  assert.equal(rows['MQTT-server'], 'broker.emqx.io');
  assert.equal(rows['Poort (target port)'], '1883');
  assert.equal(rows['Publish topic'], 'bs/abc/uit');
  assert.equal(rows['Subscribe topic'], 'bs/abc/in');
});

test('kanaal-link heen en terug', () => {
  const def = 'wss://broker.emqx.io:8084/mqtt';
  const l = channelLink('https://x/BaudScope/', 'abcdefghjkmnpqrs', def, def);
  assert.equal(l, 'https://x/BaudScope/#kanaal=abcdefghjkmnpqrs');
  assert.deepEqual(parseChannelLink(l), { code: 'abcdefghjkmnpqrs', url: '' });
  const own = parseChannelLink(channelLink('https://x/', 'abc', 'wss://eigen/mqtt', def));
  assert.equal(own.url, 'wss://eigen/mqtt');
  assert.equal(parseChannelLink('https://x/#room=a'), null);
});
