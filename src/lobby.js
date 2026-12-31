import { DurableObject } from 'cloudflare:workers';
import * as Raum from './raum.js';
import { Regelfehler } from './regelfehler.js';

// Eine Lobby = ein Durable Object. Hier stehen nur Verbindungen, Speicher und Wecker; die Regeln sind in raum.js.
// Zwischen zwei Nachrichten kann das Objekt aus dem Arbeitsspeicher fliegen (Hibernation). Deshalb liegt der Stand
// nach jeder Änderung im Speicher, und an jeder Verbindung hängt nur die Nummer des Spielers.

const VERBINDUNGEN = 32;                    // je Lobby, reicht für 8 Spieler mit mehreren Geräten
const LAENGE = 512;                         // Zeichen je Nachricht
const BREMSE = { anzahl: 30, ms: 10_000 };  // Nachrichten je Verbindung
const REAKTIONEN = 6;                       // so viele Emojis bietet die Seite an, geschickt wird nur die Nummer
const REAKTION_ALLE = 1000;                 // ms zwischen zwei Reaktionen eines Spielers

export const ENDE = { entfernt: 4003, unbekannt: 4004, voll: 4013, zuviel: 4029, verlassen: 4000 };

const BEFEHLE = {
  verlassen: (raum, id, n, jetzt) => Raum.verlassen(raum, id, jetzt),
  entfernen: (raum, id, n, jetzt) => Raum.entfernen(raum, id, n.spieler, jetzt),
  bot: (raum, id, n, jetzt) => Raum.botDazu(raum, id, jetzt),
  einstellen: (raum, id, n, jetzt) => Raum.einstellen(raum, id, n, jetzt),
  starten: (raum, id, n, jetzt) => Raum.starten(raum, id, jetzt),
  aktion: (raum, id, n, jetzt) => Raum.aktion(raum, id, n, jetzt),
  weiterspielen: (raum, id, n, jetzt) => Raum.weiterspielen(raum, id, jetzt),
  nachkaufen: (raum, id, n, jetzt) => Raum.nachkaufen(raum, id, jetzt),
  zeigen: (raum, id, n, jetzt) => Raum.zeigen(raum, id, jetzt),
};

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.takt = new Map();
    this.reagiert = new Map();
    this.test = env.TESTZEITEN ? JSON.parse(env.TESTZEITEN) : {};   // nur in den Tests gesetzt: kürzere Fristen
    // Lebenszeichen der offenen Seiten beantwortet Cloudflare selbst, ohne das Objekt zu wecken
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  /* ---------- Speicher ---------- */

  lade() {
    if (this.raum) return this.raum;
    const raum = this.ctx.storage.kv.get('raum');
    if (!raum) return null;
    Raum.ergaenze(raum);
    // Nach einem Neustart können Verbindungen weg sein, ohne dass jemand Bescheid gesagt hat
    const da = new Set(this.offene().map(nummer));
    for (const s of raum.spieler) Raum.setzeVerbunden(raum, s.id, da.has(s.id), Date.now());
    return (this.raum = raum);
  }

  // Erst speichern, dann senden
  async sichere() {
    this.ctx.storage.kv.put('raum', this.raum);
    const termin = Raum.naechsterTermin(this.raum);
    if (termin !== this.wecker) await this.ctx.storage.setAlarm(this.wecker = termin);
    this.sendeStand();
  }

  async anlegen(code) {
    if (this.lade()) return false;
    this.raum = Raum.neuerRaum(code, Date.now(), this.test);
    await this.sichere();
    return true;
  }

  /* ---------- Verbindungen ---------- */

  offene() { return this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN); }

  sendeStand() {
    const jetzt = Date.now();
    for (const ws of this.offene()) {
      const id = nummer(ws);
      if (id === null) continue;
      if (Raum.finde(this.raum, id)) sende(ws, Raum.sichtFuer(this.raum, id, jetzt));
      else schliesse(ws, ENDE.entfernt, 'entfernt');
    }
  }

  async fetch() {
    if (!this.lade()) return new Response(null, { status: 404 });
    if (this.offene().length >= VERBINDUNGEN) return new Response(null, { status: 503 });
    const { 0: aussen, 1: innen } = new WebSocketPair();
    this.ctx.acceptWebSocket(innen);
    innen.serializeAttachment({ id: null });
    return new Response(null, { status: 101, webSocket: aussen });
  }

  async webSocketMessage(ws, text) {
    if (this.zuSchnell(ws)) return schliesse(ws, ENDE.zuviel, 'zu viele Nachrichten');
    const nachricht = lies(text);
    if (!nachricht) return sende(ws, { typ: 'fehler', text: 'Diese Nachricht ist ungültig.' });
    const raum = this.lade();
    if (!raum) return schliesse(ws, ENDE.unbekannt, 'unbekannt');
    const jetzt = Date.now();
    try {
      const id = nummer(ws);
      if (nachricht.typ === 'beitreten') {
        if (id !== null) return;
        const s = Raum.beitreten(raum, nachricht, jetzt);
        ws.serializeAttachment({ id: s.id });
        Raum.setzeVerbunden(raum, s.id, true, jetzt);
        sende(ws, { typ: 'sitz', token: s.token });   // nur an diese eine Verbindung
      } else {
        if (id === null || !Raum.finde(raum, id)) return;
        if (nachricht.typ === 'reaktion') return this.reaktion(id, nachricht.welche, jetzt);
        BEFEHLE[nachricht.typ](raum, id, nachricht, jetzt);
        if (nachricht.typ === 'verlassen') for (const x of this.offene()) if (nummer(x) === id) schliesse(x, ENDE.verlassen, 'verlassen');
      }
      raum.lebenszeichen = jetzt;
      await this.sichere();
    } catch (fehler) {
      if (fehler instanceof Regelfehler) return sende(ws, { typ: 'fehler', text: fehler.message });
      this.raum = null;   // halb geänderten Stand verwerfen, der gespeicherte gilt
      console.error('Fehler bei', nachricht.typ, fehler?.name);   // nie den Inhalt: Er könnte Karten enthalten
      sende(ws, { typ: 'fehler', text: 'Das hat nicht geklappt. Bitte noch einmal versuchen.' });
    }
  }

  async webSocketClose(ws) {
    schliesse(ws);   // Abschied beantworten, sonst wartet der Browser darauf
    this.takt.delete(ws);
    const id = nummer(ws), raum = this.lade();
    if (!raum || id === null) return;
    if (this.offene().some((x) => x !== ws && nummer(x) === id)) return;   // noch auf einem anderen Gerät da
    if (!Raum.finde(raum, id)) return;
    const jetzt = Date.now();
    Raum.setzeVerbunden(raum, id, false, jetzt);
    raum.lebenszeichen = jetzt;
    await this.sichere();
  }

  async webSocketError(ws) { await this.webSocketClose(ws); }

  // Geht einmal an alle und wird nirgends gespeichert
  reaktion(id, welche, jetzt) {
    if (!Number.isInteger(welche) || welche < 0 || welche >= REAKTIONEN || jetzt - (this.reagiert.get(id) ?? 0) < REAKTION_ALLE) return;
    this.reagiert.set(id, jetzt);
    for (const ws of this.offene()) if (nummer(ws) !== null) sende(ws, { typ: 'reaktion', von: id, welche });
  }

  zuSchnell(ws) {
    const jetzt = Date.now();
    let t = this.takt.get(ws);
    if (!t || jetzt - t.ab > BREMSE.ms) this.takt.set(ws, t = { ab: jetzt, n: 0 });
    return ++t.n > (this.test.nachrichten ?? BREMSE.anzahl);
  }

  /* ---------- Wecker ---------- */

  async alarm() {
    this.wecker = null;
    const raum = this.lade();
    if (!raum) return;
    const jetzt = Date.now();
    // Offene Seiten zählen als Lebenszeichen
    const pings = this.offene().map((ws) => this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0);
    raum.lebenszeichen = Math.max(raum.lebenszeichen, ...pings);
    if (Raum.aufraeumFrist(raum) <= jetzt) return this.loesche();
    Raum.erledige(raum, jetzt);
    await this.sichere();
  }

  async loesche() {
    for (const ws of this.ctx.getWebSockets()) schliesse(ws, ENDE.unbekannt, 'gelöscht');
    this.raum = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}

/* ---------- Helfer ---------- */

const nummer = (ws) => ws.deserializeAttachment()?.id ?? null;
const sende = (ws, inhalt) => { try { ws.send(JSON.stringify(inhalt)); } catch { /* schon zu */ } };
const schliesse = (ws, code, grund) => { try { ws.close(code, grund); } catch { /* schon zu */ } };

function lies(text) {
  if (typeof text !== 'string' || text.length > LAENGE) return null;
  try {
    const n = JSON.parse(text);
    const bekannt = n && typeof n === 'object' && !Array.isArray(n) && typeof n.typ === 'string'
      && (n.typ === 'beitreten' || n.typ === 'reaktion' || Object.hasOwn(BEFEHLE, n.typ));
    return bekannt ? n : null;
  } catch { return null; }
}
