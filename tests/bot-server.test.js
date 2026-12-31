// Bots am echten lokalen Server: Ihre Züge macht der Wecker, ohne dass jemand etwas schickt
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, pause, starteServer } from './hilfe.js';

let server;
before(async () => { server = await starteServer({ zug: 2500, bot: 25, ergebnis: 150, aufdecken: 40, anlauf: 80, nachrichten: 1000 }); });
after(() => server.stopp());
const runde = (c) => c.stand.runde;

test('Ein Mensch gegen drei Bots: Sie spielen über den Wecker, auch nach einem Neustart, und zeigen keine Karten', async () => {
  const { code } = await server.neueLobby();
  let anna = await new Client(server, code, { name: 'Anna' }).da();
  const gast = await new Client(server, code, { name: 'Gast' }).da();
  gast.sende({ typ: 'bot' });
  await gast.bis((c) => c.fehler.length === 1, 'nur der Host holt Bots');
  assert.equal((gast.sende({ typ: 'verlassen' }), await gast.zu), 4000);
  for (let i = 0; i < 3; i++) anna.sende({ typ: 'bot' });
  await anna.bis((c) => c.stand.spieler.filter((s) => s.bot).length === 3, 'drei Bots');
  anna.sende({ typ: 'starten' });
  const alles = [];
  let neu = false;
  for (let i = 0; i < 200; i++) {
    await anna.bis((c) => runde(c)?.moeglich || (c.ich.chips === 0 && (!runde(c) || runde(c).ergebnis)), 'Anna ist dran');
    if (runde(anna)?.nummer > 8) break;
    if (!runde(anna)?.moeglich) { anna.sende({ typ: 'nachkaufen' }); await anna.bis((c) => c.ich.chips > 0, 'neue Chips'); continue; }
    if (runde(anna).nummer === 4 && !neu) {
      const vorher = [anna.stand.ich, anna.ich.hand.karten, runde(anna).tisch, anna.stand.spieler.map((s) => [s.name, s.chips, s.verbunden])];
      alles.push(...anna.alles);
      await server.neustart();
      anna = await new Client(server, code, { token: anna.token }).da();
      assert.deepEqual([anna.stand.ich, anna.ich.hand.karten, runde(anna).tisch, anna.stand.spieler.map((s) => [s.name, s.chips, s.verbunden])], vorher);
      neu = true;
    }
    const { zug: alt, moeglich } = runde(anna);
    anna.sende({ typ: 'aktion', art: Math.random() < .3 ? 'fold' : moeglich.check ? 'check' : 'call', zug: alt });
    await anna.bis((c) => runde(c).zug !== alt, 'neuer Stand');
  }
  assert.ok(neu && runde(anna).nummer > 8);
  for (const text of [...alles, ...anna.alles]) {
    const s = JSON.parse(text);
    if (s.typ !== 'stand' || !s.runde || s.runde.ergebnis?.showdown || s.frist?.art === 'aufdecken') continue;
    for (const x of s.spieler) if (x.id !== s.ich && x.hand) assert.ok(x.hand.karten === null && x.hand.worte === null, 'Karten eines Bots gesehen');
  }
  // Anna ist weg: Die Bots spielen die Runde zu Ende und hören auf
  await anna.trenne();
  await pause(3500);
  const zurueck = await new Client(server, code, { token: anna.token }).da();
  const { nummer } = runde(zurueck) ?? { nummer: 0 };
  assert.ok(nummer < 12, `ohne Anna weitergespielt bis Runde ${nummer}`);
  assert.doesNotMatch(server.protokoll(), /Fehler im Zug/);
});

test('Turnier am echten Server: endet von selbst mit einem Sieger, danach geht ein neues', async () => {
  const { code } = await server.neueLobby();
  const anna = await new Client(server, code, { name: 'Anna' }).da();
  for (let i = 0; i < 3; i++) anna.sende({ typ: 'bot' });
  anna.sende({ typ: 'einstellen', startchips: 60, klein: 5, gross: 10, steigen: true, turnier: true });
  await anna.bis((c) => c.stand.einstellungen.turnier && c.stand.spieler.length === 4, 'Turnier eingestellt');
  for (let n = 0; n < 2; n++) {
    anna.sende({ typ: 'starten' });
    await anna.bis((c) => c.stand.laeuft, 'Start');
    assert.equal(anna.stand.sieger, null);
    while (await anna.bis((c) => runde(c)?.moeglich || !c.stand.laeuft, 'Zug oder Ende', 20_000) && anna.stand.laeuft) {
      const { zug: alt, moeglich } = runde(anna);
      anna.sende({ typ: 'aktion', art: moeglich.max ? 'raise' : moeglich.check ? 'check' : 'call', betrag: moeglich.max ?? undefined, zug: alt });
      await anna.bis((c) => runde(c)?.zug !== alt, 'neuer Stand');
    }
    const { sieger, spieler, gegangen } = anna.stand;
    assert.ok(spieler.some((s) => s.id === sieger.id && s.name === sieger.name));
    assert.equal(spieler.reduce((m, s) => m + s.chips, 0), 240);
    assert.equal([...spieler, ...gegangen].reduce((m, s) => m + s.bilanz, 0), 0);
  }
  assert.doesNotMatch(server.protokoll(), /Fehler/);
});
