// Spielfluss über mehrere Runden und Geheimhaltung, ohne Netzwerk
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { neuesDeck } from '../src/karten.js';
import * as Raum from '../src/raum.js';
import { Regelfehler } from '../src/regelfehler.js';

const T = 1_800_000_000_000;
let uhr = T;
function raumMit(n, einstellungen) {
  const raum = Raum.neuerRaum('ABCDEF', uhr);
  for (let i = 1; i <= n; i++) Raum.beitreten(raum, { name: `S${i}` }, uhr);
  if (einstellungen) Raum.einstellen(raum, 1, einstellungen);
  return raum;
}
const spieler = (raum, id) => Raum.finde(raum, id);
const dran = (raum) => raum.runde.spieler[raum.runde.dran]?.id;
const tu = (raum, art, betrag) => Raum.aktion(raum, dran(raum), { art, betrag, zug: raum.runde.zug }, uhr);
const warte = (raum) => { uhr = raum.frist.um; Raum.erledige(raum, uhr); };
const alleFolden = (raum) => { while (!raum.runde.ergebnis) tu(raum, 'fold'); };
const wer = (raum, rolle) => raum.runde.spieler[raum.runde[rolle]].id;

test('Start: nur der Host, ab zwei Spielern', () => {
  const raum = raumMit(1);
  assert.throws(() => Raum.starten(raum, 1, uhr), /zwei Spieler/);
  Raum.beitreten(raum, { name: 'S2' }, uhr);
  assert.throws(() => Raum.starten(raum, 2, uhr), /Host/);
  Raum.starten(raum, 1, uhr);
  assert.equal(raum.runde.nummer, 1);
  assert.equal(raum.frist.um, uhr + 60_000);
});

test('Button und Blinds wandern reihum, auch wenn jemand geht', () => {
  const raum = raumMit(5);
  Raum.starten(raum, 1, uhr);
  assert.deepEqual(['button', 'sb', 'bb'].map((x) => wer(raum, x)), [1, 2, 3]);
  Raum.verlassen(raum, 2, uhr);
  alleFolden(raum); warte(raum);
  assert.deepEqual(['button', 'sb', 'bb'].map((x) => wer(raum, x)), [3, 4, 5], 'Platz 2 ist leer, weiter zum nächsten');
  Raum.verlassen(raum, 3, uhr);                       // der Button selbst geht
  alleFolden(raum); warte(raum);
  assert.deepEqual(['button', 'sb', 'bb'].map((x) => wer(raum, x)), [4, 5, 1]);
  const neu = Raum.beitreten(raum, { name: 'Neu' }, uhr);
  assert.equal(neu.platz, 1);
  assert.equal(raum.runde.spieler.length, 3, 'wer dazukommt, wartet auf die nächste Runde');
  assert.equal(Raum.sichtFuer(raum, neu.id, uhr).spieler.find((s) => s.id === neu.id).hand, null);
  alleFolden(raum); warte(raum);
  assert.equal(raum.runde.spieler.length, 4);
  assert.equal(wer(raum, 'button'), 5);
});

test('Von drei auf zwei: Niemand zahlt den Big Blind zweimal hintereinander', () => {
  for (const geht of [1, 2, 3]) {
    const raum = raumMit(3);
    Raum.starten(raum, 1, uhr);
    Raum.verlassen(raum, geht, uhr);
    if (!raum.runde.ergebnis) alleFolden(raum);
    warte(raum);
    if (geht !== 3) assert.notEqual(wer(raum, 'bb'), 3, `Spieler ${geht} geht`);
    for (let i = 0; i < 4; i++) { const vorher = wer(raum, 'bb'); assert.equal(raum.runde.button, raum.runde.sb); alleFolden(raum); warte(raum); assert.notEqual(wer(raum, 'bb'), vorher); }
  }
});

test('Zugzeit: Check oder Fold, danach Aussetzen bis „Weiterspielen“', () => {
  const raum = raumMit(3);
  Raum.starten(raum, 1, uhr);
  Raum.erledige(raum, uhr + 59_999);
  assert.equal(dran(raum), 1);
  warte(raum);
  assert.equal(raum.runde.spieler[0].raus, true);
  assert.equal(spieler(raum, 1).aussetzen, true);
  alleFolden(raum); warte(raum);
  assert.deepEqual(raum.runde.spieler.map((s) => s.id), [2, 3]);
  warte(raum); warte(raum);                          // noch einer verpasst: nur einer übrig, Pause
  assert.equal(raum.runde, null);
  assert.equal(raum.frist, null);
  Raum.weiterspielen(raum, 1, uhr);
  assert.equal(raum.frist.um, uhr + 3000);
  warte(raum);
  assert.equal(raum.runde.spieler.length, 2);
});

test('Doppelt getippt: Das zweite Check gilt nicht für die nächste Karte', () => {
  const raum = raumMit(2);
  Raum.starten(raum, 1, uhr);
  tu(raum, 'call');
  const { zug } = raum.runde;
  Raum.aktion(raum, 2, { art: 'check', zug }, uhr);
  assert.equal(raum.runde.tisch.length, 3);
  assert.equal(dran(raum), 2, 'dieselbe Person ist gleich wieder dran');
  Raum.aktion(raum, 2, { art: 'check', zug }, uhr);
  assert.equal(dran(raum), 2, 'die alte Nachricht zählt nicht');
});

test('Pleite und Nachkaufen, All-in deckt Karte für Karte auf', () => {
  const raum = raumMit(2, { startchips: 100, klein: 5, gross: 10 });
  Raum.starten(raum, 1, uhr);
  tu(raum, 'raise', 100); tu(raum, 'call');
  assert.equal(raum.frist.art, 'aufdecken');
  assert.throws(() => Raum.nachkaufen(raum, 1, uhr), /erst/, 'All-in ist noch nicht pleite');
  for (const n of [3, 4, 5]) { warte(raum); assert.equal(raum.runde.tisch.length, n); }
  warte(raum);
  assert.ok(raum.runde.ergebnis.showdown);
  const pleite = raum.spieler.find((s) => s.chips === 0);
  if (!pleite) return;                                // selten: geteilter Pot
  Raum.einstellen(raum, 1, { startchips: 300, klein: 10, gross: 20 }, uhr);
  Raum.nachkaufen(raum, pleite.id, uhr);
  assert.equal(pleite.chips, 300);
  warte(raum);
  assert.equal(raum.spieler.reduce((n, s) => n + s.chips, 0) + raum.runde.spieler.reduce((n, s) => n + s.einsatz, 0), 500);
  assert.equal(raum.runde.gross, 20, 'neue Blinds ab der nächsten Runde');
});

/* ---------- Geheimhaltung ---------- */

const KARTEN = new Set(neuesDeck());
function kartenIn(x, liste = []) {
  if (typeof x === 'string') { if (KARTEN.has(x)) liste.push(x); } else if (x && typeof x === 'object') Object.values(x).forEach((y) => kartenIn(y, liste));
  return liste;
}

test('Kein Spieler bekommt je fremde Karten, das Deck oder ein Token zu sehen', () => {
  const w = (n) => Math.floor(Math.random() * n);
  let gesehen = 0, offen = 0, fehler = 0;
  for (let lauf = 0; lauf < 60; lauf++) {
    const raum = raumMit(2 + w(6), { startchips: 40 + w(400), klein: 5, gross: 10 });
    if (lauf % 2) for (let i = 1 + w(3); i > 0 && raum.spieler.length < 8; i--) Raum.botDazu(raum, 1, uhr);
    if (lauf % 3 === 0) Raum.einstellen(raum, 1, { startchips: 300, klein: 5, gross: 10, steigen: true, turnier: true }, uhr);
    Raum.starten(raum, 1, uhr);
    for (let i = 0; i < 250; i++) {
      // Der Stand muss auch das Speichern überstehen
      Object.assign(raum, JSON.parse(JSON.stringify(raum)));
      const r = raum.runde;
      for (const { id } of raum.spieler) {
        const text = JSON.stringify(Raum.sichtFuer(raum, id, uhr)), sicht = JSON.parse(text);
        for (const s of raum.spieler) assert.ok(s.bot || !text.includes(s.token), 'Token gesendet');
        assert.ok(!/"(deck|token|mut)"/i.test(text));
        if (!r) continue;
        const aufgedeckt = r.offen || r.ergebnis?.showdown;
        const verboten = new Set(r.deck);
        for (const s of r.spieler) if (s.id !== id && !s.gezeigt && (!aufgedeckt || s.raus)) s.karten.forEach((k) => verboten.add(k));
        const da = kartenIn(sicht);
        for (const k of da) assert.ok(!verboten.has(k), `Spieler ${id} sieht ${k}`);
        for (const s of sicht.spieler) if (s.id !== id && !s.hand?.gezeigt && !(aufgedeckt && !s.hand?.raus)) assert.ok(!s.hand?.worte && !s.hand?.karten, 'Hand in Worten verraten');
        const eigene = r.spieler.find((s) => s.id === id && !s.weg)?.karten ?? [];
        assert.ok(eigene.every((k) => da.includes(k)), 'eigene Karten fehlen');
        gesehen += da.length; if (aufgedeckt) offen++;
      }
      if (!w(60) && raum.spieler.length > 2) Raum.verlassen(raum, raum.spieler[w(raum.spieler.length)].id, uhr);
      if (!w(40) && raum.spieler.length < 8) Raum.beitreten(raum, { name: 'Neu' }, uhr);
      for (const s of raum.spieler) { if (s.aussetzen && !w(3)) Raum.weiterspielen(raum, s.id, uhr); if (!s.chips && raum.runde?.ergebnis && !raum.einstellungen.turnier) Raum.nachkaufen(raum, s.id, uhr); if (!w(8)) Raum.zeigen(raum, s.id, uhr); }
      const lebt = raum.frist?.art === 'zug';
      if (lebt && w(30)) {
        const m = Raum.sichtFuer(raum, dran(raum), uhr).runde.moeglich;
        try { const a = w(6); if (a === 0) tu(raum, 'fold'); else if (a === 1) tu(raum, 'raise', w(500)); else if (a === 2 && m.max) tu(raum, 'raise', m.max); else tu(raum, m.check ? 'check' : 'call'); } catch (e) {
          assert.ok(e instanceof Regelfehler, e.stack);
          assert.doesNotMatch(e.message, /\b[2-9TJQKA][shdc]\b/);
          fehler++;
        }
      } else if (raum.frist) warte(raum); else break;
    }
  }
  assert.ok(gesehen > 10_000 && offen > 500 && fehler > 50, `zu wenig geprüft: ${gesehen}, ${offen}, ${fehler}`);
});
