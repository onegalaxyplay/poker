// Eine Runde Texas Hold'em No-Limit als reine Funktionen. Der Stand ist einfaches JSON.
// Jede Funktion prüft zuerst alles und ändert erst danach, ein Regelfehler lässt den Stand also unberührt.

import { besteFuenf, bewerte, inWorten } from './karten.js';
import { verbiete } from './regelfehler.js';

const STRASSEN = ['preflop', 'flop', 'turn', 'river'];

// Wer noch um den Pot spielt, und wer davon noch setzen kann
const dabei = (r) => r.spieler.filter((s) => !s.raus);
const kannSetzen = (s) => !s.raus && s.chips > 0;
const nach = (r, i) => (i + 1) % r.spieler.length;

/* ---------- Start ---------- */

// sitze: [{ id, name, platz, chips }], nach Platz sortiert, mindestens zwei. deck: gemischt, gezogen wird von hinten.
export function neueRunde({ nummer, sitze, button, klein, gross, deck }) {
  const r = {
    nummer,
    zug: nummer * 1000,       // zählt bei jedem Zug weiter und ist über alle Runden eindeutig
    klein, gross,
    deck: [...deck],
    tisch: [],
    strasse: 'preflop',
    // einsatz: in dieser Setzrunde, gesamt: in der ganzen Runde
    spieler: sitze.map(({ id, name, platz, chips }) => ({ id, name, platz, chips, karten: [], einsatz: 0, gesamt: 0, raus: false, gehandelt: false })),
    hoch: gross,              // so viel muss man in dieser Setzrunde bringen
    schritt: gross,           // Größe der letzten vollen Erhöhung
    offen: false,             // alle All-in: Hände liegen offen, es kommen nur noch Karten
    verlauf: [],
    ergebnis: null,
  };
  const n = r.spieler.length;
  r.button = r.spieler.findIndex((s) => s.platz === button);
  // Zu zweit ist der Button Small Blind
  r.sb = n === 2 ? r.button : nach(r, r.button);
  r.bb = nach(r, r.sb);
  setze(r, r.spieler[r.sb], klein, 'Small Blind');
  setze(r, r.spieler[r.bb], gross, 'Big Blind');
  for (let k = 0; k < 2; k++) for (let i = 1; i <= n; i++) r.spieler[(r.button + i) % n].karten.push(r.deck.pop());
  weiterNach(r, r.bb);
  return r;
}

function setze(r, s, betrag, art) {
  const b = Math.min(betrag, s.chips);
  s.chips -= b; s.einsatz += b; s.gesamt += b;
  notiere(r, s, s.chips === 0 && b > 0 ? 'All-in' : art, s.einsatz);
}
const notiere = (r, s, art, betrag = 0) => r.verlauf.push({ name: s.name, art, betrag });

/* ---------- Wer ist dran, was darf er ---------- */

const amZug = (r) => (r.ergebnis || r.offen ? null : r.spieler[r.dran]);

// Kann sonst niemand mehr setzen, muss man nur mit dem höchsten fremden Einsatz mithalten
function zuBringen(r, s) {
  const andere = dabei(r).filter((x) => x !== s);
  return andere.some(kannSetzen) ? r.hoch : Math.max(...andere.map((x) => x.einsatz));
}
const mussHandeln = (r, s) => kannSetzen(s) && (dabei(r).some((x) => x !== s && kannSetzen(x))
  ? !s.gehandelt || s.einsatz < r.hoch
  : s.einsatz < zuBringen(r, s));

// call: so viel kostet Mitgehen. min/max: „Raise auf“, null = nicht erlaubt
export function moeglich(r, id) {
  const s = amZug(r);
  if (!s || s.id !== id) return null;
  const call = Math.min(s.chips, Math.max(0, zuBringen(r, s) - s.einsatz));
  const alles = s.einsatz + s.chips;
  // Wer schon gehandelt hat, darf nur wieder erhöhen, wenn seitdem mindestens eine volle Erhöhung dazukam.
  // Ein kürzeres All-in öffnet die Setzrunde also nicht neu.
  const darf = alles > r.hoch && (!s.gehandelt || r.hoch - s.einsatz >= r.schritt) && dabei(r).some((x) => x !== s && kannSetzen(x));
  return { check: call === 0, call, min: darf ? Math.min(alles, r.hoch + r.schritt) : null, max: darf ? alles : null };
}

export function handle(r, id, { art, betrag }) {
  const m = moeglich(r, id), s = amZug(r);
  if (!m) verbiete('Du bist gerade nicht dran.');
  if (art === 'fold') {
    s.raus = true;
    notiere(r, s, 'Fold');
  } else if (art === 'check') {
    if (!m.check) verbiete('Check geht nicht, es liegt ein Einsatz.');
    notiere(r, s, 'Check');
  } else if (art === 'call') {
    if (m.check) verbiete('Es gibt nichts mitzugehen.');
    setze(r, s, m.call, 'Call');
  } else if (art === 'raise') {
    if (m.max === null) verbiete('Hier ist kein Raise möglich.');
    if (!Number.isSafeInteger(betrag) || betrag > m.max || betrag < m.min) verbiete(m.min === m.max ? `Hier geht nur All-in mit ${m.max}.` : `Ein Raise geht von ${m.min} bis ${m.max}.`);
    const voll = betrag - r.hoch;
    setze(r, s, betrag - s.einsatz, r.hoch === 0 ? 'Einsatz' : 'Raise');
    if (voll >= r.schritt) r.schritt = voll;
    r.hoch = betrag;
  } else verbiete('Diese Aktion gibt es nicht.');
  s.gehandelt = true;
  weiterNach(r, r.dran);
}

// Zugzeit vorbei: Check, wenn es geht, sonst Fold
export function verpasst(r) {
  const s = amZug(r);
  handle(r, s.id, { art: moeglich(r, s.id).check ? 'check' : 'fold' });
  return s.id;
}

// Jemand steht mitten in der Runde auf: Die Hand ist raus, der Einsatz bleibt im Pot
export function aufstehen(r, id) {
  const i = r.spieler.findIndex((s) => s.id === id), s = r.spieler[i];
  if (!s || r.ergebnis) return;
  s.weg = true;
  if (s.raus) return;
  s.raus = true;
  notiere(r, s, 'ist weg');
  if (dabei(r).length === 1 || (!r.offen && (r.dran === i || !r.spieler.some((x) => mussHandeln(r, x))))) weiterNach(r, r.dran);
}

/* ---------- Ablauf ---------- */

function weiterNach(r, i) {
  r.zug++;
  if (dabei(r).length === 1) return beende(r);
  if (r.offen) return;
  for (let k = 1; k <= r.spieler.length; k++) {
    const j = (i + k) % r.spieler.length;
    if (mussHandeln(r, r.spieler[j])) { r.dran = j; return; }
  }
  schliesseSetzrunde(r);
}

function schliesseSetzrunde(r) {
  sammle(r);
  if (r.strasse === 'river') return beende(r);
  if (dabei(r).filter(kannSetzen).length < 2) { r.offen = true; r.dran = null; return; }
  naechsteStrasse(r);
  weiterNach(r, r.button);
}

// Einsätze in den Pot. Was niemand mitgegangen ist, geht zurück.
function sammle(r) {
  const [a, b] = [...r.spieler].sort((x, y) => y.einsatz - x.einsatz);
  if (a.einsatz > b.einsatz && !a.raus) {
    const zurueck = a.einsatz - b.einsatz;
    a.chips += zurueck; a.gesamt -= zurueck;
  }
  for (const s of r.spieler) { s.einsatz = 0; s.gehandelt = false; }
  r.hoch = 0;
  r.schritt = r.gross;
}

// Eine Karte vorher wegzulegen ändert am Zufall nichts, deshalb gibt es hier keine Brennkarten
function naechsteStrasse(r) {
  r.strasse = STRASSEN[STRASSEN.indexOf(r.strasse) + 1];
  for (let n = r.strasse === 'flop' ? 3 : 1; n > 0; n--) r.tisch.push(r.deck.pop());
}

// Alle All-in: die nächsten Tischkarten, nach dem River das Ergebnis
export function deckeAuf(r) {
  if (!r.offen || r.ergebnis) return;
  r.zug++;
  if (r.strasse === 'river') beende(r); else naechsteStrasse(r);
}

/* ---------- Pots ---------- */

// Haupt- und Side Pots aus den Einsätzen: Jede Stufe kann nur gewinnen, wer so viel eingezahlt hat
export function pots(spieler) {
  const liste = [];
  let unten = 0;
  for (const stufe of [...new Set(spieler.filter((s) => !s.raus && s.gesamt > 0).map((s) => s.gesamt))].sort((a, b) => a - b)) {
    const betrag = spieler.reduce((n, s) => n + Math.max(0, Math.min(s.gesamt, stufe) - unten), 0);
    liste.push({ betrag, ids: spieler.filter((s) => !s.raus && s.gesamt >= stufe).map((s) => s.id) });
    unten = stufe;
  }
  // Wer mehr eingezahlt hat als alle Verbliebenen und dann raus ist, lässt das im letzten Pot
  const rest = spieler.reduce((n, s) => n + Math.max(0, s.gesamt - unten), 0);
  if (rest && liste.length) liste.at(-1).betrag += rest;
  return liste;
}
export const potGesamt = (r) => r.spieler.reduce((n, s) => n + s.gesamt, 0);

function beende(r) {
  sammle(r);
  r.dran = null;
  const showdown = dabei(r).length > 1;
  const wert = new Map(dabei(r).map((s) => [s.id, showdown ? bewerte([...s.karten, ...r.tisch]).punkte : 0]));
  const gewinn = new Map();
  // ab dem Platz links vom Button
  const reihe = r.spieler.map((_, i) => r.spieler[(r.button + 1 + i) % r.spieler.length].id);
  const verteilt = pots(r.spieler).map(({ betrag, ids }) => {
    const best = Math.max(...ids.map((id) => wert.get(id)));
    const sieger = reihe.filter((id) => ids.includes(id) && wert.get(id) === best);
    const teil = Math.floor(betrag / sieger.length);
    sieger.forEach((id, i) => gewinn.set(id, (gewinn.get(id) ?? 0) + teil + (i === 0 ? betrag - teil * sieger.length : 0)));
    return { betrag, sieger };
  });
  for (const s of r.spieler) s.chips += gewinn.get(s.id) ?? 0;
  r.ergebnis = {
    showdown,
    pots: verteilt,
    gewinne: [...gewinn].map(([id, betrag]) => {
      const s = r.spieler.find((x) => x.id === id), alle = [...s.karten, ...r.tisch];
      return { id, name: s.name, betrag, hand: showdown ? inWorten(alle) : null, karten: showdown ? besteFuenf(alle) : [] };
    }),
  };
}
