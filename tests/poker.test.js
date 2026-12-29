import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mischen, neuesDeck } from '../src/karten.js';
import * as P from '../src/poker.js';
import { Regelfehler } from '../src/regelfehler.js';

// Tisch mit Spielern 1, 2, 3 … auf den Plätzen 0, 1, 2 …; haende und tisch legen die Karten fest
function tisch(chips, { button = 0, klein = 5, gross = 10, haende = [], tisch: mitte = '' } = {}) {
  const n = chips.length, fest = [];
  for (let k = 0; k < 2; k++) for (let i = 1; i <= n; i++) fest.push(haende[(button + i) % n]?.split(' ')[k] ?? null);
  fest.push(...(mitte ? mitte.split(' ') : []));
  const frei = neuesDeck().filter((x) => !fest.includes(x));
  const deck = [...fest.map((x) => x ?? frei.pop()), ...frei].reverse();
  return P.neueRunde({ nummer: 1, sitze: chips.map((c, i) => ({ id: i + 1, name: `S${i + 1}`, platz: i, chips: c })), button, klein, gross, deck });
}
const dran = (r) => r.spieler[r.dran]?.id ?? null;
// 'f' Fold, 'x' Check, 'c' Call, Zahl = Raise auf
const tu = (r, ...zuege) => { for (const z of zuege) P.handle(r, dran(r), typeof z === 'number' ? { art: 'raise', betrag: z } : { art: { f: 'fold', x: 'check', c: 'call' }[z] }); return r; };
const bisEnde = (r) => { while (!r.ergebnis) { if (r.offen) P.deckeAuf(r); else tu(r, P.moeglich(r, dran(r)).check ? 'x' : 'c'); } return r; };
const chips = (r) => r.spieler.map((s) => s.chips);

test('Blinds und Reihenfolge zu dritt', () => {
  const r = tisch([100, 100, 100]);
  assert.deepEqual(r.spieler.map((s) => s.einsatz), [0, 5, 10]);
  assert.equal(dran(r), 1, 'links vom Big Blind');
  tu(r, 'c', 'c');
  assert.equal(dran(r), 3);
  assert.deepEqual(P.moeglich(r, 3), { check: true, call: 0, min: 20, max: 100 }, 'Big Blind darf noch erhöhen');
  tu(r, 'x');
  assert.equal(r.tisch.length, 3);
  assert.equal(dran(r), 2, 'nach dem Flop links vom Button');
});

test('Heads-up: Button ist Small Blind, vor dem Flop zuerst, danach zuletzt', () => {
  for (const button of [0, 1]) {
    const r = tisch([100, 100], { button }), b = button + 1, anderer = 3 - b;
    assert.equal(r.spieler[button].einsatz, 5);
    assert.equal(dran(r), b);
    tu(r, 'c');
    assert.equal(dran(r), anderer);
    tu(r, 'x');
    for (const n of [3, 4, 5]) { assert.equal(r.tisch.length, n); assert.equal(dran(r), anderer); tu(r, 'x'); assert.equal(dran(r), b); tu(r, 'x'); }
    assert.ok(r.ergebnis.showdown);
  }
});

test('Mindesterhöhung: mindestens so viel wie die letzte', () => {
  const r = tisch([1000, 1000, 1000]);
  assert.throws(() => tu(r, 19), /von 20 bis 1000/);
  tu(r, 50);                                       // Erhöhung um 40
  assert.equal(P.moeglich(r, 2).min, 90);
  tu(r, 90, 200);                                  // um 40, dann um 110
  assert.equal(P.moeglich(r, 1).min, 310);
  for (const x of [1001, 309, 200, 0, -5, 310.5, NaN, Infinity, '310', null, undefined]) assert.throws(() => P.handle(r, 1, { art: 'raise', betrag: x }), Regelfehler, String(x));
  tu(r, 'c', 'c');
  assert.equal(P.moeglich(r, 2).min, 10, 'neue Setzrunde: wieder der Big Blind');
});

test('All-in unter einer vollen Erhöhung öffnet die Setzrunde nicht neu', () => {
  const r = tisch([1000, 1000, 150]);              // 3 ist Big Blind mit 150
  tu(r, 100, 'c', 150);                            // Raise auf 100, Call, All-in für 150: nur 50 mehr, voll wären 90
  assert.deepEqual(P.moeglich(r, 1), { check: false, call: 50, min: null, max: null });
  assert.throws(() => tu(r, 300), /kein Raise/);
  tu(r, 'c');
  assert.equal(P.moeglich(r, 2).max, null);
  tu(r, 'c');
  assert.equal(r.tisch.length, 3);
});

test('Wer noch nicht dran war, darf nach einem kurzen All-in erhöhen', () => {
  const r = tisch([1000, 1000, 1000, 130], { button: 0 });   // Reihenfolge: 4, 1, 2, 3
  tu(r, 'c', 100, 'f', 'f', 130);                            // 4 geht mit, 1 erhöht auf 100, 4 All-in für 130
  assert.deepEqual(P.moeglich(r, 1), { check: false, call: 30, min: null, max: null }, 'sonst kann niemand mehr setzen');
  const q = tisch([1000, 130, 1000]);
  tu(q, 100, 130);                                           // 1 auf 100, 2 (Small Blind) All-in für 130
  assert.deepEqual(P.moeglich(q, 3), { check: false, call: 120, min: 220, max: 1000 });
  tu(q, 220);
  assert.equal(P.moeglich(q, 1).min, 310, '1 darf wieder: volle Erhöhung um 90');
});

test('Mehrere kurze All-ins öffnen wieder, sobald sie zusammen voll sind', () => {
  const r = tisch([1000, 150, 200, 1000], { button: 3 });    // Small Blind 1, Big Blind 2, zuerst 3
  tu(r, 'f', 100, 'c', 150);                                 // 4 auf 100, 1 Call, 2 All-in 150
  assert.equal(P.moeglich(r, 4).max, null);
  const q = tisch([1000, 1000, 150, 200], { button: 1 });    // Small Blind 3, Big Blind 4, zuerst 1
  tu(q, 100, 'c', 150, 200);                                 // zusammen 100 mehr, voll wären 90
  assert.equal(P.moeglich(q, 1).min, 290);
});

test('Side Pots: jeder gewinnt nur, was er bezahlt hat', () => {
  const r = tisch([50, 200, 500, 500], { button: 3, tisch: '2c 7d 9h Jc 3s', haende: ['As Ah', 'Ks Kh', 'Qs Qh', '5s 4h'] });
  tu(r, 500, 'f', 'c', 'c');                                 // 3 alles, 4 Fold, 1 und 2 All-in
  assert.equal(r.offen, true);
  bisEnde(r);
  assert.deepEqual(r.ergebnis.pots, [{ betrag: 150, sieger: [1] }, { betrag: 300, sieger: [2] }]);
  assert.deepEqual(chips(r), [150, 300, 300, 500], '300 gingen an Spieler 3 zurück');
  assert.equal(r.ergebnis.gewinne.find((g) => g.id === 1).hand, 'Ein Paar Asse');
});

test('Side Pots mit gefoldeten Einsätzen', () => {
  const s = (id, gesamt, raus = false) => ({ id, gesamt, raus });
  assert.deepEqual(P.pots([s(1, 100), s(2, 30, true), s(3, 60), s(4, 100)]), [{ betrag: 210, ids: [1, 3, 4] }, { betrag: 80, ids: [1, 4] }]);
  assert.deepEqual(P.pots([s(1, 50), s(2, 80, true), s(3, 50)]), [{ betrag: 180, ids: [1, 3] }], 'zu viel bezahlt und raus: bleibt im Pot');
});

test('Geteilter Pot: übrige Chips an den ersten Gewinner links vom Button', () => {
  const haende = ['As 2h', 'Ad 3h', '9s 8s'], mitte = 'Ks Qd Jc Tc 4h';
  for (const [button, erster] of [[0, 1], [1, 0], [2, 0]]) {   // 1 und 2 teilen, 3 foldet nach dem Blind
    const r = tisch([100, 100, 100], { button, haende, tisch: mitte, klein: 5, gross: 11 });
    while (!r.ergebnis) tu(r, dran(r) === 3 && !P.moeglich(r, 3).check ? 'f' : P.moeglich(r, dran(r)).check ? 'x' : 'c');
    const [a, b] = r.ergebnis.gewinne, pot = a.betrag + b.betrag;
    if (pot % 2) { assert.equal(r.ergebnis.pots[0].sieger[0], erster + 1); assert.equal(Math.abs(a.betrag - b.betrag), 1); assert.ok(chips(r)[erster] > chips(r)[1 - erster]); }
    assert.equal(chips(r).reduce((x, y) => x + y), 300);
  }
  const drei = tisch([100, 100, 100, 100], { button: 0, haende: ['As 2h', 'Ad 3h', 'Ah 5s', '9s 8s'], tisch: mitte, klein: 5, gross: 10 });
  tu(drei, 20, 'c', 'c', 'c', 'x', 'x', 'f', 'x');            // 4 zahlt 20 und foldet: 80 durch 3 = 26, Rest 2
  bisEnde(drei);
  assert.deepEqual(drei.ergebnis.gewinne.map((g) => [g.id, g.betrag]), [[2, 28], [3, 26], [1, 26]]);
});

test('Alle folden: Gewinn ohne Aufdecken, nicht mitgegangener Einsatz zurück', () => {
  const r = tu(tisch([1000, 1000, 1000]), 300, 'f', 'f');
  assert.equal(r.ergebnis.showdown, false);
  assert.deepEqual(r.ergebnis.gewinne, [{ id: 1, name: 'S1', betrag: 25, hand: null, karten: [] }]);
  assert.deepEqual(chips(r), [1015, 995, 990]);
});

test('Blind größer als der Stapel', () => {
  const r = tisch([1000, 3]);                                 // Big Blind hat nur 3, Small Blind liegt schon mit 5
  assert.equal(r.offen, true, 'niemand muss mehr handeln');
  assert.equal(chips(r)[0], 997);
  const q = tisch([1000, 1000, 3]);                           // zu dritt kostet Mitgehen trotzdem den vollen Big Blind
  assert.equal(P.moeglich(q, 1).call, 10);
  const s = tisch([1000, 8]);
  assert.deepEqual(P.moeglich(s, 1), { check: false, call: 3, min: null, max: null });
  const beide = bisEnde(tisch([4, 7]));
  assert.equal(chips(beide)[0] + chips(beide)[1], 11);
});

test('Aufstehen mitten in der Runde', () => {
  const r = tisch([100, 100, 100]);
  P.aufstehen(r, 1);                                          // war dran
  assert.equal(dran(r), 2);
  P.aufstehen(r, 3);                                          // war nicht dran, aber jetzt bleibt nur einer
  assert.equal(r.ergebnis.gewinne[0].id, 2);
  const q = tu(tisch([1000, 1000, 60]), 60, 'c', 'c');        // 3 ist All-in, 1 und 2 spielen weiter
  assert.equal(dran(q), 2);
  P.aufstehen(q, 1);
  assert.equal(q.offen, true, '2 hat keinen Gegner mehr, der setzen kann');
  P.aufstehen(q, 1);
  bisEnde(q);
});

test('Nicht dran, falsche Aktion: nichts ändert sich', () => {
  const r = tisch([100, 100, 100]), vorher = JSON.stringify(r);
  for (const [id, a] of [[2, { art: 'call' }], [9, { art: 'call' }], [1, { art: 'check' }], [1, { art: 'allin' }], [1, {}], [1, { art: 'constructor' }]]) assert.throws(() => P.handle(r, id, a), Regelfehler);
  assert.equal(JSON.stringify(r), vorher);
  assert.equal(P.verpasst(r), 1);
  assert.equal(r.spieler[0].raus, true, 'Zugzeit vorbei, Einsatz liegt: Fold');
  tu(r, 'c');
  P.verpasst(r);
  assert.equal(r.tisch.length, 3, 'Zugzeit vorbei, kein Einsatz: Check');
});

test('20.000 Zufallsrunden: Chips gehen nie verloren, keine Runde hängt', () => {
  const w = (n) => Math.floor(Math.random() * n);
  const arten = { showdown: 0, folds: 0, side: 0, geteilt: 0, offen: 0 };
  for (let lauf = 0; lauf < 20_000; lauf++) {
    const n = 2 + w(7), start = Array.from({ length: n }, () => 1 + w(w(3) ? 300 : 30)), summe = start.reduce((a, b) => a + b);
    const klein = 1 + w(10), r = P.neueRunde({ nummer: lauf, sitze: start.map((c, i) => ({ id: i + 1, name: 'x', platz: i, chips: c })), button: w(n), klein, gross: klein + w(12), deck: mischen(neuesDeck()) });
    const spur = [start.join()];
    try {
      for (let i = 0; !r.ergebnis; i++) {
        assert.ok(i < 400, 'hängt');
        const zug = r.zug;
        if (!w(40)) { P.aufstehen(r, 1 + w(n)); spur.push('weg'); if (r.ergebnis) break; }
        if (r.offen) { arten.offen++; assert.equal(r.dran, null); P.deckeAuf(r); continue; }
        const id = dran(r), m = P.moeglich(r, id), s = r.spieler[r.dran];
        assert.ok(!s.raus && s.chips > 0 && m.call <= s.chips);
        if (m.max !== null) assert.ok(m.min <= m.max && m.max === s.einsatz + s.chips && m.min > r.hoch);
        const a = w(10);
        const zugArt = a < 4 && m.max !== null ? { art: 'raise', betrag: a === 0 ? m.max : m.min + w(Math.min(60, m.max - m.min + 1)) } : a < 9 ? { art: m.check ? 'check' : 'call' } : { art: 'fold' };
        spur.push(`${id}:${zugArt.art}${zugArt.betrag ?? ''}`);
        P.handle(r, id, zugArt);
        assert.ok(r.zug > zug);
        assert.equal(chips(r).reduce((x, y) => x + y) + (r.ergebnis ? 0 : P.potGesamt(r)), summe);
        assert.ok(r.spieler.every((x) => x.chips >= 0 && Number.isInteger(x.chips)));
      }
      assert.equal(chips(r).reduce((x, y) => x + y), summe);
      const { showdown, pots } = r.ergebnis;
      if (showdown) { arten.showdown++; assert.equal(r.tisch.length, 5); } else arten.folds++;
      if (pots.length > 1) arten.side++;
      if (pots.some((x) => x.sieger.length > 1)) arten.geteilt++;
      assert.ok(r.ergebnis.gewinne.every((g) => !r.spieler.find((s) => s.id === g.id).raus), 'wer raus ist, gewinnt nie');
    } catch (e) { e.message += `\n${spur.join(' ')}`; throw e; }
  }
  for (const [art, zahl] of Object.entries(arten)) assert.ok(zahl > 100, `zu selten vorgekommen: ${art} ${zahl}`);
});
