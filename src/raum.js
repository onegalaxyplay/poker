// Eine Lobby als reine Funktionen: Sitze, Host, Einstellungen, Fristen. Kein Netzwerk, keine Uhr:
// Die Zeit kommt immer als „jetzt“ von außen. Alles in „raum“ ist einfaches JSON und wird so gespeichert.

import { BOTS, entscheide } from './bot.js';
import { inWorten, mischen, neuesDeck } from './karten.js';
import * as Poker from './poker.js';
import { verbiete } from './regelfehler.js';

export const PLAETZE = 8;
export const NAME_LAENGE = 16;
const SEKUNDE = 1000, MINUTE = 60 * SEKUNDE;

export const ZEITEN = {
  zug: 60 * SEKUNDE,          // Zugzeit
  bot: SEKUNDE,               // Bots „überlegen“ ein- bis zweieinhalbmal so lang, damit man mitkommt
  aufdecken: 1.6 * SEKUNDE,   // alle All-in: Abstand zwischen den Tischkarten
  ergebnis: 8 * SEKUNDE,      // Ergebnis stehen lassen, dann nächste Runde
  anlauf: 3 * SEKUNDE,        // wieder genug Spieler: kurz warten, dann geht es weiter
  host: 2 * MINUTE,           // Host ohne Verbindung: danach rückt jemand nach
  verlassen: 120 * MINUTE,    // niemand mehr da: Lobby löschen
};

/* ---------- Codes und Namen ---------- */

// Ohne 0/O und 1/I/L
const ZEICHEN = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_MUSTER = new RegExp(`^[${ZEICHEN}]{6}$`);

export function neuerCode() {
  let code = '';
  while (code.length < 6) {
    const [x] = crypto.getRandomValues(new Uint8Array(1));
    if (x < 248) code += ZEICHEN[x % 31];   // 248 = 8 · 31, sonst kämen manche Zeichen öfter vor
  }
  return code;
}

const neuesToken = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');

// Ohne Steuer- und unsichtbare Zeichen, Leerraum zusammengefasst, gekürzt nach sichtbaren Zeichen
export function saubererName(roh) {
  if (typeof roh !== 'string') return '';
  const text = roh.normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/gu, ' ').trim();
  return [...new Intl.Segmenter('de').segment(text)].slice(0, NAME_LAENGE).map((x) => x.segment).join('').slice(0, 4 * NAME_LAENGE).trim();
}

function freierName(raum, name) {
  const belegt = new Set(raum.spieler.map((s) => s.name.toLowerCase()));
  if (!belegt.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) if (!belegt.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`;
}

/* ---------- Lobby ---------- */

export function neuerRaum(code, jetzt, zeiten = {}) {
  return {
    code,
    zeiten: { ...ZEITEN, ...zeiten },
    einstellungen: { startchips: 1000, klein: 5, gross: 10 },
    host: null,
    spieler: [],            // { id, token, name, platz, chips, bekommen, kaeufe, verbunden, getrenntSeit, aussetzen }, Bots dazu { bot: { mut } }
    gegangen: [],           // { name, bilanz, kaeufe }: wer mit Gewinn oder Verlust aufgestanden ist
    groessterPot: null,     // { betrag, namen, hand }
    naechsteId: 1,
    laeuft: false,          // vom Host gestartet
    nummer: 0,              // der wievielten Runde
    button: null, letzterBB: null,   // Plätze, nicht Spieler: So wandern sie auch weiter, wenn jemand geht
    runde: null,
    frist: null,            // { art: 'zug' | 'aufdecken' | 'runde', um }, es läuft immer höchstens eine
    lebenszeichen: jetzt,
  };
}

export const finde = (raum, id) => raum.spieler.find((s) => s.id === id) ?? null;
const pruefeHost = (raum, id) => { if (raum.host !== id) verbiete('Das kann nur der Host.'); };
const menschen = (raum) => raum.spieler.filter((s) => !s.bot);

function setzeHin(raum, mehr, jetzt) {
  const belegt = new Set(raum.spieler.map((s) => s.platz));
  const platz = Array.from({ length: PLAETZE }, (_, i) => i).find((i) => !belegt.has(i));
  if (platz === undefined) verbiete('Der Tisch ist voll.');
  const neu = { id: raum.naechsteId++, platz, chips: raum.einstellungen.startchips, bekommen: raum.einstellungen.startchips, kaeufe: 0, verbunden: true, getrenntSeit: null, aussetzen: false, ...mehr };
  raum.spieler.push(neu);
  if (!neu.bot) raum.host ??= neu.id;
  gleicheAb(raum, jetzt);
  return neu;
}

// Mit bekanntem Token zurück auf den alten Platz, sonst auf einen neuen
export function beitreten(raum, { name, token }, jetzt) {
  const alt = typeof token === 'string' && token ? raum.spieler.find((s) => s.token === token) : null;
  if (alt) return alt;
  const sauber = saubererName(name);
  if (!sauber) verbiete('Bitte gib einen Spitznamen ein.');
  // Am vollen Tisch macht der zuletzt dazugekommene Bot Platz
  const bot = raum.spieler.findLast((s) => s.bot);
  if (bot && raum.spieler.length === PLAETZE) verlassen(raum, bot.id, jetzt);
  return setzeHin(raum, { token: neuesToken(), name: freierName(raum, sauber) }, jetzt);
}

// Ein Bot ist ein Spieler ohne Verbindung und ohne Token. Seine Züge macht fristVorbei().
export function botDazu(raum, id, jetzt) {
  pruefeHost(raum, id);
  const belegt = new Set(raum.spieler.map((s) => s.name.toLowerCase()));
  const { name, mut } = mischen(BOTS).find((b) => !belegt.has(b.name.toLowerCase()));   // mehr Namen als Plätze, einer ist immer frei
  setzeHin(raum, { token: null, name, bot: { mut } }, jetzt);
}

export function setzeVerbunden(raum, id, da, jetzt) {
  const s = finde(raum, id);
  if (!s || s.bot || s.verbunden === da) return;
  s.verbunden = da;
  s.getrenntSeit = da ? null : jetzt;
}

// Nächster Host: wer am längsten dabei ist, Verbundene zuerst
function nachruecken(raum) {
  const andere = menschen(raum).filter((s) => s.id !== raum.host);
  raum.host = (andere.find((s) => s.verbunden) ?? andere[0])?.id ?? null;
}

export function verlassen(raum, id, jetzt) {
  const s = finde(raum, id);
  if (!s) return;
  if (raum.host === id) nachruecken(raum);
  raum.spieler = raum.spieler.filter((x) => x !== s);
  if (raum.runde) Poker.aufstehen(raum.runde, id);
  merkeAbgang(raum, s);
  gleicheAb(raum, jetzt);
}

export function entfernen(raum, id, ziel, jetzt) {
  pruefeHost(raum, id);
  if (ziel === id || !finde(raum, ziel)) verbiete('Diesen Spieler gibt es nicht.');
  verlassen(raum, ziel, jetzt);
}

export function einstellen(raum, id, { startchips, klein, gross }) {
  pruefeHost(raum, id);
  if (![startchips, klein, gross].every(Number.isSafeInteger)) verbiete('Bitte nur ganze Zahlen eingeben.');
  if (klein < 1 || gross < klein) verbiete('Der Big Blind muss mindestens so groß sein wie der Small Blind.');
  if (startchips < 2 * gross) verbiete('Die Startchips müssen für mindestens zwei Big Blinds reichen.');
  if (startchips > 1_000_000) verbiete('Höchstens 1.000.000 Startchips.');
  raum.einstellungen = { startchips, klein, gross };
  if (!raum.laeuft) for (const s of raum.spieler) s.chips = s.bekommen = startchips;
}

/* ---------- Bilanz: Chips minus alles, was jemand am Tisch bekommen hat ---------- */

// Einsätze der laufenden Runde zählen noch als eigene, sonst schwankte die Bilanz mit jedem Zug
function bilanz(raum, s) {
  const r = raum.runde, hand = r && !r.ergebnis && r.spieler.find((x) => x.id === s.id);
  return s.chips + (hand ? hand.gesamt : 0) - s.bekommen;
}

// Wer aufsteht, bleibt in der Bilanz, mit gleichem Namen als ein Eintrag. Einsätze der laufenden Runde sind verloren.
// Zusammen ergeben alle nach jeder Runde 0.
function merkeAbgang(raum, s) {
  const mehr = s.chips - s.bekommen;
  if (!mehr) return;
  const alt = raum.gegangen.find((x) => x.name.toLowerCase() === s.name.toLowerCase());
  if (alt) { alt.bilanz += mehr; alt.kaeufe += s.kaeufe; } else raum.gegangen.push({ name: s.name, bilanz: mehr, kaeufe: s.kaeufe });
}

function merkePot(raum, r) {
  const betrag = Poker.potGesamt(r), { gewinne } = r.ergebnis;
  if (betrag > (raum.groessterPot?.betrag ?? 0)) raum.groessterPot = { betrag, namen: gewinne.map((g) => g.name), hand: gewinne.length === 1 ? gewinne[0].hand : null };
}

function neueChips(raum, s) {
  s.chips = raum.einstellungen.startchips;
  s.bekommen += s.chips;
  s.kaeufe++;
}

// Gespeicherte Lobbys von vor der Bilanz: Sie zählt dort ab jetzt
export function ergaenze(raum) {
  raum.gegangen ??= [];
  raum.groessterPot ??= null;
  for (const s of raum.spieler) { s.kaeufe ??= 0; s.bekommen ??= bilanz(raum, { ...s, bekommen: 0 }); }
}

/* ---------- Spiel ---------- */

const inRunde = (raum, id) => Boolean(raum.runde && !raum.runde.ergebnis && raum.runde.spieler.some((s) => s.id === id));
// Bots kaufen von selbst nach, sind also immer bereit
const spielbereit = (raum) => raum.spieler.filter((s) => s.bot || (s.chips > 0 && !s.aussetzen)).sort((a, b) => a.platz - b.platz);
// Ohne einen Menschen am Tisch hören die Bots auf, sonst spielten sie allein weiter
const genugDa = (raum) => { const da = spielbereit(raum); return da.length > 1 && da.some((s) => !s.bot); };

export function starten(raum, id, jetzt) {
  pruefeHost(raum, id);
  if (raum.laeuft) return;
  if (!genugDa(raum)) verbiete('Ihr braucht mindestens zwei Spieler.');
  raum.laeuft = true;
  neueRunde(raum, jetzt);
}

export function aktion(raum, id, { art, betrag, zug }, jetzt) {
  // Die Zugnummer schützt vor doppeltem Tippen: Das zweite „Check“ gilt nicht für die nächste Karte
  if (!raum.runde || raum.runde.zug !== zug) return;
  Poker.handle(raum.runde, id, { art, betrag });
  finde(raum, id).aussetzen = false;   // wer spielt, ist offenbar wieder da
  gleicheAb(raum, jetzt);
}

export function weiterspielen(raum, id, jetzt) {
  finde(raum, id).aussetzen = false;
  gleicheAb(raum, jetzt);
}

export function nachkaufen(raum, id, jetzt) {
  const s = finde(raum, id);
  if (s.chips > 0 || inRunde(raum, id)) verbiete('Neue Chips gibt es erst, wenn deine alle sind.');
  neueChips(raum, s);
  s.aussetzen = false;
  gleicheAb(raum, jetzt);
}

function neueRunde(raum, jetzt, deck = mischen(neuesDeck())) {
  if (!genugDa(raum)) { raum.runde = null; raum.frist = null; return; }
  for (const s of raum.spieler) if (s.bot && !s.chips) neueChips(raum, s);
  const sitze = spielbereit(raum);
  const nachPlatz = (platz) => sitze.find((s) => s.platz > platz) ?? sitze[0];
  let button = raum.button === null ? sitze[0] : nachPlatz(raum.button);
  // Zu zweit ist der andere Big Blind. Niemand soll ihn zweimal hintereinander zahlen.
  if (sitze.length === 2 && nachPlatz(button.platz).platz === raum.letzterBB) button = nachPlatz(button.platz);
  raum.button = button.platz;
  raum.nummer++;
  const { klein, gross } = raum.einstellungen;
  raum.runde = Poker.neueRunde({ nummer: raum.nummer, sitze, button: button.platz, klein, gross, deck });
  raum.letzterBB = raum.runde.spieler[raum.runde.bb].platz;
  raum.frist = null;
  gleicheAb(raum, jetzt);
}

// Nach jeder Änderung: Chips übernehmen und die passende Frist stellen
function gleicheAb(raum, jetzt) {
  const r = raum.runde, z = raum.zeiten;
  if (r && !r.abgerechnet) {
    for (const s of raum.spieler) s.chips = r.spieler.find((x) => x.id === s.id && !x.weg)?.chips ?? s.chips;
    r.abgerechnet = Boolean(r.ergebnis);   // danach gehören die Chips wieder dem Raum, etwa zum Nachkaufen
    if (r.ergebnis) merkePot(raum, r);
  }
  if (r && !r.ergebnis) {
    if (raum.frist?.zug !== r.zug) {
      const bot = !r.offen && finde(raum, r.spieler[r.dran].id)?.bot;
      raum.frist = { art: r.offen ? 'aufdecken' : bot ? 'bot' : 'zug', um: jetzt + (r.offen ? z.aufdecken : bot ? bedenkzeit(raum) : z.zug), zug: r.zug };
    }
  } else if (r && raum.frist?.art !== 'runde') {
    raum.frist = { art: 'runde', um: jetzt + z.ergebnis };
  } else if (!r && raum.laeuft) {
    raum.frist = !genugDa(raum) ? null : raum.frist ?? { art: 'runde', um: jetzt + z.anlauf };
  }
}

// Zufällig, damit die Zeit nichts über die Karten verrät. Sind alle Menschen raus, geht es zügig weiter.
function bedenkzeit(raum) {
  const zeit = raum.zeiten.bot ?? ZEITEN.bot;
  const zugesehen = raum.runde.spieler.every((s) => s.raus || finde(raum, s.id)?.bot);
  return Math.round(zeit * (zugesehen ? .7 : 1 + 1.5 * Math.random()));
}

function botZug(raum, jetzt) {
  const r = raum.runde, { id } = r.spieler[r.dran];
  try {
    Poker.handle(r, id, entscheide(sichtFuer(raum, id, jetzt), finde(raum, id).bot.mut));
  } catch (fehler) {
    console.error('Fehler im Zug eines Bots:', fehler?.name);   // ohne Inhalt, er könnte Karten enthalten
    Poker.verpasst(r);                                          // der Tisch soll deswegen nicht stehen bleiben
  }
}

function fristVorbei(raum, jetzt) {
  const { art } = raum.frist;
  if (art === 'runde') return neueRunde(raum, jetzt);
  if (art === 'aufdecken') Poker.deckeAuf(raum.runde);
  if (art === 'bot') botZug(raum, jetzt);
  if (art === 'zug') {
    // Wer die Zugzeit verpasst, setzt ab der nächsten Runde aus, sonst wartet der Tisch jedes Mal wieder
    const s = finde(raum, Poker.verpasst(raum.runde));
    if (s) s.aussetzen = true;
  }
  gleicheAb(raum, jetzt);
}

/* ---------- Fristen: Es gibt nur einen Wecker, also zählt immer der nächste Termin ---------- */

function hostFrist(raum) {
  const host = finde(raum, raum.host);
  if (!host || host.verbunden || !menschen(raum).some((s) => s.verbunden)) return Infinity;
  return host.getrenntSeit + raum.zeiten.host;
}

export const aufraeumFrist = (raum) => raum.lebenszeichen + raum.zeiten.verlassen;
export const naechsterTermin = (raum) => Math.min(raum.frist?.um ?? Infinity, hostFrist(raum), aufraeumFrist(raum));

// Erledigt, was bis „jetzt“ fällig ist. Das Löschen übernimmt lobby.js.
export function erledige(raum, jetzt) {
  if (hostFrist(raum) <= jetzt) nachruecken(raum);
  if (raum.frist && raum.frist.um <= jetzt) fristVorbei(raum, jetzt);
}

/* ---------- Sicht: das Einzige, was den Server verlässt ---------- */

// Positivliste: Jede Nachricht wird neu aufgebaut, der gespeicherte Raum wird nie als Ganzes gesendet.
export function sichtFuer(raum, id, jetzt) {
  const r = raum.runde;
  return {
    typ: 'stand',
    code: raum.code,
    ich: id,
    host: raum.host,
    laeuft: raum.laeuft,
    einstellungen: { startchips: raum.einstellungen.startchips, klein: raum.einstellungen.klein, gross: raum.einstellungen.gross },
    spieler: raum.spieler.map((s) => ({
      id: s.id, name: s.name, bot: Boolean(s.bot), platz: s.platz, chips: s.chips, verbunden: s.verbunden, aussetzen: s.aussetzen,
      bilanz: bilanz(raum, s), kaeufe: s.kaeufe,
      hand: r ? handSicht(r, s.id, id) : null,
    })),
    gegangen: raum.gegangen.map((s) => ({ name: s.name, bilanz: s.bilanz, kaeufe: s.kaeufe })),
    gespielt: raum.nummer - (r && !r.ergebnis ? 1 : 0),
    groessterPot: raum.groessterPot && { betrag: raum.groessterPot.betrag, namen: [...raum.groessterPot.namen], hand: raum.groessterPot.hand },
    runde: r && rundenSicht(r, id),
    // Restzeit statt Uhrzeit: Die Uhren der Handys gehen nicht gleich
    frist: raum.frist && { art: raum.frist.art, rest: Math.max(0, raum.frist.um - jetzt) },
  };
}

// Fremde Karten nur, wenn sie offen auf dem Tisch liegen: beim Showdown oder wenn alle All-in sind
function handSicht(r, wessen, fuer) {
  const s = r.spieler.find((x) => x.id === wessen && !x.weg);
  if (!s) return null;
  const offen = !s.raus && (r.offen || Boolean(r.ergebnis?.showdown));
  const i = r.spieler.indexOf(s);
  return {
    einsatz: s.einsatz, raus: s.raus, allin: !s.raus && !r.ergebnis && s.chips === 0,
    rolle: i === r.button ? (i === r.sb ? 'D/SB' : 'D') : i === r.sb ? 'SB' : i === r.bb ? 'BB' : null,
    karten: wessen === fuer || offen ? [...s.karten] : null,
    worte: wessen === fuer || offen ? inWorten([...s.karten, ...r.tisch]) : null,
  };
}

function rundenSicht(r, id) {
  // Nebenpötte erst zeigen, wenn es wirklich mehrere gibt; offene Einsätze zählen noch nicht dazu
  const stufen = Poker.pots(r.spieler.map((s) => ({ id: s.id, raus: s.raus, gesamt: s.gesamt - s.einsatz }))).map((p) => p.betrag);
  return {
    nummer: r.nummer, zug: r.zug, tisch: [...r.tisch], hoch: r.hoch,
    pot: Poker.potGesamt(r), pots: stufen.length > 1 ? stufen : [],
    dran: r.dran === null ? null : r.spieler[r.dran].id,
    moeglich: Poker.moeglich(r, id),
    verlauf: r.verlauf.slice(-6).map((v) => ({ name: v.name, art: v.art, betrag: v.betrag })),
    ergebnis: r.ergebnis && {
      showdown: r.ergebnis.showdown,
      gewinne: r.ergebnis.gewinne.map((g) => ({ id: g.id, name: g.name, betrag: g.betrag, hand: g.hand, karten: [...g.karten] })),
    },
  };
}
