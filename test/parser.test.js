import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LineSplitter, parseLine, nmeaChecksumOk, DataStore } from '../app/js/parser.js';

test('LineSplitter houdt onvolledige regels vast', () => {
  const s = new LineSplitter();
  assert.deepEqual(s.push('temp=2'), []);
  assert.deepEqual(s.push('1.5\r\nhum=40\nx'), ['temp=21.5', 'hum=40']);
  assert.equal(s.rest, 'x');
});

test('key=value en key: value', () => {
  assert.deepEqual(parseLine('temp=21.5, hum: 40 state=OK'), { format: 'kv', values: { temp: 21.5, hum: 40, state: 'OK' } });
  assert.deepEqual(parseLine('name="a b"'), { format: 'kv', values: { name: 'a b' } });
});

test('JSON wordt platgeslagen', () => {
  assert.deepEqual(parseLine('{"t":1,"s":{"v":3.3}}'), { format: 'json', values: { t: 1, 's.v': 3.3 } });
});

test('kale getallen worden kanalen', () => {
  assert.deepEqual(parseLine('1.5,2;-3\t4e2'), { format: 'csv', values: { ch1: 1.5, ch2: 2, ch3: -3, ch4: 400 } });
});

test('NMEA GGA met checksum', () => {
  const line = '$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47';
  assert.ok(nmeaChecksumOk(line));
  const r = parseLine(line);
  assert.equal(r.format, 'nmea');
  assert.equal(r.type, 'GPGGA');
  assert.equal(r.values.lat, 48.1173);
  assert.equal(r.values.lon, 11.516667);
  assert.equal(r.values.sats, 8);
  assert.equal(r.values.alt, 545.4);
});

test('NMEA met foute checksum wordt genegeerd', () => {
  assert.equal(parseLine('$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*48'), null);
});

test('onherkenbare tekst geeft null', () => {
  assert.equal(parseLine('Hello world'), null);
  assert.equal(parseLine('   '), null);
});

test('DataStore houdt min/max/laatste bij', () => {
  const d = new DataStore();
  d.add(parseLine('t=3'));
  d.add(parseLine('t=1'));
  d.add(parseLine('t=2'));
  const f = d.fields.get('t');
  assert.deepEqual([f.last, f.min, f.max, f.count], [2, 1, 3, 3]);
  assert.match(d.toCsv(), /"t","2","1","3","3"/);
});

test('CSV-export zet formules uit seriële data onschadelijk', () => {
  const store = new DataStore();
  store.add({ format: 'kv', values: { cmd: '=HYPERLINK("http://x")', neg: -5, at: '@SUM(A1)' } });
  const csv = store.toCsv();
  assert.match(csv, /"'=HYPERLINK\(""http:\/\/x""\)"/);
  assert.match(csv, /"'@SUM\(A1\)"/);
  assert.match(csv, /"neg","-5","-5","-5","1"/);
});
