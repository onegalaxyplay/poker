// So wie veröffentlicht, also ohne den Schalter für den lokalen Server: Über http gibt es nur die Umleitung
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client, starteServer } from './hilfe.js';

test('Unverschlüsselt gibt es weder Seite noch Lobby', async () => {
  const server = await starteServer({}, 'nein');
  try {
    for (const [pfad, method] of [['/', 'GET'], ['/api/lobby', 'POST']]) {
      const antwort = await fetch(server.adresse + pfad, { method, redirect: 'manual', headers: { Origin: server.adresse } });
      assert.equal(antwort.status, 301, pfad);
      assert.equal(await antwort.text(), '');
    }
    assert.equal(await new Client(server, 'ABCDEF', { name: 'X' }).zu, 1006);
  } finally { await server.stopp(); }
});
