// Was ein Bot in seinem Zug tut, als reine Funktion. Er bekommt nur sichtFuer(), also genau das,
// was auch ein Mensch auf seinem Platz sieht: die eigenen Karten, den Tisch und die Einsätze.

import { bewerte, neuesDeck } from './karten.js';

// mut: 0 = vorsichtig, 1 = draufgängerisch. Wer oft mitspielt, lernt die Namen kennen.
export const BOTS = [
  { name: 'Ada', mut: .3 }, { name: 'Alan', mut: .55 }, { name: 'Grace', mut: .8 }, { name: 'Konrad', mut: .15 }, { name: 'Hedy', mut: .95 },
  { name: 'Linus', mut: .45 }, { name: 'Margaret', mut: .2 }, { name: 'Tim', mut: .65 }, { name: 'Radia', mut: .4 }, { name: 'Edsger', mut: .75 },
];

const BEWERTUNGEN = 800;   // Hände je Zug: genau genug, und auf Cloudflare bleibt ein Zug unter 10 ms Rechenzeit (Grenze für Workers im Free-Plan)

// Welchen Anteil am Pot die Hand im Schnitt gewinnt: die unbekannten Karten immer wieder zufällig austeilen
export function gewinnchance(karten, tisch, gegner, zufall = Math.random) {
  const bekannt = new Set([...karten, ...tisch]), rest = neuesDeck().filter((k) => !bekannt.has(k));
  const fehlt = 5 - tisch.length, ziehen = fehlt + 2 * gegner, versuche = Math.ceil(BEWERTUNGEN / (gegner + 1));
  let summe = 0;
  for (let n = 0; n < versuche; n++) {
    for (let i = 0; i < ziehen; i++) {
      const j = i + Math.floor(zufall() * (rest.length - i));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    const alle = [...tisch, ...rest.slice(0, fehlt)], meine = bewerte([...karten, ...alle]).punkte;
    let teiler = 1;
    for (let i = fehlt; i < ziehen && teiler; i += 2) {
      const andere = bewerte([...alle, rest[i], rest[i + 1]]).punkte;
      if (andere > meine) teiler = 0; else if (andere === meine) teiler++;
    }
    if (teiler) summe += 1 / teiler;
  }
  return summe / versuche;
}

export function entscheide({ runde: r, spieler, ich, einstellungen: { klein, gross } }, mut, zufall = Math.random) {
  const { check, call, min, max } = r.moeglich, selbst = spieler.find((s) => s.id === ich);
  const gegner = spieler.filter((s) => s !== selbst && s.hand && !s.hand.raus);
  const chance = gewinnchance(selbst.hand.karten, r.tisch, gegner.length, zufall);
  const fair = 1 / (gegner.length + 1);                      // so viel gewinnt eine durchschnittliche Hand
  const staerke = (chance - fair) / (2 * fair);              // 0 = Durchschnitt
  const einzeln = chance ** (1 / gegner.length);             // Chance gegen einen Einzelnen: Um viele Chips bleibt meist nur einer dabei

  // Wer setzt, hat meist etwas: Je größer der fremde Einsatz und je mehr der eigenen Chips er kostet, desto besser muss die Hand sein
  const erhoeht = r.tisch.length > 0 || r.hoch > gross;      // die Blinds selbst zählen nicht als Drohung
  const druck = erhoeht ? Math.min(1, 2 * call / r.pot) : 0, risiko = call / selbst.chips;

  const mitgehen = () => {
    if (check) return { art: 'check' };
    const kommtNoch = gegner.reduce((n, s) => n + Math.min(s.chips, Math.max(0, r.hoch - s.hand.einsatz)), 0);
    const preis = call / (r.pot + call + kommtNoch * (erhoeht ? .5 : 1));
    return { art: chance > preis + (.03 + .1 * druck + .05 * risiko) * (1.4 - mut) * Math.sqrt(2 * fair) ? 'call' : 'fold' };
  };
  if (max === null) return mitgehen();

  const gut = staerke > .17 - .08 * mut && einzeln > .52 + .3 * druck + .3 * risiko - .06 * mut && zufall() < .8;   // manchmal lauern
  const bluff = !gut && gegner.length < 3 && risiko < .1 && zufall() < .03 + .09 * mut;
  if (!gut && !bluff) return mitgehen();

  const anteil = .4 + .5 * zufall() + (gut ? .3 * einzeln : 0);                         // vom Pot, der nach dem Mitgehen daliegt
  const auf = Math.max(min, Math.round((r.hoch + anteil * (r.pot + call)) / klein) * klein);
  if (auf < .5 * max) return { art: 'raise', betrag: auf };
  // Es ginge um fast alle Chips: dann ganz oder gar nicht, und bei kleinem Pot nur mit einer sehr guten Hand
  return gut && einzeln > .72 + .2 * Math.min(1, max / (2 * r.pot)) ? { art: 'raise', betrag: max } : mitgehen();
}
