# BaudScope

Seriële terminal als installeerbare web-app (PWA), met een P2P-link tussen netwerken
zonder eigen server en automatische data-extractie. Draait volledig in de browser en
wordt gehost op GitHub Pages.

## Functies

- **Seriële poort** via de [Web Serial API](https://developer.chrome.com/docs/capabilities/serial):
  baud, databits, pariteit en stopbits instelbaar; tekst- en hexweergave, tijdstempels,
  versturen als tekst (met LF/CR/CR+LF) of als bytes (`0x48 0x69`), log opslaan.
- **Netwerkbron** naast de seriële poort, voor seriële apparaatservers zoals de
  Waveshare RS232/485/422 TO POE ETH (B). Kies *Verbinden via: Netwerk*. Zie
  [Netwerkbron](#netwerkbron-waveshare).
- **P2P-link** via [Trystero](https://github.com/dmotz/trystero) (WebRTC, signaling over
  publieke Nostr-relays), te openen via de knop **P2P** rechtsboven. Het toestel met
  de poort opent een kamer; een ander toestel,
  ook op een ander netwerk, opent dezelfde kamer, ziet de data live en kan terugsturen.
  Een wachtwoord versleutelt de kamer. Delen kan via *Link delen* of via een
  **QR-code**: de host toont de code, het andere toestel scant hem met *Scan QR*
  (of met de gewone camera-app) en komt meteen in de kamer. Kamer en wachtwoord
  staan in het `#`-deel van de URL, dat nooit naar een server gaat.
- **Data-extractie** uit de stroom: JSON-regels, NMEA 0183 (GPS: GGA/RMC met checksum),
  `sleutel=waarde` / `sleutel: waarde` en regels met alleen getallen. Per veld laatste
  waarde, min, max en aantal; export als CSV.
- **Service worker**: app installeerbaar op het startscherm en offline te openen.

## Browserondersteuning

| Platform | Ondersteuning |
| --- | --- |
| Chrome / Edge op Windows, macOS, Linux, ChromeOS | volledig |
| Chrome op Android 148+ | volledig (USB-OTG) |
| Firefox, Safari, iOS | geen Web Serial; wel een kamer openen om mee te kijken |

### Achtergrond

Een service worker kan zelf geen seriële poort of WebRTC-verbinding openhouden; die
API's bestaan daar niet. De verbinding leeft in de geopende pagina. Op Android pauzeert
het systeem een tabblad dat lang op de achtergrond staat. Zet daarom *Scherm aan houden*
aan als de link lang moet blijven lopen. Voor echt achtergrondgebruik met een gesloten
scherm is later een dunne native schil (Android foreground service) nodig.

## Netwerkbron (Waveshare)

Een browser kan geen ruwe TCP-verbinding openen, en de Waveshare RS232/485/422 TO POE
ETH (B) spreekt geen WebSocket. BaudScope kan het apparaat daarom op twee manieren
bereiken. Configureer het apparaat met **Vircom** of via zijn webpagina (`http://<ip>`).

### 1. MQTT via een broker (aanbevolen, werkt ook op telefoon en buiten de deur)

Het apparaat heeft een MQTT-gateway: wat er op de seriële poort binnenkomt, publiceert
het ongewijzigd op een *publish-topic*, en wat het op zijn *subscribe-topic* ontvangt,
stuurt het de seriële poort uit. BaudScope praat met dezelfde broker via MQTT over
WebSocket (`wss://`). Het apparaat praat gewone MQTT (geen TLS).

BaudScope maakt zelf een geheime **kanaalcode** (16 willekeurige tekens) en leidt daar
de topics uit af (`bs/<code>/uit` en `bs/<code>/in`). Onder *Instellingen voor het
apparaat* staan alle waarden die je letterlijk in Vircom (*MQTT Configuration*)
overneemt, met kopieerknoppen: broker `broker.emqx.io`, poort `1883`, MQTT ID,
publish- en subscribe-topic, QoS 0 en *Save publish* uit. Download de instellingen
naar het apparaat en herstart het. Met **Delen** zet je het kanaal via een link of
QR-code over naar een ander toestel, zonder de code over te tikken.

Op een publieke broker weigert BaudScope te verbinden als het kanaal niet veilig is:
een te korte of voorspelbare code, een topic zonder geheim deel, `+`/`#`-wildcards, of
hetzelfde topic voor ontvangen en versturen. Komt er 30 seconden na verbinden niets
binnen, dan toont BaudScope wat je op het apparaat kunt controleren.

Wat niet te beveiligen valt, en wat BaudScope daarom in de app ook zegt:

- Wie de kanaalcode kent, kan je data lezen én naar de seriële poort schrijven.
- Het apparaat spreekt geen TLS. De data gaat onversleuteld van het apparaat naar de
  broker, dus wie dat verkeer kan zien, kan meelezen en ook de code zien.
- Sluit via een publieke broker niets aan dat schade kan doen als een vreemde er
  commando's naar stuurt. Gebruik daarvoor een eigen broker in je eigen netwerk of VPN
  (bijv. Mosquitto met een WebSocket-listener achter TLS, met wachtwoord), of de
  WebSocket-brug hieronder. Een broker die alleen TLS spreekt (zoals HiveMQ Cloud) werkt
  niet, omdat het apparaat geen TLS heeft.

### 2. WebSocket-brug op je eigen computer (lokaal netwerk)

Zet het apparaat in **TCP-servermodus** (noteer IP en poort, vaak `4196`) en start op
een computer in hetzelfde netwerk de brug, die alleen Node 18+ nodig heeft:

```sh
node tools/ws-bridge.mjs 192.168.1.200:4196
```

In BaudScope: *Route: WebSocket-brug*, adres `ws://localhost:8765`. De brug luistert
alleen op `127.0.0.1` en accepteert alleen pagina's van `jaccohe.github.io` en
localhost (`--port`, `--host` en `--origin` passen dat aan). `websockify 8765 <ip>:<poort>`
werkt ook. Chrome kan eenmalig toestemming vragen voor toegang tot het lokale netwerk.
Een `ws://`-adres op een ander toestel kan niet: de app draait op https en de browser
blokkeert dan onbeveiligde verbindingen. Gebruik daarvoor MQTT.

## Ontwikkelen

```sh
npm test          # parser-, MQTT- en brugtests (Node 22+)
npm start         # lokaal serveren op http://localhost:8080
```

Geen build-stap: de app staat in `app/` als gewone ES-modules.

```
app/
  index.html, styles.css, manifest.webmanifest, sw.js
  js/app.js      UI en koppeling
  js/serial.js   Web Serial
  js/net.js      netwerkbron (MQTT of WebSocket-brug)
  js/mqtt.js     kleine MQTT 3.1.1-client over WebSocket
  js/channel.js  kanaalcode, topics, controles en apparaat-instellingen
  js/p2p.js      Trystero-kamer (acties rx, tx, meta)
  js/parser.js   regel-parser en datastore
  js/qr.js       QR-code tonen en scannen
  vendor/        qrcode-generator (MIT), jsQR (Apache-2.0)
tools/ws-bridge.mjs  WebSocket-naar-TCP-brug zonder dependencies
test/            node:test
```

## Publiceren

Pages-bron is **GitHub Actions**. Elke push naar `main` draait de tests en zet `app/`
op `https://jaccohe.github.io/BaudScope/` (`.github/workflows/pages.yml`).
Het tijdelijke adres `/app/` stuurt door naar het hoofdadres (`pages/`).
