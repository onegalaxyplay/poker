import { DurableObject } from 'cloudflare:workers';

// Gegen das Durchprobieren von Codes: eine Zählstelle je IP-Adresse. Sie zählt nur im Arbeitsspeicher, gespeichert
// wird nichts. Cloudflares eingebautes „ratelimits“ zählt je Rechner und hat live nicht gegriffen.
// Nicht zu knapp: Freunde im selben WLAN teilen sich eine IP-Adresse.
const ERLAUBT = { anzahl: 60, ms: 60_000 };

export class Bremse extends DurableObject {
  versuche = 0;
  ab = 0;

  zaehle() {
    const jetzt = Date.now();
    if (jetzt - this.ab > ERLAUBT.ms) { this.ab = jetzt; this.versuche = 0; }
    return ++this.versuche <= ERLAUBT.anzahl;
  }
}

// Bei IPv6 gehört einem Anschluss der ganze vordere Teil, sonst hätte jeder beliebig viele Adressen
export const anschluss = (ip) => (ip.includes(':') ? ip.split('::')[0].split(':').slice(0, 4).join(':') : ip);
