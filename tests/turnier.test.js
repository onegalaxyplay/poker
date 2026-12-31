// Steigende Blinds, Turnier und freiwillig gezeigte Karten
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Poker from '../src/poker.js';
import * as Raum from '../src/raum.js';

const MINUTE = 60_000;
let uhr = 1_800_000_000_000;
function lobby(menschen, bots = 0, einstellungen = {}) {
  const raum = Raum.neuerRaum('ABCDEF', uhr);
  for (let i = 1; i <= menschen; i++) Raum.beitreten(raum, { name: `S${i}` }, uhr);
  for (let i = 0; i < bots; i++) Raum.botDazu(raum, 1, uhr);
  Raum.einstellen(raum, 1, { startchips: 1000, klein: 5, gross: 10, ...einstellungen }, uhr);
  return raum;
}
const TURNIER = { steigen: true, turnier: true };
const sicht = (raum, id = raum.spieler.find((s) => !s.bot)?.id) => Raum.sichtFuer(raum, id, uhr);
const warte = (raum) => { uhr = raum.frist.um; Raum.erledige(raum, uhr); };
const amZug = (raum) => raum.runde.spieler[raum.runde.dran].id;
const tu = (raum, art, betrag) => Raum.aktion(raum, amZug(raum), { art, betrag, zug: raum.runde.zug }, uhr);
const mit = (raum) => tu(raum, Poker.moeglich(raum.runde, amZug(raum)).check ? 'check' : 'call');
const allin = (raum) => { const m = Poker.moeglich(raum.runde, amZug(raum)); if (m.max) tu(raum, 'raise', m.max); else mit(raum); };
const spieleZuEnde = (raum, zug = mit) => { while (!raum.runde.ergebnis) if (raum.frist.art === 'zug') zug(raum); else warte(raum); };
const summe = (raum) => { const s = sicht(raum); return [...s.spieler, ...s.gegangen].reduce((n, x) => n + x.bilanz, 0); };

test('Blinds steigen alle 10 Minuten, immer erst zur nächsten Runde', () => {
  const raum = lobby(3, 0, { startchips: 100_000, steigen: true });
  Raum.starten(raum, 1, uhr);
  assert.deepEqual(sicht(raum).blinds, { klein: 5, gross: 10, naechste: { klein: 10, gross: 20, rest: 10 * MINUTE }, laeuft: true });
  const gesehen = [];
  for (let n = 0; n < 9; n++) {
    gesehen.push(raum.runde.gross);
    uhr += 10 * MINUTE - 8000;
    const { blinds } = sicht(raum);
    if (n) assert.equal(blinds.gross, raum.runde.gross);
    spieleZuEnde(raum, (r) => tu(r, 'fold'));
    uhr += 8000;
    Raum.erledige(raum, uhr);
  }
  assert.deepEqual(gesehen, [10, 20, 30, 40, 60, 80, 120, 160, 240]);
  // Stufe mitten in der Runde erreicht: Es gelten noch die alten Blinds, die neuen sind angekündigt
  const { gross } = raum.runde;
  uhr += 11 * MINUTE;
  assert.deepEqual([sicht(raum).blinds.gross, sicht(raum).blinds.naechste.rest], [gross, 0]);
  assert.ok(sicht(raum).blinds.naechste.gross > gross);
});

test('Pausen zählen nicht, neue Blinds beginnen wieder von vorn, ohne Häkchen steigt nichts', () => {
  const raum = lobby(2, 0, { steigen: true });
  Raum.starten(raum, 1, uhr);
  uhr += 9 * MINUTE;
  raum.spieler[1].aussetzen = true;
  tu(raum, 'fold');
  warte(raum);
  assert.equal(raum.runde, null, 'Pause');
  const { rest } = sicht(raum).blinds.naechste;
  assert.equal(sicht(raum).blinds.laeuft, false);
  uhr += 90 * MINUTE;
  assert.equal(sicht(raum).blinds.naechste.rest, rest);
  Raum.weiterspielen(raum, 2, uhr);
  warte(raum);
  assert.equal(raum.runde.gross, 10);
  uhr += 25 * MINUTE;
  tu(raum, 'fold'); warte(raum);
  assert.equal(raum.runde.gross, 40);
  Raum.einstellen(raum, 1, { startchips: 1000, klein: 20, gross: 50 }, uhr);
  assert.ok(raum.einstellungen.steigen, 'fehlt die Angabe, bleibt es beim Alten');
  tu(raum, 'fold'); warte(raum);
  assert.equal(raum.runde.gross, 50);
  Raum.einstellen(raum, 1, { startchips: 1000, klein: 20, gross: 50, steigen: false }, uhr);
  uhr += 60 * MINUTE;
  tu(raum, 'fold'); warte(raum);
  assert.deepEqual([raum.runde.gross, sicht(raum).blinds.naechste], [50, null]);
});

test('Turnier: kein Nachkaufen, kein Neueinstieg, am Ende hat einer alles, danach ein neues', () => {
  const raum = lobby(3, 0, TURNIER);
  Raum.starten(raum, 1, uhr);
  let neu;
  for (let i = 0; raum.laeuft && i < 200; i++) {
    spieleZuEnde(raum, allin);
    const raus = raum.spieler.find((s) => !s.chips);
    if (raus && !neu && raum.spieler.filter((s) => s.chips).length > 1) {
      assert.throws(() => Raum.nachkaufen(raum, raus.id, uhr), /Turnier/);
      neu = Raum.beitreten(raum, { name: 'Spät' }, uhr);
      assert.equal(neu.chips, 0, 'Wer geht und wiederkommt, hat keine neuen Chips');
    }
    warte(raum);
  }
  const s = sicht(raum), sieger = raum.spieler.find((x) => x.chips);
  assert.deepEqual([s.laeuft, s.runde, s.frist, s.sieger], [false, null, null, { id: sieger.id, name: sieger.name, vorzeitig: false }]);
  assert.equal(sieger.chips, 3000);
  assert.equal(s.spieler.find((x) => x.id === sieger.id).bilanz, 2000);
  assert.equal(summe(raum), 0);

  // Neue Startchips dazwischen löschen die Bilanz nicht, beim nächsten Turnier sind alle dabei
  Raum.einstellen(raum, raum.host, { startchips: 500, klein: 5, gross: 10 }, uhr);
  Raum.starten(raum, raum.host, uhr);
  assert.equal(sicht(raum).sieger, null);
  assert.ok(raum.runde.spieler.every((x) => x.chips + x.gesamt === 500));
  assert.equal(raum.runde.spieler.length, raum.spieler.length);
  assert.equal(raum.runde.gross, 10);
  assert.equal(sicht(raum).spieler.find((x) => x.id === sieger.id).bilanz, 2000);
  assert.equal(summe(raum), 0);
});

test('Wer im Turnier nicht da ist, zahlt weiter Blinds und hält niemanden auf', () => {
  const raum = lobby(2, 0, { ...TURNIER, startchips: 100 });
  Raum.starten(raum, 1, uhr);
  while (!raum.spieler[1].aussetzen) if (raum.frist.art === 'zug' && amZug(raum) === 1) mit(raum); else warte(raum);
  const ab = uhr, runde = raum.nummer;
  for (let i = 0; raum.laeuft && i < 500; i++) {
    if (raum.frist.art === 'zug' && amZug(raum) === 1) { const m = Poker.moeglich(raum.runde, 1); if (m.max) tu(raum, 'raise', m.min); else mit(raum); } else warte(raum);
  }
  assert.deepEqual(raum.sieger, { id: 1, name: 'S1', vorzeitig: false });
  assert.ok(uhr - ab < (raum.nummer - runde + 1) * 20_000, 'niemand wartet eine Minute');
});

test('Zurück im Turnier: volle Zugzeit. Sind alle weg, ist Pause', () => {
  const raum = lobby(2, 1, TURNIER);
  Raum.starten(raum, 1, uhr);
  for (const s of raum.spieler) if (!s.bot) s.aussetzen = true;
  while (raum.runde) warte(raum);
  assert.deepEqual([raum.laeuft, raum.frist, raum.sieger], [true, null, null]);
  Raum.weiterspielen(raum, 1, uhr);
  while (raum.frist.art !== 'zug' || amZug(raum) !== 2) if (raum.frist.art === 'zug') mit(raum); else warte(raum);
  assert.equal(raum.frist.um - uhr, 1000);
  Raum.weiterspielen(raum, 2, uhr);
  assert.equal(raum.frist.um - uhr, MINUTE);
});

test('Sind alle Menschen raus, gewinnt der Bot mit den meisten Chips. Am vollen Tisch geht zuerst ein ausgeschiedener', () => {
  const raum = lobby(1, 7, { ...TURNIER, startchips: 200 });
  Raum.starten(raum, 1, uhr);
  while (raum.laeuft) if (raum.frist.art === 'zug') allin(raum); else {
    const raus = raum.spieler.filter((s) => s.bot && !s.chips);
    if (raum.runde.ergebnis && raus.length && raum.spieler[0].chips && raum.spieler.length === 8 && raum.spieler.some((s) => s.bot && s.chips)) {
      Raum.beitreten(raum, { name: 'Gast' }, uhr);
      assert.equal(raum.spieler.find((s) => s.id === raus.at(-1).id), undefined);
      Raum.verlassen(raum, raum.spieler.at(-1).id, uhr);
      Raum.botDazu(raum, 1, uhr);
      assert.equal(raum.spieler.at(-1).chips, 0);
    }
    warte(raum);
  }
  const meiste = Math.max(...raum.spieler.map((s) => s.chips));
  assert.equal(raum.spieler.find((s) => s.id === raum.sieger.id).chips, meiste);
  assert.equal(raum.sieger.vorzeitig, raum.spieler.filter((s) => s.chips).length > 1);
  assert.equal(summe(raum), 0);
});

test('Turniere mit Bots enden immer', () => {
  for (let lauf = 0; lauf < 25; lauf++) {
    const raum = lobby(2, 1 + lauf % 5, TURNIER), start = uhr;
    Raum.starten(raum, 1, uhr);
    for (let i = 0; raum.laeuft; i++) {
      assert.ok(i < 20_000, 'hängt');
      if (raum.frist.art !== 'zug') { warte(raum); continue; }
      uhr += 6000;
      const m = Poker.moeglich(raum.runde, amZug(raum)), x = Math.random();
      if (x < .35 && !m.check) tu(raum, 'fold'); else if (x > .9 && m.max) tu(raum, 'raise', m.min); else mit(raum);
    }
    assert.ok(raum.sieger);
    assert.equal(summe(raum), 0);
    assert.ok(uhr - start < 240 * MINUTE, `${Math.round((uhr - start) / MINUTE)} Minuten`);
  }
});

test('Karten zeigen: nur wer ohne Showdown gewonnen hat, erst nach der Runde, für alle sichtbar', () => {
  const raum = lobby(3);
  Raum.starten(raum, 1, uhr);
  const hand = (fuer, wessen) => sicht(raum, fuer).spieler.find((s) => s.id === wessen).hand;
  for (const { id } of raum.spieler) Raum.zeigen(raum, id, uhr);   // mitten in der Runde passiert nichts
  assert.ok(raum.runde.spieler.every((s) => !s.gezeigt));
  tu(raum, 'fold'); tu(raum, 'fold');
  const { id } = raum.runde.ergebnis.gewinne[0], andere = raum.spieler.filter((s) => s.id !== id).map((s) => s.id);
  for (const x of andere) { Raum.zeigen(raum, x, uhr); assert.equal(hand(id, x).karten, null, 'Wer gefoldet hat, zeigt nichts'); }
  assert.equal(hand(andere[0], id).karten, null);
  uhr = raum.frist.um - 500;
  Raum.zeigen(raum, id, uhr);
  for (const x of andere) assert.deepEqual([hand(x, id).karten, hand(x, id).gezeigt], [raum.runde.spieler.find((s) => s.id === id).karten, true]);
  assert.equal(raum.frist.um - uhr, 5000, 'Zeit zum Hinsehen');
  uhr += 4000;
  Raum.zeigen(raum, id, uhr);
  assert.equal(raum.frist.um - uhr, 1000, 'nur einmal, sonst ließe sich der Tisch aufhalten');
  warte(raum);
  assert.ok(raum.runde.spieler.every((s) => !s.gezeigt));
  assert.equal(hand(andere[0], id).karten, null);

  // Nach einem Showdown gibt es nichts zu zeigen, gefoldete Hände bleiben verdeckt
  const [weg] = [amZug(raum)];
  tu(raum, 'fold');
  spieleZuEnde(raum);
  Raum.zeigen(raum, weg, uhr);
  assert.equal(hand(raum.spieler.find((s) => s.id !== weg).id, weg).karten, null);
});
