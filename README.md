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
  de poort drukt op *Kamer openen*: BaudScope maakt een willekeurige kamer met een sterk
  wachtwoord en toont meteen de **QR-code**. Een ander toestel, ook op een ander netwerk,
  scant die met *Scan QR* (of met de camera-app en drukt dan op *Deelnemen*) en ziet de
  data live. Via *Link delen* kan de host dezelfde kamer ook als link sturen; wie die
  opent, drukt op *Deelnemen*. Er zijn geen invulvelden voor kamer of wachtwoord.
  Terugsturen naar de poort mag pas als de host *Peers mogen naar mijn poort schrijven* aanzet.
  Kamer en wachtwoord staan in het `#`-deel van de URL, dat nooit naar een server gaat.
  Trystero staat lokaal in `app/vendor/` (geen CDN), en een Content-Security-Policy staat
  alleen eigen scripts toe.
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

### 1. MQTT via een eigen broker

Het apparaat heeft een MQTT-gateway: wat er op de seriële poort binnenkomt, publiceert
het ongewijzigd op een *publish-topic*, en wat het op zijn *subscribe-topic* ontvangt,
stuurt het de seriële poort uit. BaudScope praat met dezelfde broker via MQTT over
WebSocket.

**Publieke brokers (broker.emqx.io, test.mosquitto.org, HiveMQ enz.) zijn geblokkeerd.**
Daar kan iedereen op `#` abonneren, elk topic zien en dan naar je seriële poort
schrijven; een geheime topicnaam helpt niet. BaudScope verbindt alleen als:

- het adres `wss://` is (alleen een broker op dezelfde computer mag `ws://localhost`),
- het geen bekende publieke broker is,
- er een gebruikersnaam en wachtwoord zijn ingevuld,
- de topics geen `+`/`#` bevatten en ontvangen en versturen verschillen.

Draai dus een eigen broker (bijv. Mosquitto) in je eigen netwerk of VPN, met
`allow_anonymous false`, een account voor het apparaat en een voor BaudScope, en een
ACL die beide accounts alleen `bs/<kanaalcode>/#` geeft. Geef de broker een
WebSocket-listener met een geldig TLS-certificaat voor de browser. Het apparaat zelf
praat gewone MQTT zonder TLS (poort 1883); dat is alleen acceptabel binnen je eigen
netwerk, dus stel die poort niet open naar internet.

BaudScope maakt een kanaalcode en leidt daar de topics uit af (`bs/<code>/uit` en
`bs/<code>/in`). Onder *Instellingen voor het apparaat* staan de waarden die je in Vircom
(*MQTT Configuration*) overneemt, met kopieerknoppen. Download ze naar het apparaat en
herstart het. Komt er 30 seconden na verbinden niets binnen, dan toont BaudScope wat je
kunt controleren.

### 2. WebSocket-brug op je eigen computer (lokaal netwerk)

Zet het apparaat in **TCP-servermodus** (noteer IP en poort, vaak `4196`) en start op
een computer in hetzelfde netwerk de brug, die alleen Node 18+ nodig heeft:

```sh
node tools/ws-bridge.mjs 192.168.1.200:4196
```

In BaudScope: *Route: WebSocket-brug*, adres `ws://localhost:8765`. De brug luistert
alleen op `127.0.0.1` en accepteert alleen pagina's van `jaccohe.github.io` en
localhost; een verbinding zonder Origin (geen browser), ongemaskeerde frames, frames
boven 1 MiB en meer dan 4 verbindingen tegelijk worden geweigerd. `--port` en `--origin`
zijn instelbaar; het adres niet, zodat andere toestellen er nooit bij kunnen. Gebruik
liever deze brug dan websockify, dat die controles standaard niet doet.
Chrome kan eenmalig toestemming vragen voor toegang tot het lokale netwerk.
Een `ws://`-adres op een ander toestel kan niet: de app draait op https en de browser
blokkeert dan onbeveiligde verbindingen. Gebruik daarvoor MQTT met een eigen broker.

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
