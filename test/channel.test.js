import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateCode, topicsFor, checkTopics, isPublicBroker, brokerProblems, deviceSettings, CODE_LENGTH,
} from '../app/js/channel.js';

test('kanaalcode is lang en willekeurig', () => {
  const a = generateCode();
  assert.equal(a.length, CODE_LENGTH);
  assert.notEqual(a, generateCode());
  assert.match(a, /^[a-hjkmnp-z2-9]+$/);
});

test('topics uit de kanaalcode passen de controle en zijn kort', () => {
  const t = topicsFor(generateCode());
  assert.deepEqual(checkTopics({ rxTopic: t.deviceOut, txTopic: t.deviceIn }), []);
  assert.ok(t.deviceOut.length <= 30);
});

test('wildcard-, lege en gelijke topics worden afgekeurd', () => {
  assert.ok(checkTopics({ rxTopic: 'bs/#', txTopic: 'bs/in' }).some((p) => p.includes('+ of #')));
  assert.ok(checkTopics({ rxTopic: 'a', txTopic: 'a' }).some((p) => p.includes('hetzelfde')));
  assert.ok(checkTopics({ rxTopic: 'a', txTopic: '' }).length);
});

test('publieke brokers worden altijd geweigerd', () => {
  for (const url of ['wss://broker.emqx.io:8084/mqtt', 'wss://test.mosquitto.org:8081', 'wss://broker.hivemq.com:8884/mqtt']) {
    assert.ok(isPublicBroker(url));
    assert.ok(brokerProblems({ url, username: 'u', password: 'p' }).some((p) => p.includes('publieke broker')));
  }
  assert.ok(!isPublicBroker('wss://mqtt.thuis.nl/mqtt'));
});

test('eigen broker: wss en login verplicht', () => {
  assert.deepEqual(brokerProblems({ url: 'wss://mqtt.thuis.nl:8884/mqtt', username: 'u', password: 'p' }), []);
  assert.deepEqual(brokerProblems({ url: 'ws://localhost:9001/mqtt', username: 'u', password: 'p' }), []);
  assert.ok(brokerProblems({ url: 'ws://192.168.1.5:9001/mqtt', username: 'u', password: 'p' }).some((p) => p.includes('wss://')));
  assert.ok(brokerProblems({ url: 'wss://mqtt.thuis.nl/mqtt', username: '', password: '' }).some((p) => p.includes('gebruikersnaam')));
  assert.ok(brokerProblems({ url: '', username: 'u', password: 'p' }).length);
});

test('apparaat-instellingen', () => {
  const rows = Object.fromEntries(deviceSettings('wss://mqtt.thuis.nl:8884/mqtt', 'abc').map((r) => [r.label, r.value]));
  assert.equal(rows['MQTT-server'], 'mqtt.thuis.nl');
  assert.equal(rows['Poort (target port)'], '1883');
  assert.equal(rows['Publish topic'], 'bs/abc/uit');
  assert.equal(rows['Subscribe topic'], 'bs/abc/in');
});
