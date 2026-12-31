// Bilanz: Chips minus alles, was jemand am Tisch bekommen hat, auch für die, die schon gegangen sind
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Poker from '../src/poker.js';
import * as Raum from '../src/raum.js';

let uhr = 1_800_000_000_000;
const lobby = (n, einstellungen) => {
  const raum = Raum.neuerRaum('ABCDEF', uhr);
  for (let i = 1; i <= n; i++) Raum.beitreten(raum, { name: `S${i}` }, uhr);
  if (einstellungen) Raum.einstellen(raum, 1, einstellungen);
  return raum;
};
const warte = (raum) => { uhr = raum.frist.um; Raum.erledige(raum, uhr); };
const amZug = (raum) => raum.runde.spieler[raum.runde.dran].id;
const tu = (raum, art, betrag) => Raum.aktion(raum, amZug(raum), { art, betrag, zug: raum.runde.zug }, uhr);
const mit = (raum) => tu(raum, Poker.moeglich(raum.runde, amZug(raum)).check ? 'check' : 'call');
const sicht = (raum) => Raum.sichtFuer(raum, raum.spieler[0].id, uhr);
const stand = (raum, name) => { const { bilanz, kaeufe } = sicht(raum).spieler.find((s) => s.name === name); return [bilanz, kaeufe]; };
const summe = (raum) => { const s = sicht(raum); return [...s.spieler, ...s.gegangen].reduce((n, x) => n + x.bilanz, 0); };
// Alle All-in, bis jemand pleite ist (bei geteiltem Pot noch einmal)
function bisPleite(raum) {
  do {
    if (raum.runde.ergebnis) warte(raum);
    while (!raum.runde.ergebnis) if (raum.runde.offen) warte(raum); else { const m = Poker.moeglich(raum.runde, amZug(raum)); if (m.max) tu(raum, 'raise', m.max); else mit(raum); }
  } while (raum.spieler.every((s) => s.chips));
  return raum.spieler.find((s) => !s.chips);
}

test('Nachkaufen macht keinen Verlust wett, Gehen auch nicht', () => {
  let raum, verlierer;
  do { raum = lobby(2); Raum.starten(raum, 1, uhr); verlierer = bisPleite(raum); } while (raum.nummer > 1);   // ohne geteilten Pot davor
  const frisch = sicht(lobby(2));
  assert.deepEqual([frisch.gespielt, frisch.groessterPot, frisch.spieler.map((s) => s.bilanz)], [0, null, [0, 0]]);
  const sieger = raum.spieler.find((s) => s !== verlierer);
  assert.deepEqual([stand(raum, verlierer.name), stand(raum, sieger.name)], [[-1000, 0], [1000, 0]]);
  const { groessterPot } = sicht(raum);
  assert.deepEqual([groessterPot.betrag, groessterPot.namen], [2000, [sieger.name]]);
  assert.ok(groessterPot.hand);
  Raum.nachkaufen(raum, verlierer.id, uhr);
  assert.deepEqual(stand(raum, verlierer.name), [-1000, 1]);

  // Geht und kommt mit demselben Namen wieder: neuer Platz bei 0, der alte Verlust bleibt stehen
  Raum.verlassen(raum, verlierer.id, uhr);
  assert.deepEqual(sicht(raum).gegangen, [{ name: verlierer.name, bilanz: -1000, kaeufe: 1 }]);
  const neu = Raum.beitreten(raum, { name: verlierer.name }, uhr);
  assert.deepEqual(stand(raum, neu.name), [0, 0]);
  while (!raum.runde || raum.runde.ergebnis) warte(raum);
  const einsatz = raum.runde.spieler.find((s) => s.id === neu.id).gesamt;
  Raum.verlassen(raum, neu.id, uhr);   // mitten in der Runde: Der Blind ist verloren
  assert.deepEqual(sicht(raum).gegangen, [{ name: neu.name, bilanz: -1000 - einsatz, kaeufe: 1 }]);
  assert.ok(einsatz > 0);
  assert.equal(summe(raum), 0);
});

test('Neue Startchips vor dem Start sind kein Gewinn, danach zählen sie nur beim Nachkaufen', () => {
  const raum = lobby(2, { startchips: 500, klein: 5, gross: 10 });
  assert.deepEqual([stand(raum, 'S1'), stand(raum, 'S2')], [[0, 0], [0, 0]]);
  Raum.starten(raum, 1, uhr);
  const verlierer = bisPleite(raum);
  Raum.einstellen(raum, raum.host, { startchips: 3000, klein: 5, gross: 10 }, uhr);
  Raum.nachkaufen(raum, verlierer.id, uhr);
  assert.equal(verlierer.chips, 3000);
  assert.deepEqual(stand(raum, verlierer.name), [-500, 1]);
});

test('Lange Abende mit Bots, Kommen und Gehen: Alle Bilanzen zusammen ergeben immer 0', () => {
  const w = (n) => Math.floor(Math.random() * n);
  let runden = 0, gegangen = 0, kaeufe = 0;
  for (let lauf = 0; lauf < 40; lauf++) {
    const raum = lobby(2 + w(4), { startchips: 40 + w(400), klein: 5, gross: 10 });
    for (let i = w(4); i > 0; i--) Raum.botDazu(raum, 1, uhr);
    Raum.starten(raum, 1, uhr);
    let groesster = 0;
    for (let i = 0; i < 300 && raum.frist; i++) {
      Object.assign(raum, JSON.parse(JSON.stringify(raum)));   // so, wie der Stand gespeichert wird
      const r = raum.runde, laeuft = r && !r.ergebnis, vorher = new Map(sicht(raum).spieler.map((s) => [s.id, s.bilanz]));
      if (!laeuft) {
        assert.equal(summe(raum), 0);
        if (r) assert.equal(sicht(raum).groessterPot.betrag, groesster = Math.max(groesster, Poker.potGesamt(r)));
        for (const s of raum.spieler) if (!s.bot && !s.chips) Raum.nachkaufen(raum, s.id, uhr);
        if (!w(12)) Raum.einstellen(raum, raum.host, { startchips: 40 + w(400), klein: 5, gross: 10 }, uhr);
      }
      for (const s of raum.spieler) if (s.aussetzen) Raum.weiterspielen(raum, s.id, uhr);
      if (!w(40) && raum.spieler.filter((s) => !s.bot).length > 1) Raum.verlassen(raum, raum.spieler[w(raum.spieler.length)].id, uhr);
      else if (!w(30) && raum.spieler.length < 8) { if (w(2)) Raum.beitreten(raum, { name: `Neu${w(3)}` }, uhr); else Raum.botDazu(raum, raum.host, uhr); }
      else if (raum.frist?.art === 'zug') { const m = Poker.moeglich(raum.runde, amZug(raum)), x = w(10); if (x < 2) tu(raum, 'fold'); else if (x < 4 && m.max) tu(raum, 'raise', w(3) ? m.min : m.max); else mit(raum); }
      else if (raum.frist) warte(raum);
      // Solange die Runde läuft, bewegt sich keine Bilanz
      if (laeuft && !raum.runde.ergebnis) for (const s of sicht(raum).spieler) if (vorher.has(s.id)) assert.equal(s.bilanz, vorher.get(s.id));
    }
    runden += sicht(raum).gespielt; gegangen += raum.gegangen.length; kaeufe += raum.spieler.reduce((n, s) => n + s.kaeufe, 0);
  }
  assert.ok(runden > 300 && gegangen > 40 && kaeufe > 40, `zu wenig geprüft: ${runden}, ${gegangen}, ${kaeufe}`);
});

test('Lobbys, die beim Umstieg schon laufen, zählen ab dann', () => {
  const raum = lobby(3);
  Raum.starten(raum, 1, uhr);
  mit(raum);
  for (const x of ['gegangen', 'groessterPot', 'spielzeit', 'rundeSeit', 'sieger']) delete raum[x];
  raum.einstellungen = { startchips: 1000, klein: 5, gross: 10 };
  delete raum.zeiten.stufe; delete raum.zeiten.zeigen;
  for (const s of raum.spieler) { delete s.bekommen; delete s.kaeufe; }
  Raum.ergaenze(raum);
  assert.deepEqual(sicht(raum).spieler.map((s) => [s.bilanz, s.kaeufe]), [[0, 0], [0, 0], [0, 0]]);
  while (!raum.runde.ergebnis) mit(raum);
  assert.equal(summe(raum), 0);
  assert.equal(sicht(raum).groessterPot.betrag, 30);
  assert.doesNotMatch(JSON.stringify(raum), /NaN/);
  Raum.einstellen(raum, 1, { startchips: 1000, klein: 5, gross: 10, steigen: true }, uhr);
  assert.equal(sicht(raum).blinds.naechste.rest, 600_000);
  warte(raum);
  assert.equal(raum.runde.gross, 10);
});
