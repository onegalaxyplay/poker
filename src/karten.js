// Karten: Deck, Mischen, Handbewertung. Eine Karte ist ein Text aus Wert und Farbe, etwa "Ts" = Pik Zehn.

export const WERTE = '23456789TJQKA';
export const FARBEN = 'shdc';   // Pik, Herz, Karo, Kreuz

export const neuesDeck = () => [...FARBEN].flatMap((f) => [...WERTE].map((w) => w + f));

/* ---------- Mischen ---------- */

const zufall32 = () => crypto.getRandomValues(new Uint32Array(1))[0];

// Gleich verteilt von 0 bis n - 1: Der angebrochene Rest oben wird verworfen, sonst kämen kleine Zahlen öfter vor
export function zufallUnter(n, zufall = zufall32) {
  const grenze = 2 ** 32 - (2 ** 32 % n);
  let x;
  do x = zufall(); while (x >= grenze);
  return x % n;
}

// Fisher-Yates
export function mischen(karten, zufall) {
  const k = [...karten];
  for (let i = k.length - 1; i > 0; i--) {
    const j = zufallUnter(i + 1, zufall);
    [k[i], k[j]] = [k[j], k[i]];
  }
  return k;
}

/* ---------- Bewerten ---------- */

const NUMMER = Object.fromEntries([...WERTE].map((w, i) => [w, i]));
export const HAND = { HOHE_KARTE: 0, PAAR: 1, ZWEI_PAARE: 2, DRILLING: 3, STRASSE: 4, FLUSH: 5, FULL_HOUSE: 6, VIERLING: 7, STRAIGHT_FLUSH: 8 };

// Höchste Karte einer Straße in der Bitmaske, -1 ohne. Das Ass zählt auch als Eins (A-2-3-4-5, höchste Karte ist die Fünf).
function strasse(maske) {
  const m = (maske << 1) | (maske >> 12 & 1);
  for (let hoch = 13; hoch >= 4; hoch--) if ((m >> (hoch - 4) & 31) === 31) return hoch - 1;
  return -1;
}

const punkte = (art, a = 0, b = 0, c = 0, d = 0, e = 0) => ((((art * 13 + a) * 13 + b) * 13 + c) * 13 + d) * 13 + e;

// Beste Hand aus bis zu 7 Karten. Mehr Punkte = bessere Hand, gleich viele = geteilter Pot.
// rang: die Werte, auf die es ankommt, wichtigster zuerst (0 = Zwei … 12 = Ass)
export function bewerte(karten) {
  const zahl = new Uint8Array(13), masken = { s: 0, h: 0, d: 0, c: 0 }, farben = { s: 0, h: 0, d: 0, c: 0 };
  for (const k of karten) {
    const w = NUMMER[k[0]];
    zahl[w]++; masken[k[1]] |= 1 << w; farben[k[1]]++;
  }
  const flush = farben.s > 4 ? masken.s : farben.h > 4 ? masken.h : farben.d > 4 ? masken.d : farben.c > 4 ? masken.c : 0;
  const ergebnis = (art, ...rang) => ({ art, rang, punkte: punkte(art, ...rang) });
  if (flush) {
    const hoch = strasse(flush);
    if (hoch >= 0) return ergebnis(HAND.STRAIGHT_FLUSH, hoch);
  }
  let vier = -1, drei = -1, zwei = -1, zwei2 = -1;
  for (let w = 12; w >= 0; w--) {
    const n = zahl[w];
    if (n === 4) vier = w;
    else if (n === 3 && drei < 0) drei = w;
    else if (n >= 2) { if (zwei < 0) zwei = w; else if (zwei2 < 0) zwei2 = w; }   // ein zweiter Drilling zählt als Paar
  }
  // die höchsten übrigen Karten
  const rest = (n, ...ohne) => {
    const r = [];
    for (let w = 12; w >= 0 && r.length < n; w--) if (zahl[w] && !ohne.includes(w)) r.push(w);
    return r;
  };
  if (vier >= 0) return ergebnis(HAND.VIERLING, vier, ...rest(1, vier));
  if (drei >= 0 && zwei >= 0) return ergebnis(HAND.FULL_HOUSE, drei, zwei);
  if (flush) {
    const r = [];
    for (let w = 12; r.length < 5; w--) if (flush >> w & 1) r.push(w);
    return ergebnis(HAND.FLUSH, ...r);
  }
  const hoch = strasse(masken.s | masken.h | masken.d | masken.c);
  if (hoch >= 0) return ergebnis(HAND.STRASSE, hoch);
  if (drei >= 0) return ergebnis(HAND.DRILLING, drei, ...rest(2, drei));
  if (zwei2 >= 0) return ergebnis(HAND.ZWEI_PAARE, zwei, zwei2, ...rest(1, zwei, zwei2));
  if (zwei >= 0) return ergebnis(HAND.PAAR, zwei, ...rest(3, zwei));
  return ergebnis(HAND.HOHE_KARTE, ...rest(5));
}

// Welche fünf Karten die beste Hand bilden (zum Hervorheben)
export function besteFuenf(karten) {
  if (karten.length <= 5) return [...karten];
  const ziel = bewerte(karten).punkte;
  for (let maske = 0; maske < 1 << karten.length; maske++) {
    const fuenf = karten.filter((_, i) => maske >> i & 1);
    if (fuenf.length === 5 && bewerte(fuenf).punkte === ziel) return fuenf;
  }
}

/* ---------- In Worten ---------- */

const EINZAHL = ['Zwei', 'Drei', 'Vier', 'Fünf', 'Sechs', 'Sieben', 'Acht', 'Neun', 'Zehn', 'Bube', 'Dame', 'König', 'Ass'];
const MEHRZAHL = ['Zweien', 'Dreien', 'Vieren', 'Fünfen', 'Sechsen', 'Siebenen', 'Achten', 'Neunen', 'Zehnen', 'Buben', 'Damen', 'Könige', 'Asse'];

export function inWorten(karten) {
  const { art, rang: [a, b] } = bewerte(karten);
  switch (art) {
    case HAND.STRAIGHT_FLUSH: return a === 12 ? 'Royal Flush' : `Straight Flush bis ${EINZAHL[a]}`;
    case HAND.VIERLING: return `Vierling, ${MEHRZAHL[a]}`;
    case HAND.FULL_HOUSE: return `Full House, ${MEHRZAHL[a]} und ${MEHRZAHL[b]}`;
    case HAND.FLUSH: return `Flush, ${EINZAHL[a]} hoch`;
    case HAND.STRASSE: return `Straße bis ${EINZAHL[a]}`;
    case HAND.DRILLING: return `Drilling, ${MEHRZAHL[a]}`;
    case HAND.ZWEI_PAARE: return `Zwei Paare, ${MEHRZAHL[a]} und ${MEHRZAHL[b]}`;
    case HAND.PAAR: return `Ein Paar ${MEHRZAHL[a]}`;
    default: return `Hohe Karte ${EINZAHL[a]}`;
  }
}
