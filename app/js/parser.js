// Haalt bruikbare data uit tekstregels van de seriële stroom.
// Puur en zonder DOM, zodat het ook in Node getest kan worden.

/** Splitst binnenkomende tekst in hele regels; houdt een onvolledige rest vast. */
export class LineSplitter {
  constructor() { this.rest = ''; }
  push(text) {
    const parts = (this.rest + text).split(/\r\n|\n|\r/);
    this.rest = parts.pop();
    return parts;
  }
}

const NUM = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;
const toValue = (s) => (NUM.test(s) ? Number(s) : s);

/** Controleert de NMEA-checksum (*hh) als die aanwezig is. */
export function nmeaChecksumOk(line) {
  const star = line.lastIndexOf('*');
  if (star < 0) return true;
  let sum = 0;
  for (let i = 1; i < star; i++) sum ^= line.charCodeAt(i);
  return sum === parseInt(line.slice(star + 1, star + 3), 16);
}

function nmeaCoord(value, hemi) {
  if (!value) return null;
  const dot = value.indexOf('.');
  const degLen = (dot < 0 ? value.length : dot) - 2;
  const deg = Number(value.slice(0, degLen));
  const min = Number(value.slice(degLen));
  const out = deg + min / 60;
  return Math.round((hemi === 'S' || hemi === 'W' ? -out : out) * 1e6) / 1e6;
}

function parseNmea(line) {
  if (!nmeaChecksumOk(line)) return null;
  const body = line.slice(1, line.includes('*') ? line.lastIndexOf('*') : undefined);
  const f = body.split(',');
  const type = f[0].slice(2); // GPGGA -> GGA
  const values = {};
  if (type === 'GGA') {
    values.lat = nmeaCoord(f[2], f[3]);
    values.lon = nmeaCoord(f[4], f[5]);
    values.fix = Number(f[6]);
    values.sats = Number(f[7]);
    values.alt = f[9] === '' ? null : Number(f[9]);
  } else if (type === 'RMC') {
    values.valid = f[2] === 'A';
    values.lat = nmeaCoord(f[3], f[4]);
    values.lon = nmeaCoord(f[5], f[6]);
    values.speed_kn = f[7] === '' ? null : Number(f[7]);
  } else {
    f.slice(1).forEach((v, i) => { values[`f${i + 1}`] = toValue(v); });
  }
  return { format: 'nmea', type: f[0], values };
}

/**
 * Herkent een regel en geeft { format, type?, values } terug, of null.
 * Ondersteund: JSON-objecten, NMEA 0183, key=value / key: value paren
 * en kale (komma-, puntkomma-, tab- of spatie-gescheiden) getallen.
 */
export function parseLine(raw) {
  const line = raw.trim();
  if (!line) return null;

  if (line.startsWith('{') && line.endsWith('}')) {
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) return { format: 'json', values: flatten(obj) };
    } catch { /* geen JSON */ }
  }

  if (/^[$!][A-Z]{2}[A-Z0-9]{2,4},/.test(line)) return parseNmea(line);

  const pairs = [...line.matchAll(/([A-Za-z_][\w.\-]*)\s*[=:]\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|"[^"]*"|[^\s,;]+)/g)];
  if (pairs.length) {
    const values = {};
    for (const [, k, v] of pairs) values[k] = v.startsWith('"') ? v.slice(1, -1) : toValue(v);
    return { format: 'kv', values };
  }

  const cells = line.split(/[,;\t ]+/).filter(Boolean);
  if (cells.length && cells.every((c) => NUM.test(c))) {
    const values = {};
    cells.forEach((c, i) => { values[`ch${i + 1}`] = Number(c); });
    return { format: 'csv', values };
  }
  return null;
}

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

/**
 * Eén CSV-cel. Tekst uit de seriële poort of van een peer die begint met = + - @ (of tab/CR)
 * zou Excel/LibreOffice als formule uitvoeren; zet er dan een ' voor. Getallen blijven getallen.
 */
export function csvCell(c) {
  let s = String(c ?? '');
  if (typeof c !== 'number' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** Houdt per veld de laatste waarde en eenvoudige statistiek bij. */
export class DataStore {
  constructor() { this.fields = new Map(); }
  add(parsed, time = Date.now()) {
    if (!parsed) return;
    const prefix = parsed.type ? `${parsed.type}.` : '';
    for (const [k, v] of Object.entries(parsed.values)) {
      const name = prefix + k;
      let f = this.fields.get(name);
      if (!f) { f = { name, count: 0, last: null, min: null, max: null, time: 0 }; this.fields.set(name, f); }
      f.count++; f.last = v; f.time = time;
      if (typeof v === 'number' && Number.isFinite(v)) {
        f.min = f.min === null ? v : Math.min(f.min, v);
        f.max = f.max === null ? v : Math.max(f.max, v);
      }
    }
  }
  toCsv() {
    const rows = [['veld', 'laatste', 'min', 'max', 'aantal']];
    for (const f of this.fields.values()) rows.push([f.name, f.last, f.min ?? '', f.max ?? '', f.count]);
    return rows.map((r) => r.map(csvCell).join(',')).join('\n');
  }
  clear() { this.fields.clear(); }
}
