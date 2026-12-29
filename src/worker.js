import { anschluss, Bremse } from './bremse.js';
import { Lobby, ENDE } from './lobby.js';
import { CODE_MUSTER, neuerCode } from './raum.js';

export { Bremse, Lobby };

// Hier kommen nur die Startseite und /api/ an, alle anderen Dateien aus public/ liefert Cloudflare direkt aus.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Nie unverschlüsselt: Sonst wären Karten und Sitz-Token unterwegs lesbar
    if (url.protocol === 'http:' && env.LOKAL !== 'ja') {
      url.protocol = 'https:';
      return Response.redirect(url.href, 301);
    }
    if (url.pathname === '/') return env.ASSETS.fetch(request);

    const code = url.pathname.match(/^\/api\/lobby\/([^/]+)$/)?.[1];
    const anlegen = url.pathname === '/api/lobby';
    if (!anlegen && !code) return antwort(404, { fehler: 'Nicht gefunden.' });
    if (!eigeneSeite(request, url)) return antwort(403, { fehler: 'Nicht erlaubt.' });

    const ip = request.headers.get('CF-Connecting-IP') ?? 'unbekannt';
    const ruhig = await objekt(env, env.BREMSE, anschluss(ip)).zaehle();

    if (anlegen) {
      if (request.method !== 'POST') return antwort(405, { fehler: 'Nicht erlaubt.' });
      if (!ruhig) return antwort(429, { fehler: 'Zu viele Versuche. Warte bitte eine Minute.' });
      for (let i = 0; i < 5; i++) {
        const neu = neuerCode();
        if (await objekt(env, env.LOBBY, neu).anlegen(neu)) return antwort(201, { code: neu });
      }
      return antwort(503, { fehler: 'Gerade ist kein Code frei. Bitte noch einmal versuchen.' });
    }

    if (request.headers.get('Upgrade') !== 'websocket') return antwort(426, { fehler: 'Hier geht es nur per WebSocket weiter.' });
    if (!ruhig) return absage(ENDE.zuviel, 'zu viele Versuche');
    if (!CODE_MUSTER.test(code)) return absage(ENDE.unbekannt, 'unbekannt');
    const ergebnis = await objekt(env, env.LOBBY, code).fetch(request);
    if (ergebnis.status === 101) return ergebnis;
    return ergebnis.status === 503 ? absage(ENDE.voll, 'voll') : absage(ENDE.unbekannt, 'unbekannt');
  },
};

// Alles läuft und speichert in der EU, nur der lokale Server kennt das nicht (siehe wrangler.jsonc)
const objekt = (env, art, name) => (env.LOKAL === 'ja' ? art : art.jurisdiction('eu')).getByName(name);

// Nur die eigene Seite darf verbinden: Browser schicken den Origin immer mit, fremde Seiten können ihn nicht fälschen
function eigeneSeite(request, url) {
  try { return new URL(request.headers.get('Origin')).host === url.host; } catch { return false; }
}

// Einen abgelehnten WebSocket kann der Browser nicht lesen, den Grund beim Schließen schon
function absage(code, grund) {
  const { 0: aussen, 1: innen } = new WebSocketPair();
  innen.accept();
  innen.close(code, grund);
  return new Response(null, { status: 101, webSocket: aussen });
}

const antwort = (status, inhalt) => Response.json(inhalt, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
