# BaudScope

Seriële terminal als installeerbare web-app (PWA), met een P2P-link tussen netwerken
zonder eigen server en automatische data-extractie. Draait volledig in de browser en
wordt gehost op GitHub Pages.

## Functies

- **Seriële poort** via de [Web Serial API](https://developer.chrome.com/docs/capabilities/serial):
  baud, databits, pariteit en stopbits instelbaar; tekst- en hexweergave, tijdstempels,
  versturen als tekst (met LF/CR/CR+LF) of als bytes (`0x48 0x69`), log opslaan.
- **P2P-link** via [Trystero](https://github.com/dmotz/trystero) (WebRTC, signaling over
  publieke Nostr-relays), te openen via de knop **P2P** rechtsboven. Het toestel met
  de poort opent een kamer; een ander toestel,
  ook op een ander netwerk, opent dezelfde kamer en ziet de data live. Terugsturen naar
  de poort mag pas als de host *Peers mogen naar mijn poort schrijven* aanzet.
  Een wachtwoord beschermt de kamer; *Willekeurig* maakt een kamernaam en een sterk
  wachtwoord. Delen kan via *Link delen* of via een **QR-code**: de host toont de code,
  het andere toestel scant hem met *Scan QR* (of opent de link en drukt op *Kamer openen*).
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

## Ontwikkelen

```sh
npm test          # parser-tests (Node 22+)
npm start         # lokaal serveren op http://localhost:8080
```

Geen build-stap: de app staat in `app/` als gewone ES-modules.

```
app/
  index.html, styles.css, manifest.webmanifest, sw.js
  js/app.js      UI en koppeling
  js/serial.js   Web Serial
  js/p2p.js      Trystero-kamer (acties rx, tx, meta)
  js/parser.js   regel-parser en datastore
  js/qr.js       QR-code tonen en scannen
  vendor/        qrcode-generator (MIT), jsQR (Apache-2.0)
test/            node:test
```

## Publiceren

Pages-bron is **GitHub Actions**. Elke push naar `main` draait de tests en zet `app/`
op `https://jaccohe.github.io/BaudScope/` (`.github/workflows/pages.yml`).
Het tijdelijke adres `/app/` stuurt door naar het hoofdadres (`pages/`).
