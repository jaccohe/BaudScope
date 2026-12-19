import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeLength, connectPacket, subscribePacket, publishPacket, PacketReader, parsePublish, topicMatches,
} from '../app/js/mqtt.js';

test('remaining length volgens MQTT-spec', () => {
  assert.deepEqual(encodeLength(0), [0]);
  assert.deepEqual(encodeLength(127), [0x7f]);
  assert.deepEqual(encodeLength(128), [0x80, 0x01]);
  assert.deepEqual(encodeLength(16383), [0xff, 0x7f]);
  assert.deepEqual(encodeLength(2097152), [0x80, 0x80, 0x80, 0x01]);
});

test('CONNECT met clean session en login', () => {
  const p = connectPacket({ clientId: 'a', username: 'u', password: 'p', keepAlive: 30 });
  assert.deepEqual([...p], [0x10, 19, 0, 4, 77, 81, 84, 84, 4, 0xc2, 0, 30, 0, 1, 97, 0, 1, 117, 0, 1, 112]);
  assert.equal(connectPacket({ clientId: 'x' })[9], 0x02);
});

test('SUBSCRIBE en PUBLISH', () => {
  assert.deepEqual([...subscribePacket(1, 'a/b')], [0x82, 8, 0, 1, 0, 3, 97, 47, 98, 0]);
  assert.deepEqual([...publishPacket('t', Uint8Array.of(1, 2))], [0x30, 5, 0, 1, 116, 1, 2]);
});

test('PacketReader knipt gesplitste en samengevoegde frames', () => {
  const r = new PacketReader();
  const pub = publishPacket('dev/tx', 'hallo');
  const both = new Uint8Array([0x20, 2, 0, 0, ...pub]);
  assert.deepEqual(r.push(both.subarray(0, 5)).map((p) => p.type), [2]);
  const rest = r.push(both.subarray(5));
  assert.equal(rest.length, 1);
  const msg = parsePublish(rest[0]);
  assert.equal(msg.topic, 'dev/tx');
  assert.equal(new TextDecoder().decode(msg.payload), 'hallo');
});

test('PUBLISH met QoS 1 heeft een packet-id', () => {
  const [p] = new PacketReader().push(Uint8Array.of(0x32, 7, 0, 1, 116, 0, 9, 65, 66));
  assert.deepEqual({ ...parsePublish(p), payload: [...parsePublish(p).payload] }, { topic: 't', qos: 1, id: 9, retain: false, payload: [65, 66] });
});

test('lange payload (> 127 bytes)', () => {
  const data = new Uint8Array(300).fill(7);
  const [p] = new PacketReader().push(publishPacket('x', data));
  assert.equal(parsePublish(p).payload.length, 300);
});

test('topic-wildcards', () => {
  assert.ok(topicMatches('a/+/c', 'a/b/c'));
  assert.ok(topicMatches('a/#', 'a/b/c'));
  assert.ok(topicMatches('a/b', 'a/b'));
  assert.ok(!topicMatches('a/b', 'a/b/c'));
  assert.ok(!topicMatches('a/+', 'a'));
});
