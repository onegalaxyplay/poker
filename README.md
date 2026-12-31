# Poker

Texas Hold'em mit Freunden für https://poker.samuel.tools. Nur Spielchips, keine Konten, 2 bis 8 Spieler je Lobby, freie Plätze können Bots füllen.

Läuft als Cloudflare Worker mit einem Durable Object pro Lobby. Der Server entscheidet alles, jeder Browser bekommt nur die eigenen Karten.

## Aufbau

- `public/` Seite aus reinem HTML, CSS und JavaScript, ohne Bibliotheken und Build
- `src/karten.js` Deck, Mischen, Handbewertung
- `src/poker.js` Ablauf einer Runde, Einsätze, Side Pots
- `src/raum.js` Sitze, Host, Einstellungen, Fristen, Bilanz, steigende Blinds und Turnier. `sichtFuer()` baut als einzige Stelle, was ein Spieler sehen darf
- `src/bot.js` Züge der Bots. Sie bekommen nur `sichtFuer()`, also nicht mehr als ein Mensch auf ihrem Platz
- `src/lobby.js` Durable Object: Verbindungen, Speicher, Wecker
- `src/bremse.js` Zählstelle je IP-Adresse gegen das Durchprobieren von Codes, speichert nichts
- `src/worker.js` Adressen, Umleitung auf https, Origin-Prüfung
- `grafik/` Quellen für Vorschaubild und Symbol

Karten, Poker, Bot und Raum sind reine Funktionen ohne Netzwerk und Uhr. Zeiten stehen oben in `src/raum.js`.

## Lokal

Braucht Node.js ab Version 22.

```bash
npm install
npm start
```

Die Seite liegt dann auf http://localhost:8787. Für einen zweiten Spieler im selben Browser http://127.0.0.1:8787 öffnen, die beiden Adressen haben getrennte Speicher.

## Tests

```bash
npm test
```

`karten`, `poker` und `spiel` prüfen die Regeln und dass keine Nachricht fremde Karten enthält, `bot` die Züge der Bots und dass sie nicht schummeln, `bilanz` Gewinn und Verlust samt Nachkaufen und Gehen, `turnier` steigende Blinds, Turniere und freiwillig gezeigte Karten. `lobby`, `durchlauf` und `bot-server` starten dafür einen eigenen lokalen Server und spielen mit mehreren Clients, auch über einen Neustart mitten in der Runde hinweg.

## Veröffentlichen

```bash
npx wrangler deploy
```

Geht sofort live. Bei Änderungen an `style.css` oder `script.js` die `?v=`-Nummer in `public/index.html` erhöhen.
