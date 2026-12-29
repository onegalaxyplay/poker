// Bots: erlaubte Züge, keine fremden Karten, brauchbares Spiel, und ihr Platz in der Lobby
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOTS, entscheide, gewinnchance } from '../src/bot.js';
import { mischen, neuesDeck } from '../src/karten.js';
import * as Poker from '../src/poker.js';
import * as Raum from '../src/raum.js';

let uhr = 1_800_000_000_000;
function lobby(menschen, bots, einstellungen) {
  const raum = Raum.neuerRaum('ABCDEF', uhr);
  for (let i = 1; i <= menschen; i++) Raum.beitreten(raum, { name: `S${i}` }, uhr);
  for (let i = 0; i < bots; i++) Raum.botDazu(raum, 1, uhr);
  if (einstellungen) Raum.einstellen(raum, 1, einstellungen);
  return raum;
}
const warte = (raum) => { uhr = raum.frist.um; Raum.erledige(raum, uhr); };
const dran = (raum) => Raum.finde(raum, raum.runde?.spieler[raum.runde.dran]?.id);
const tu = (raum, art, betrag) => Raum.aktion(raum, dran(raum).id, { art, betrag, zug: raum.runde.zug }, uhr);
const mit = (raum) => tu(raum, Poker.moeglich(raum.runde, dran(raum).id).check ? 'check' : 'call');
// Zufall mit festem Anfang (mulberry32): Die Tests laufen jedes Mal gleich ab
function wuerfel(s) {
  const ganz = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return (t ^ t >>> 14) >>> 0; };
  return { ganz, bruch: () => ganz() / 2 ** 32 };
}
// Ein Fehler im Zug eines Bots wird im Betrieb abgefangen, hier soll er auffallen
console.error = (...x) => { throw new Error(x.join(' ')); };

test('Gewinnchancen stimmen mit bekannten Werten überein', () => {
  for (const [karten, tisch, gegner, soll] of [
    ['As Ah', '', 1, .852], ['7s 2h', '', 1, .346], ['As Ks', '', 1, .670], ['As Ah', '', 4, .559],
    ['As Ks', 'Qs Js Ts', 3, 1], ['2s 2h', '3d 4d 5d 6d 7d', 1, .478], ['2s 3h', 'As Ks Qs Js Ts', 1, .5],
  ]) {
    const ist = gewinnchance(karten.split(' '), tisch ? tisch.split(' ') : [], gegner, wuerfel(7).bruch);
    assert.ok(Math.abs(ist - soll) < .035, `${karten} | ${tisch} gegen ${gegner}: ${ist} statt ${soll}`);
  }
});

test('Bots schummeln nicht: Andere verdeckte Karten ändern nichts an ihrem Zug', () => {
  let geprueft = 0;
  for (let lauf = 0; lauf < 40; lauf++) {
    const raum = lobby(1, 2 + lauf % 6);
    Raum.starten(raum, 1, uhr);
    for (let i = 0; i < 40 && !raum.runde.ergebnis; i++) {
      if (raum.frist.art === 'bot') {
        const bot = dran(raum), anders = structuredClone(raum), andere = anders.runde.spieler.filter((s) => s.id !== bot.id);
        const neu = mischen([...anders.runde.deck, ...andere.flatMap((s) => s.karten)]);
        for (const s of andere) s.karten = neu.splice(0, 2);
        anders.runde.deck = neu;
        const [a, b] = [raum, anders].map((r) => entscheide(Raum.sichtFuer(r, bot.id, uhr), bot.bot.mut, wuerfel(lauf * 100 + i).bruch));
        assert.deepEqual(a, b);
        geprueft++;
      }
      if (raum.frist.art === 'zug') mit(raum); else warte(raum);
    }
  }
  assert.ok(geprueft > 200, `nur ${geprueft} Züge geprüft`);
});

test('Bots spielen vernünftig: Sie schlagen Zufall und stures Mitgehen, Asse foldet keiner', () => {
  const zufall = (m, w) => { const x = w.bruch(); return x < .15 && !m.check ? { art: 'fold' } : x > .8 && m.max ? { art: 'raise', betrag: Math.min(m.max, m.min + Math.floor(w.bruch() * 60)) } : { art: m.check ? 'check' : 'call' }; };
  const stur = (m) => ({ art: m.check ? 'check' : 'call' });
  for (const [name, gegner] of [['Zufall', zufall], ['stur', stur]]) for (const mut of [.15, .95]) {
    const w = wuerfel(42);
    let gewinn = 0;
    for (let n = 1; n <= 300; n++) {
      const r = Poker.neueRunde({ nummer: n, sitze: [0, 1].map((id) => ({ id, name: `${id}`, platz: id, chips: 1000 })), button: n % 2, klein: 5, gross: 10, deck: mischen(neuesDeck(), w.ganz) });
      while (!r.ergebnis) {
        if (r.offen) { Poker.deckeAuf(r); continue; }
        const { id } = r.spieler[r.dran], moeglich = Poker.moeglich(r, id);
        const sicht = { ich: id, einstellungen: { klein: 5, gross: 10 }, runde: { tisch: r.tisch, hoch: r.hoch, pot: Poker.potGesamt(r), moeglich }, spieler: r.spieler.map((s) => ({ id: s.id, chips: s.chips, hand: { raus: s.raus, einsatz: s.einsatz, karten: s.id === id ? s.karten : null } })) };
        const zug = id === 0 ? entscheide(sicht, mut, w.bruch) : gegner(moeglich, w);
        if (id === 0 && !r.tisch.length && r.spieler[0].karten.every((k) => k[0] === 'A')) assert.notEqual(zug.art, 'fold');
        Poker.handle(r, id, zug);
      }
      gewinn += r.spieler[0].chips - 1000;
    }
    assert.ok(gewinn > 1500, `gegen ${name} mit Mut ${mut}: ${gewinn}`);
  }
});

test('Viele Runden mit Bots: nur erlaubte Züge, keine Chips verschwinden, nichts hängt', () => {
  let zuege = 0, runden = 0;
  for (let lauf = 0; lauf < 24; lauf++) {
    const raum = lobby(1 + lauf % 3, 1 + lauf % 5, { startchips: [30, 200, 1000][lauf % 3], klein: 5, gross: 10 });
    Raum.starten(raum, 1, uhr);
    for (let i = 0; i < 250; i++) {
      Object.assign(raum, JSON.parse(JSON.stringify(raum)));   // so, wie der Stand gespeichert wird
      const r = raum.runde;
      assert.ok(raum.frist, 'es muss immer weitergehen');
      const summe = r && r.spieler.reduce((n, s) => n + s.chips + (r.ergebnis ? 0 : s.gesamt), 0);
      if (raum.frist.art === 'zug') { const m = Poker.moeglich(r, dran(raum).id), x = Math.random(); if (x < .2) tu(raum, 'fold'); else if (x < .35 && m.max) tu(raum, 'raise', m.min); else mit(raum); }
      else { if (raum.frist.art === 'bot') zuege++; warte(raum); }
      if (raum.runde === r && r) assert.equal(r.spieler.reduce((n, s) => n + s.chips + (r.ergebnis ? 0 : s.gesamt), 0), summe);
      if (raum.runde?.ergebnis) for (const s of raum.spieler) if (!s.bot && !s.chips) Raum.nachkaufen(raum, s.id, uhr);
    }
    runden += raum.nummer;
  }
  assert.ok(zuege > 1500 && runden > 200, `zu wenig gespielt: ${zuege} Züge, ${runden} Runden`);
});

test('Nur der Host holt Bots, bis der Tisch voll ist. Wer dann noch kommt, bekommt den Platz eines Bots', () => {
  const raum = lobby(2, 0);
  assert.throws(() => Raum.botDazu(raum, 2, uhr), /Host/);
  Raum.beitreten(raum, { name: 'ada' }, uhr);
  for (let i = 0; i < 5; i++) Raum.botDazu(raum, 1, uhr);
  assert.throws(() => Raum.botDazu(raum, 1, uhr), /voll/);
  assert.equal(new Set(raum.spieler.map((s) => s.name.toLowerCase())).size, 8, 'kein Name doppelt');
  const letzter = raum.spieler.at(-1);
  Raum.starten(raum, 1, uhr);
  const neu = Raum.beitreten(raum, { name: 'Spät' }, uhr);
  assert.equal(neu.platz, letzter.platz);
  assert.equal(Raum.finde(raum, letzter.id), null);
  assert.equal(raum.spieler.length, 8);
  Raum.entfernen(raum, 1, raum.spieler.find((s) => s.bot).id, uhr);
  assert.equal(raum.spieler.length, 7);
  assert.ok(BOTS.length > Raum.PLAETZE && BOTS.every((b) => Raum.saubererName(b.name) === b.name));
});

test('Bots werden nie Host, bleiben verbunden und haben kein Token', () => {
  const raum = lobby(1, 3), bots = raum.spieler.filter((s) => s.bot);
  for (const b of bots) Raum.setzeVerbunden(raum, b.id, false, uhr);   // nach einem Neustart hat ein Bot keine Verbindung
  assert.ok(bots.every((b) => b.verbunden && b.token === null));
  const fremd = Raum.beitreten(raum, { name: 'X', token: null }, uhr);
  assert.ok(!fremd.bot, 'ohne Token bekommt niemand den Platz eines Bots');
  Raum.verlassen(raum, fremd.id, uhr);
  Raum.setzeVerbunden(raum, 1, false, uhr);
  Raum.erledige(raum, uhr + 60 * 60_000);
  assert.equal(raum.host, 1);
  Raum.verlassen(raum, 1, uhr);
  assert.equal(raum.host, null);
  assert.equal(Raum.beitreten(raum, { name: 'Neu' }, uhr).id, raum.host);
  const sicht = Raum.sichtFuer(raum, raum.host, uhr);
  assert.deepEqual(sicht.spieler.map((s) => s.bot), [true, true, true, false]);
  assert.doesNotMatch(JSON.stringify(sicht), /mut|token/);
});

test('Ohne Menschen hören die Bots nach der Runde auf und fangen wieder an, wenn jemand zurück ist', () => {
  for (const art of ['setzt aus', 'geht', 'pleite']) {
    const raum = lobby(1, 3, { startchips: 100, klein: 5, gross: 10 });
    Raum.starten(raum, 1, uhr);
    if (art === 'geht') Raum.verlassen(raum, 1, uhr);
    let n = 0;
    while (raum.runde && n++ < 400) {
      if (art === 'pleite' && raum.frist.art === 'zug') { const m = Poker.moeglich(raum.runde, 1); if (m.max) tu(raum, 'raise', m.max); else mit(raum); } else warte(raum);
    }
    assert.equal(raum.runde, null, art);
    assert.equal(raum.frist, null, `${art}: kein Wecker mehr für die Bots`);
    if (art === 'geht') Raum.beitreten(raum, { name: 'Neu' }, uhr); else if (art === 'pleite') Raum.nachkaufen(raum, 1, uhr); else Raum.weiterspielen(raum, 1, uhr);
    warte(raum);
    assert.ok(raum.runde, `${art}: weiter geht es`);
  }
});

test('Bots überlegen kurz, ohne Menschen in der Runde geht es schneller, und Pleite kaufen sie nach', () => {
  const raum = lobby(1, 4), zeiten = [], schnell = [];
  Raum.starten(raum, 1, uhr);
  while (raum.nummer < 12) {
    if (raum.frist.art === 'bot') (raum.runde.spieler.every((s) => s.raus || s.id !== 1) ? schnell : zeiten).push(raum.frist.um - uhr);
    if (raum.frist.art === 'zug') { if (raum.nummer % 2) tu(raum, 'fold'); else mit(raum); } else warte(raum);
    if (raum.runde?.ergebnis && !Raum.finde(raum, 1).chips) Raum.nachkaufen(raum, 1, uhr);
  }
  assert.ok(zeiten.length > 10 && zeiten.every((t) => t >= 1000 && t <= 2500), zeiten.join());
  assert.ok(schnell.length > 3 && schnell.every((t) => t === 700), schnell.join());
  while (!raum.runde.ergebnis) { if (raum.frist.art === 'zug') tu(raum, 'fold'); else warte(raum); }
  const bot = raum.spieler.find((s) => s.bot);
  bot.chips = 0;
  warte(raum);
  const s = raum.runde.spieler.find((x) => x.id === bot.id);
  assert.equal(s.chips + s.gesamt, 1000);
});
