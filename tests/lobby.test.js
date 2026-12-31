import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as Raum from '../src/raum.js';
import { Regelfehler } from '../src/regelfehler.js';
import { Client, pause, starteServer } from './hilfe.js';

const T = 1_800_000_000_000;

test('Codes: 6 Zeichen, nichts Verwechselbares, alle Zeichen gleich oft', () => {
  const zahl = {};
  for (let i = 0; i < 20_000; i++) {
    const code = Raum.neuerCode();
    assert.match(code, Raum.CODE_MUSTER);
    assert.doesNotMatch(code, /[01OIL]/);
    for (const z of code) zahl[z] = (zahl[z] ?? 0) + 1;
  }
  assert.equal(Object.keys(zahl).length, 31);
  for (const n of Object.values(zahl)) assert.ok(Math.abs(n - 120_000 / 31) < 400, `ungleich verteilt: ${n}`);
});

test('Spitznamen: gekürzt, ohne unsichtbare Zeichen, nie doppelt', () => {
  assert.equal(Raum.saubererName('  Anna \n  Lena '), 'Anna Lena');
  assert.equal(Raum.saubererName('\u202Eanna\u200B\u0000'), 'anna');
  assert.equal([...Raum.saubererName('x'.repeat(500))].length, 16);
  assert.ok(Raum.saubererName('👨‍👩‍👧‍👦'.repeat(400)).length <= 64);
  for (const leer of ['', '   ', '\u200B', null, 7, {}, undefined]) assert.equal(Raum.saubererName(leer), '');
  const r = Raum.neuerRaum('ABCDEF', T);
  assert.deepEqual(['Ben', 'ben', 'BEN'].map((name) => Raum.beitreten(r, { name }, T).name), ['Ben', 'ben 2', 'BEN 3']);
});

test('Tisch: höchstens 8, frei gewordene Plätze werden wieder besetzt', () => {
  const r = Raum.neuerRaum('ABCDEF', T);
  for (let i = 0; i < 8; i++) Raum.beitreten(r, { name: `S${i}` }, T);
  assert.throws(() => Raum.beitreten(r, { name: 'Neun' }, T), /voll/);
  Raum.verlassen(r, 3, T);
  assert.equal(Raum.beitreten(r, { name: 'Neun' }, T).platz, 2);
});

test('Host: rückt beim Verlassen sofort nach, bei Abbruch erst nach 2 Minuten', () => {
  const r = Raum.neuerRaum('ABCDEF', T), [a, b, c] = ['A', 'B', 'C'].map((name) => Raum.beitreten(r, { name }, T));
  assert.equal(r.host, a.id);
  Raum.setzeVerbunden(r, b.id, false, T);
  Raum.setzeVerbunden(r, a.id, false, T);
  assert.equal(Raum.naechsterTermin(r), T + 120_000);
  Raum.erledige(r, T + 119_999);
  assert.equal(r.host, a.id);
  Raum.erledige(r, T + 120_000);
  assert.equal(r.host, c.id, 'B ist nicht verbunden, also C');
  Raum.verlassen(r, c.id, T);
  assert.equal(r.host, a.id);
});

test('Einstellungen: nur der Host, nur sinnvolle Werte', () => {
  const r = Raum.neuerRaum('ABCDEF', T), [a, b] = ['A', 'B'].map((name) => Raum.beitreten(r, { name }, T));
  const gut = { startchips: 500, klein: 1, gross: 2 };
  assert.throws(() => Raum.einstellen(r, b.id, gut), /Host/);
  for (const x of [{ klein: 0 }, { klein: 3 }, { gross: 251 }, { startchips: 2e6 }, { klein: 1.5 }, { klein: '1' }, { startchips: null }, { gross: undefined }, { startchips: Infinity }])
    assert.throws(() => Raum.einstellen(r, a.id, { ...gut, ...x }), Regelfehler, JSON.stringify(x));
  Raum.einstellen(r, a.id, gut);
  assert.deepEqual(r.spieler.map((s) => s.chips), [500, 500]);
  assert.throws(() => Raum.entfernen(r, b.id, a.id), /Host/);
  assert.throws(() => Raum.entfernen(r, a.id, a.id));
});

/* ---------- Mit echtem Server ---------- */

let server;
before(async () => { server = await starteServer({ verlassen: 2500, host: 600 }); });
after(() => server.stopp());

test('Beitreten, Wiedereinstieg per Token, auch nach einem Neustart des Servers', async () => {
  const { code } = await server.neueLobby();
  const anna = await new Client(server, code, { name: 'Anna' }).da();
  const ben = await new Client(server, code, { name: 'Ben' }).da();
  assert.equal(anna.stand.host, anna.stand.ich);
  assert.deepEqual(ben.stand.spieler.map((s) => s.name), ['Anna', 'Ben']);

  await ben.trenne();
  await anna.bis((c) => c.stand.spieler[1].verbunden === false, 'Ben ist weg');
  const wieder = await new Client(server, code, { name: 'egal', token: ben.token }).da();
  assert.equal(wieder.stand.ich, ben.stand.ich);
  assert.equal(wieder.ich.name, 'Ben');

  await server.neustart();
  const spaeter = await new Client(server, code, { token: ben.token }).da();
  assert.equal(spaeter.stand.ich, ben.stand.ich);
  assert.deepEqual(spaeter.stand.spieler.map((s) => s.verbunden), [false, true], 'Anna ist nach dem Neustart noch nicht zurück');
  const fremd = await new Client(server, code, { name: 'Cem', token: 'f'.repeat(32) }).da();
  assert.equal(fremd.ich.name, 'Cem', 'falsches Token ergibt einen neuen Platz');
  for (const c of [anna, wieder, spaeter, fremd]) for (const andere of [anna, ben, fremd])
    if (c.token !== andere.token) assert.ok(!c.alles.join().includes(andere.token), 'fremdes Token gesendet');
  spaeter.trenne(); fremd.trenne();
});

test('Zwei Geräte auf einem Platz, Entfernen und Verlassen', async () => {
  const { code } = await server.neueLobby();
  const anna = await new Client(server, code, { name: 'Anna' }).da();
  const ben = await new Client(server, code, { name: 'Ben' }).da();
  const handy = await new Client(server, code, { token: ben.token }).da();
  await ben.trenne();
  await pause(150);
  assert.equal(anna.stand.spieler[1].verbunden, true, 'Handy ist noch verbunden');
  handy.sende({ typ: 'entfernen', spieler: anna.stand.ich });
  await handy.bis((c) => c.fehler.length, 'Ablehnung');
  anna.sende({ typ: 'entfernen', spieler: handy.stand.ich });
  assert.equal(await handy.zu, 4003);
  await anna.bis((c) => c.stand.spieler.length === 1, 'Ben entfernt');
  anna.sende({ typ: 'verlassen' });
  assert.equal(await anna.zu, 4000);
});

test('Reaktionen: kommen bei allen an, höchstens eine je Sekunde, nichts davon wird gespeichert', async () => {
  const { code } = await server.neueLobby();
  const anna = await new Client(server, code, { name: 'Anna' }).da();
  const ben = await new Client(server, code, { name: 'Ben' }).da();
  const rufe = (c) => c.alles.map((x) => JSON.parse(x)).filter((n) => n.typ === 'reaktion');
  await pause(100);
  const staende = ben.alles.length;
  for (const welche of [-1, 6, 1.5, '1', null, undefined, { a: 1 }]) anna.sende({ typ: 'reaktion', welche });
  anna.sende({ typ: 'reaktion', welche: 2 });
  anna.sende({ typ: 'reaktion', welche: 3 });
  ben.sende({ typ: 'reaktion', welche: 5, von: anna.stand.ich, text: 'Hallo' });
  await ben.bis((c) => rufe(c).length === 2, 'zwei Reaktionen');
  await pause(150);
  const soll = [{ typ: 'reaktion', von: anna.stand.ich, welche: 2 }, { typ: 'reaktion', von: ben.stand.ich, welche: 5 }];
  for (const c of [anna, ben]) assert.deepEqual(rufe(c).sort((a, b) => a.von - b.von), soll);
  assert.equal(ben.alles.length, staende + 2, 'kein neuer Stand');
  const fremd = new Client(server, code);
  await pause(150);
  fremd.sende({ typ: 'reaktion', welche: 1 });
  await pause(150);
  assert.equal(rufe(anna).length, 2, 'nur wer am Tisch sitzt');
  await fremd.trenne();
});

test('Abgelehnt: fremde Seite, unbekannter Code, kaputte Nachrichten', async () => {
  const { code } = await server.neueLobby();
  assert.ok((await server.neueLobby('https://boese.example')).fehler);
  assert.equal(await new Client(server, code, { name: 'X', origin: 'https://boese.example' }).zu, 1006);
  assert.equal(await new Client(server, 'ZZZZZZ', { name: 'X' }).zu, 4004);
  assert.equal(await new Client(server, 'abc', { name: 'X' }).zu, 4004);
  const c = await new Client(server, code, { name: 'Anna' }).da(), vorher = JSON.stringify(c.stand);
  const kaputt = ['', '{', '[]', 'null', '7', '{"typ":"constructor"}', '{"typ":"__proto__"}', '{"typ":["beitreten"]}', JSON.stringify({ typ: 'beitreten', name: 'x'.repeat(600) })];
  for (const k of kaputt) c.sende(k);
  await c.bis(() => c.fehler.length === kaputt.length, 'alle abgelehnt');
  assert.equal(JSON.stringify(c.stand), vorher);
  for (let i = 0; i < 40; i++) c.sende('{');
  assert.equal(await c.zu, 4029, 'zu viele Nachrichten');
});

test('Aufräumen: offene Seiten halten die Lobby, danach ist alles weg', async () => {
  const { code } = await server.neueLobby();
  const c = await new Client(server, code, { name: 'Anna' }).da();
  const puls = setInterval(() => c.sende('ping'), 400);
  await pause(3500);
  assert.equal(c.ende, null, 'Lobby lebt, solange die Seite offen ist');
  clearInterval(puls);
  assert.equal(await c.zu, 4004);
  assert.equal(await new Client(server, code, { token: c.token }).zu, 4004);
});

test('Bremse gegen das Durchprobieren von Codes', async () => {
  const codes = await Promise.all(Array.from({ length: 70 }, () => new Client(server, Raum.neuerCode(), { name: 'X' }).zu));
  assert.ok(codes.filter((x) => x === 4004).length <= 60);
  assert.ok(codes.includes(4029));
  assert.match((await server.neueLobby()).fehler, /Minute/, 'auch neue Lobbys erst später wieder');
});
