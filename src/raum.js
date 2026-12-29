// Eine Lobby als reine Funktionen: Sitze, Host, Einstellungen, Fristen. Kein Netzwerk, keine Uhr:
// Die Zeit kommt immer als „jetzt“ von außen. Alles in „raum“ ist einfaches JSON und wird so gespeichert.

export class Regelfehler extends Error {}
export const verbiete = (text) => { throw new Regelfehler(text); };

export const PLAETZE = 8;
export const NAME_LAENGE = 16;
const SEKUNDE = 1000, MINUTE = 60 * SEKUNDE;

export const ZEITEN = {
  zug: 60 * SEKUNDE,          // Zugzeit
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
    spieler: [],            // { id, token, name, platz, chips, verbunden, getrenntSeit, aussetzen }
    naechsteId: 1,
    laeuft: false,          // vom Host gestartet
    lebenszeichen: jetzt,
  };
}

export const finde = (raum, id) => raum.spieler.find((s) => s.id === id) ?? null;
const pruefeHost = (raum, id) => { if (raum.host !== id) verbiete('Das kann nur der Host.'); };

// Mit bekanntem Token zurück auf den alten Platz, sonst auf einen neuen
export function beitreten(raum, { name, token }, jetzt) {
  const alt = typeof token === 'string' && token ? raum.spieler.find((s) => s.token === token) : null;
  if (alt) return alt;
  const sauber = saubererName(name);
  if (!sauber) verbiete('Bitte gib einen Spitznamen ein.');
  const belegt = new Set(raum.spieler.map((s) => s.platz));
  const platz = Array.from({ length: PLAETZE }, (_, i) => i).find((i) => !belegt.has(i));
  if (platz === undefined) verbiete('Der Tisch ist voll.');
  const neu = {
    id: raum.naechsteId++, token: neuesToken(), name: freierName(raum, sauber), platz,
    chips: raum.einstellungen.startchips, verbunden: true, getrenntSeit: null, aussetzen: false,
  };
  raum.spieler.push(neu);
  raum.host ??= neu.id;
  return neu;
}

export function setzeVerbunden(raum, id, da, jetzt) {
  const s = finde(raum, id);
  if (!s || s.verbunden === da) return;
  s.verbunden = da;
  s.getrenntSeit = da ? null : jetzt;
}

// Nächster Host: wer am längsten dabei ist, Verbundene zuerst
function nachruecken(raum) {
  const andere = raum.spieler.filter((s) => s.id !== raum.host);
  raum.host = (andere.find((s) => s.verbunden) ?? andere[0])?.id ?? null;
}

export function verlassen(raum, id) {
  const s = finde(raum, id);
  if (!s) return;
  if (raum.host === id) nachruecken(raum);
  raum.spieler = raum.spieler.filter((x) => x !== s);
}

export function entfernen(raum, id, ziel) {
  pruefeHost(raum, id);
  if (ziel === id || !finde(raum, ziel)) verbiete('Diesen Spieler gibt es nicht.');
  verlassen(raum, ziel);
}

export function einstellen(raum, id, { startchips, klein, gross }) {
  pruefeHost(raum, id);
  if (![startchips, klein, gross].every(Number.isSafeInteger)) verbiete('Bitte nur ganze Zahlen eingeben.');
  if (klein < 1 || gross < klein) verbiete('Der Big Blind muss mindestens so groß sein wie der Small Blind.');
  if (startchips < 2 * gross) verbiete('Die Startchips müssen für mindestens zwei Big Blinds reichen.');
  if (startchips > 1_000_000) verbiete('Höchstens 1.000.000 Startchips.');
  raum.einstellungen = { startchips, klein, gross };
  if (!raum.laeuft) for (const s of raum.spieler) s.chips = startchips;
}

/* ---------- Fristen: Es gibt nur einen Wecker, also zählt immer der nächste Termin ---------- */

function hostFrist(raum) {
  const host = finde(raum, raum.host);
  if (!host || host.verbunden || !raum.spieler.some((s) => s.verbunden)) return Infinity;
  return host.getrenntSeit + raum.zeiten.host;
}

export const aufraeumFrist = (raum) => raum.lebenszeichen + raum.zeiten.verlassen;
export const naechsterTermin = (raum) => Math.min(hostFrist(raum), aufraeumFrist(raum));

// Erledigt, was bis „jetzt“ fällig ist. Das Löschen übernimmt lobby.js.
export function erledige(raum, jetzt) {
  if (hostFrist(raum) <= jetzt) nachruecken(raum);
}

/* ---------- Sicht: das Einzige, was den Server verlässt ---------- */

// Positivliste: Jede Nachricht wird neu aufgebaut, der gespeicherte Raum wird nie als Ganzes gesendet.
export function sichtFuer(raum, id, jetzt) {
  return {
    typ: 'stand',
    code: raum.code,
    ich: id,
    host: raum.host,
    laeuft: raum.laeuft,
    einstellungen: { ...raum.einstellungen },
    spieler: raum.spieler.map((s) => ({
      id: s.id, name: s.name, platz: s.platz, chips: s.chips, verbunden: s.verbunden, aussetzen: s.aussetzen,
    })),
  };
}
