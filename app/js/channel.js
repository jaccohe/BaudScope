// Kanaal op een (publieke) MQTT-broker: één geheime code waar BaudScope de topics
// en de apparaat-instellingen uit afleidt. Wie de code kent, kan meelezen en naar
// de seriële poort schrijven; de code is dus het enige "slot".

// Kleine letters en cijfers zonder i, l, o (niet te verwarren bij overtikken).
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // 31 tekens
export const CODE_LENGTH = 16; // ~79 bits: niet te raden, en kort genoeg voor de velden van het apparaat

/** Bekende publieke brokers: iedereen kan er verbinden en elk topic lezen. */
export const PUBLIC_BROKERS = {
  'broker.emqx.io': { tcpPort: 1883 },
  'test.mosquitto.org': { tcpPort: 1883 },
  'broker.hivemq.com': { tcpPort: 1883 },
  'public.mqtthq.com': { tcpPort: 1883 },
};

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

export function codeProblem(code) {
  if (!code) return 'Er is geen kanaalcode.';
  if (code.length < CODE_LENGTH) return `De kanaalcode is te kort (${code.length} tekens, minimaal ${CODE_LENGTH}). Druk op Nieuw.`;
  if (!/^[a-z0-9]+$/.test(code)) return 'De kanaalcode mag alleen letters en cijfers bevatten.';
  if (new Set(code).size < 8) return 'De kanaalcode is te voorspelbaar. Druk op Nieuw.';
  return null;
}

/** Topics zoals het apparaat ze ziet: het apparaat publiceert op uit en luistert op in. */
export const topicsFor = (code) => ({ deviceOut: `bs/${code}/uit`, deviceIn: `bs/${code}/in` });

export function brokerHost(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

export const isPublicBroker = (url) => brokerHost(url) in PUBLIC_BROKERS;

/** Heeft het topic een stuk dat lang en willekeurig genoeg is om niet geraden te worden? */
export function topicIsSecret(topic) {
  return topic.split('/').some((seg) => seg.length >= CODE_LENGTH && new Set(seg).size >= 8);
}

/**
 * Controleert de topics voor een verbinding. Geeft een lijst met problemen;
 * bij een publieke broker blokkeert elk probleem de verbinding.
 */
export function checkTopics({ rxTopic, txTopic }) {
  const problems = [];
  if (!rxTopic) problems.push('Er is geen topic om op te ontvangen.');
  if (/[+#]/.test(rxTopic) || /[+#]/.test(txTopic)) {
    problems.push('Topics mogen geen + of # bevatten: daarmee lees je ook berichten van anderen mee.');
  }
  if (rxTopic && rxTopic === txTopic) {
    problems.push('Ontvangen en versturen gebruiken hetzelfde topic: je ziet dan je eigen berichten terug en het apparaat stuurt zijn eigen data terug naar de poort.');
  }
  for (const t of new Set([rxTopic, txTopic])) {
    if (t && !/[+#]/.test(t) && !topicIsSecret(t)) problems.push(`Topic "${t}" is te raden. Gebruik de kanaalcode, of een eigen topic met minstens ${CODE_LENGTH} willekeurige tekens.`);
  }
  return problems;
}

/** De instellingen die je letterlijk in Vircom (MQTT Configuration) overneemt. */
export function deviceSettings(url, code) {
  const host = brokerHost(url);
  const known = PUBLIC_BROKERS[host];
  const { deviceOut, deviceIn } = topicsFor(code);
  return [
    { label: 'MQTT-server', value: host || '—' },
    { label: 'Poort (target port)', value: String(known?.tcpPort ?? 1883), note: known ? '' : 'de gewone MQTT-poort van je broker, niet de WebSocket-poort' },
    { label: 'MQTT ID', value: `bs-${code}-dev` },
    { label: 'Gebruiker / wachtwoord', value: '', note: known ? 'leeg laten' : 'zoals je broker vraagt' },
    { label: 'Publish topic', value: deviceOut },
    { label: 'Subscribe topic', value: deviceIn },
    { label: 'QoS (subscribe en publish)', value: '0' },
    { label: 'Save publish / retain', value: 'uit', note: 'anders blijft je laatste data op de broker staan' },
  ];
}

/** Link waarmee een ander toestel hetzelfde kanaal opent. Alles staat na #, dus het gaat nooit naar een server. */
export function channelLink(base, code, url, defaultUrl) {
  const params = new URLSearchParams({ kanaal: code });
  if (url && url !== defaultUrl) params.set('broker', url);
  return `${base}#${params}`;
}

export function parseChannelLink(text) {
  try {
    const params = new URLSearchParams(new URL(text).hash.slice(1));
    const code = normalizeCode(params.get('kanaal'));
    return code ? { code, url: params.get('broker') || '' } : null;
  } catch {
    return null;
  }
}
