import { test } from 'node:test';
import assert from 'node:assert/strict';
import { besteFuenf, bewerte, HAND, inWorten, mischen, neuesDeck, zufallUnter } from '../src/karten.js';

const k = (text) => text.split(' ');
const p = (text) => bewerte(k(text)).punkte;

test('Alle 2.598.960 Fünferhände: jede Hand kommt so oft vor wie im echten Leben', () => {
  const d = neuesDeck(), zahl = new Array(9).fill(0);
  for (let a = 0; a < 48; a++) for (let b = a + 1; b < 49; b++) for (let c = b + 1; c < 50; c++) for (let e = c + 1; e < 51; e++) for (let f = e + 1; f < 52; f++)
    zahl[bewerte([d[a], d[b], d[c], d[e], d[f]]).art]++;
  assert.deepEqual(zahl, [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40]);
});

test('Rangfolge der Hände', () => {
  const steigend = ['Ks Qh 9d 5c 3s', 'As Kh Qd Jc 9s', '2s 2h 3d 4c 5s', '2s 2h Ad Kc Qs', 'As Ah 2d 3c 4s', '3s 3h 2d 2c 4s', 'As Ah Kd Kc Qs', '2s 2h 2d 3c 4s', 'As 2h 3d 4c 5s', '2s 3h 4d 5c 6s',
    'Ts Jh Qd Kc As', '2s 3s 4s 5s 7s', 'As Ks Qs Js 9s', '2s 2h 2d 3c 3s', '3s 3h 3d 2c 2s', '2s 2h 2d 2c 3s', '2s 2h 2d 2c As', 'As 2s 3s 4s 5s', '2s 3s 4s 5s 6s', 'Ts Js Qs Ks As'].map(p);
  for (let i = 1; i < steigend.length; i++) assert.ok(steigend[i] > steigend[i - 1], `Nr. ${i}`);
});

test('A-2-3-4-5 ist die kleinste Straße, über das Ass hinweg geht nichts', () => {
  assert.equal(bewerte(k('Ah 2s 3d 4c 5h')).art, HAND.STRASSE);
  assert.equal(inWorten(k('Ah 2s 3d 4c 5h Kd Qs')), 'Straße bis Fünf');
  assert.ok(p('Ah 2s 3d 4c 5h') < p('2s 3d 4c 5h 6s'));
  assert.equal(bewerte(k('Qh Ks Ad 2c 3h')).art, HAND.HOHE_KARTE);
  assert.equal(p('Ah 2s 3d 4c 5h 6s Kd'), p('2s 3d 4c 5h 6s'), 'die Sechs macht sie höher');
});

test('Beste fünf aus sieben', () => {
  assert.equal(p('As Ah Kd Kc Qs Qh Jd'), p('As Ah Kd Kc Qs'), 'drei Paare: das dritte liefert nur den Kicker');
  assert.equal(bewerte(k('As Ah Ad Kc Ks Kh 2d')).art, HAND.FULL_HOUSE);
  assert.equal(inWorten(k('As Ah Ad Kc Ks Kh 2d')), 'Full House, Asse und Könige');
  assert.equal(p('2s 4s 6s 8s Ts Qs As'), p('6s 8s Ts Qs As'), 'sechs und sieben Karten einer Farbe');
  assert.equal(bewerte(k('2s 3s 4s 5s 6s Ah Kh')).art, HAND.STRAIGHT_FLUSH);
  assert.equal(bewerte(k('2s 3s 4s 5h 6s As Kh')).art, HAND.FLUSH, 'Straße und Flush, aber nicht zusammen');
  assert.equal(p('As Kh 9d 8c 7s 3h 2d'), p('As Kh 9d 8c 7s'), 'Karten 6 und 7 zählen nie');
  // gegen den langsamen, offensichtlichen Weg: alle 21 Fünfergruppen
  for (let i = 0; i < 3000; i++) {
    const sieben = mischen(neuesDeck()).slice(0, 7);
    let best = 0;
    for (let a = 0; a < 7; a++) for (let b = a + 1; b < 7; b++) best = Math.max(best, bewerte(sieben.filter((_, j) => j !== a && j !== b)).punkte);
    assert.equal(bewerte(sieben).punkte, best, sieben.join(' '));
    const fuenf = besteFuenf(sieben);
    assert.ok(fuenf.length === 5 && bewerte(fuenf).punkte === best);
  }
});

test('Hände in Worten, auch schon vor dem Flop', () => {
  for (const [karten, text] of [['As Ah', 'Ein Paar Asse'], ['Ts 7h', 'Hohe Karte Zehn'], ['As Ah 9d 9c 2s', 'Zwei Paare, Asse und Neunen'], ['7s 7h 7d 2c 3s', 'Drilling, Siebenen'],
    ['Js Jh Jd Jc 3s', 'Vierling, Buben'], ['Ts Js Qs Ks As', 'Royal Flush'], ['5s 6s 7s 8s 9s', 'Straight Flush bis Neun'], ['2h 5h 9h Kh 3h', 'Flush, König hoch']])
    assert.equal(inWorten(k(karten)), text);
});

test('Mischen: vollständig, ohne Modulo-Verzerrung, gleichmäßig', () => {
  const d = mischen(neuesDeck());
  assert.equal(new Set(d).size, 52);
  // Werte im angebrochenen Rest werden verworfen: für 52 liegt die Grenze bei 4294967248
  const folge = [4294967295, 4294967248, 4294967247];
  assert.equal(zufallUnter(52, () => folge.shift()), 51);
  assert.equal(folge.length, 0);
  const wo = new Array(52).fill(0), n = 52_000;
  for (let i = 0; i < n; i++) wo[mischen(neuesDeck()).indexOf('As')]++;
  const chi = wo.reduce((s, x) => s + (x - 1000) ** 2 / 1000, 0);
  assert.ok(chi < 110, `Pik Ass liegt nicht überall gleich oft: ${chi}`);   // 51 Freiheitsgrade, 110 ≈ 1 zu 300.000
});
