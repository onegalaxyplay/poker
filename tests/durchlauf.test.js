// Vier Clients spielen am echten lokalen Server, mit Abbrüchen und Neustart mitten in der Runde
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { neuesDeck } from '../src/karten.js';
import { Client, pause, starteServer } from './hilfe.js';

let server;
before(async () => { server = await starteServer({ zug: 2500, ergebnis: 150, aufdecken: 40, anlauf: 80, nachrichten: 1000 }); });
after(() => server.stopp());

const NAMEN = ['Anna', 'Ben', 'Cem', 'Dana'];
async function tischMit(n) {
  const { code } = await server.neueLobby(), clients = [];
  for (const name of NAMEN.slice(0, n)) clients.push(await new Client(server, code, { name }).da());
  return { code, clients };
}
const runde = (c) => c.stand.runde;
const amZug = (clients) => clients.find((c) => c.ende === null && c.stand?.runde?.moeglich);
const spiele = (c, art, betrag) => c.sende({ typ: 'aktion', art, betrag, zug: runde(c).zug });
// führt eine Aktion aus und wartet, bis alle den neuen Stand haben
async function zug(clients, art, betrag) {
  const c = await clients[0].bis(() => amZug(clients), 'jemand ist dran'), { zug: alt } = runde(c);
  spiele(c, art ?? (runde(c).moeglich.check ? 'check' : 'call'), betrag);
  for (const x of clients) await x.bis(() => runde(x).zug !== alt || runde(x).ergebnis, 'neuer Stand');
  return c;
}

test('Zwölf Runden zu viert, Neustart des Servers mitten in der Runde, Wiedereinstieg mit denselben Karten', async () => {
  let { code, clients } = await tischMit(4);
  clients[0].sende({ typ: 'starten' });
  await clients[0].bis(() => amZug(clients), 'Start');
  const karten = {}, archiv = clients.map(() => []);
  const merke = () => { for (const c of clients) if (runde(c) && c.ich.hand) (karten[runde(c).nummer] ??= {})[c.stand.ich] = c.ich.hand.karten; };

  const kaufeNach = () => {
    for (const x of clients) if (x.ich.chips === 0 && (!runde(x) || runde(x).ergebnis) && x.gekauft !== x.stand) { x.gekauft = x.stand; x.sende({ typ: 'nachkaufen' }); }
  };
  for (let i = 0; i < 400; i++) {
    const nummer = await clients[0].bis(() => { kaufeNach(); return amZug(clients); }, 'jemand ist dran').then((c) => runde(c).nummer);
    merke();
    if (nummer > 12) break;
    if (i === 5) {                                    // Neustart: Der Arbeitsspeicher ist weg
      const vorher = clients.map((c) => [c.stand.ich, c.ich.hand.karten, c.ich.chips, c.ich.bilanz, runde(c).tisch, runde(c).pot]);
      clients.forEach((c, n) => archiv[n].push(...c.alles));
      await server.neustart();
      clients = await Promise.all(clients.map((c) => new Client(server, code, { token: c.token }).da()));
      assert.deepEqual(clients.map((c) => [c.stand.ich, c.ich.hand.karten, c.ich.chips, c.ich.bilanz, runde(c).tisch, runde(c).pot]), vorher);
    }
    if (i === 12) {                                   // Bildschirmsperre: weg und zurück, während andere spielen
      const n = clients.findIndex((c) => !runde(c).moeglich), alt = clients[n];
      archiv[n].push(...alt.alles);
      await alt.trenne();
      const zurueck = await new Client(server, code, { token: alt.token }).da();
      assert.equal(zurueck.stand.ich, alt.stand.ich);
      assert.deepEqual(zurueck.ich.hand?.karten, alt.ich.hand?.karten);
      clients[n] = zurueck;
    }
    const c = amZug(clients);
    if (!c) continue;
    const m = runde(c).moeglich, a = Math.random();
    await zug(clients, a < .12 ? 'fold' : a < .3 && m.max ? 'raise' : undefined, a < .3 ? (a < .15 ? m.max : m.min) : undefined);
  }
  assert.ok(Object.keys(karten).length > 12);

  // Jede einzelne empfangene Nachricht: fremde Karten nur, wenn sie offen liegen
  clients.forEach((c, n) => archiv[n].push(...c.alles));
  let geprueft = 0;
  archiv.forEach((nachrichten, n) => {
    const ich = clients[n].stand.ich;
    for (const text of nachrichten) {
      for (const x of clients) if (x !== clients[n]) assert.ok(!text.includes(x.token), 'fremdes Token');
      const s = JSON.parse(text);
      if (s.typ !== 'stand' || !s.runde || s.runde.ergebnis?.showdown || s.frist?.art === 'aufdecken') continue;
      const erlaubt = [...(karten[s.runde.nummer]?.[ich] ?? s.spieler.find((x) => x.id === ich).hand?.karten ?? []), ...s.runde.tisch];
      for (const k of neuesDeck()) if (text.includes(`"${k}"`)) { assert.ok(erlaubt.includes(k), `Spieler ${ich} bekam ${k}`); geprueft++; }
    }
  });
  assert.ok(geprueft > 200, `nur ${geprueft} Karten geprüft`);
  assert.doesNotMatch(server.protokoll(), /"[2-9TJQKA][shdc]"/, 'Karten im Protokoll');
});

test('Der Server weist falsche Züge ab', async () => {
  const { clients } = await tischMit(3), [anna, ben] = clients;
  ben.sende({ typ: 'starten' });
  await ben.bis((c) => c.fehler.length === 1, 'nur der Host startet');
  anna.sende({ typ: 'starten' });
  await anna.bis(() => amZug(clients), 'Start');
  const c = amZug(clients), anderer = clients.find((x) => x !== c), vorher = JSON.stringify(runde(c));
  spiele(anderer, 'call');
  await anderer.bis((x) => /nicht dran/.test(x.fehler.at(-1)), 'nicht dran');
  for (const [art, betrag] of [['check'], ['raise', 5000], ['raise', 11], ['raise', -20], ['raise', '40'], ['raise', 1e99], ['raise'], ['allin'], ['__proto__'], [null], [{}]]) {
    const n = c.fehler.length;
    spiele(c, art, betrag);
    await c.bis(() => c.fehler.length > n, `${art} ${betrag}`);
  }
  assert.equal(JSON.stringify(runde(c)), vorher);
  assert.ok(!c.fehler.join().includes('nicht geklappt'), 'alles sauber abgelehnt, kein Absturz');
});

test('Zugzeit, Aussetzen und Rückkehr laufen über den Wecker', async () => {
  const { clients } = await tischMit(2), [anna, ben] = clients;
  anna.sende({ typ: 'starten' });
  await anna.bis(() => amZug(clients), 'Start');
  const traeumer = amZug(clients), ich = traeumer.stand.ich;
  assert.ok(traeumer.stand.frist.rest > 1500 && traeumer.stand.frist.rest <= 2500);
  await traeumer.bis((c) => c.ich.aussetzen, 'Zugzeit vorbei', 5000);
  await traeumer.bis((c) => c.stand.runde === null, 'Pause, nur noch einer da');
  await pause(200);
  traeumer.sende({ typ: 'weiterspielen' });
  await traeumer.bis((c) => runde(c)?.nummer === 2, 'es geht weiter');
  assert.equal(traeumer.stand.ich, ich);
  // Mitten in der Runde aufstehen: Der andere gewinnt
  ben.sende({ typ: 'verlassen' });
  assert.equal(await ben.zu, 4000);
  await anna.bis((c) => c.stand.spieler.length === 1, 'Ben ist weg');
  assert.equal(anna.ich.chips, 1000, 'einmal 5 verloren, einmal 5 gewonnen');
});
