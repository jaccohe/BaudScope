// MQTT-kanaal op een EIGEN broker. Publieke brokers zijn bewust niet toegestaan:
// daar kan iedereen op # abonneren, het topic zien en naar de seriële poort schrijven.
// Een eigen broker met gebruikersnaam, wachtwoord en ACL in je eigen netwerk of VPN
// is de enige MQTT-route die BaudScope aanbiedt.

// Kleine letters en cijfers zonder i, l, o (niet te verwarren bij overtikken).
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // 31 tekens
export const CODE_LENGTH = 16;

/** Bekende publieke brokers: iedereen kan er verbinden en alle topics lezen. */
export const PUBLIC_BROKERS = [
  'broker.emqx.io',
  'test.mosquitto.org',
  'broker.hivemq.com',
  'broker.mqttdashboard.com',
  'public.mqtthq.com',
  'mqtt.eclipseprojects.io',
  'test.mqtt.io',
];

export function generateCode(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  let out = '';
  while (out.length < CODE_LENGTH) {
    for (const b of random(CODE_LENGTH * 2)) {
      if (b < 248 && out.length < CODE_LENGTH) out += ALPHABET[b % 31]; // 248 = 8 * 31: geen scheve verdeling
    }
  }
  return out;
}

/** Maakt een getypte code schoon: kleine letters, spaties en streepjes weg. */
export const normalizeCode = (code) => String(code ?? '').toLowerCase().replace(/[\s-]/g, '');

/** Topics zoals het apparaat ze ziet: het apparaat publiceert op uit en luistert op in. */
export const topicsFor = (code) => ({ deviceOut: `bs/${code}/uit`, deviceIn: `bs/${code}/in` });

export function brokerHost(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

export const isPublicBroker = (url) => {
  const host = brokerHost(url);
  return PUBLIC_BROKERS.some((p) => host === p || host.endsWith(`.${p}`));
};

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** Redenen om niet te verbinden met deze broker. Leeg = in orde. */
export function brokerProblems({ url, username, password }) {
  const problems = [];
  let u;
  try { u = new URL(url); } catch { return ['Vul het adres van je eigen broker in, bijv. wss://mqtt.thuis.nl:8884/mqtt.']; }
  if (u.protocol !== 'wss:' && !(u.protocol === 'ws:' && LOCAL.test(u.hostname))) {
    problems.push('Gebruik wss:// (versleuteld). Alleen een broker op deze computer zelf mag ws:// zijn.');
  }
  if (isPublicBroker(url)) {
    problems.push(`${u.hostname} is een publieke broker. Daar kan iedereen alle topics zien en naar je seriële poort schrijven, dus BaudScope verbindt er niet mee. Gebruik een eigen broker.`);
  }
  if (!username || !password) {
    problems.push('Vul gebruikersnaam en wachtwoord in. Een broker zonder login laat iedereen in je netwerk naar de poort schrijven.');
  }
  return problems;
}

/** Controleert de topics. Leeg = in orde. */
export function checkTopics({ rxTopic, txTopic }) {
  const problems = [];
  if (!rxTopic) problems.push('Er is geen topic om op te ontvangen.');
  if (!txTopic) problems.push('Er is geen topic om naar te versturen.');
  if (/[+#]/.test(rxTopic) || /[+#]/.test(txTopic)) {
    problems.push('Topics mogen geen + of # bevatten: daarmee lees je ook berichten van andere apparaten mee.');
  }
  if (rxTopic && rxTopic === txTopic) {
    problems.push('Ontvangen en versturen gebruiken hetzelfde topic: het apparaat stuurt dan zijn eigen data terug naar de poort.');
  }
  return problems;
}

/** De instellingen die je letterlijk in Vircom (MQTT Configuration) overneemt. */
export function deviceSettings(url, code) {
  const { deviceOut, deviceIn } = topicsFor(code);
  return [
    { label: 'MQTT-server', value: brokerHost(url) || '—', note: 'je broker, zoals het apparaat hem in je netwerk bereikt' },
    { label: 'Poort (target port)', value: '1883', note: 'de gewone MQTT-poort van je broker, niet de WebSocket-poort' },
    { label: 'MQTT ID', value: `bs-${code}-dev` },
    { label: 'Gebruiker / wachtwoord', value: '', note: 'een eigen account voor het apparaat, dat via de ACL alleen deze twee topics mag gebruiken' },
    { label: 'Publish topic', value: deviceOut },
    { label: 'Subscribe topic', value: deviceIn },
    { label: 'QoS (subscribe en publish)', value: '0' },
    { label: 'Save publish / retain', value: 'uit', note: 'anders blijft je laatste data op de broker staan' },
  ];
}
