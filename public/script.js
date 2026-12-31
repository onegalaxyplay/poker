'use strict';

/* =====================================================================
   1. Helfer
   ===================================================================== */
const $ = (id) => document.getElementById(id);
const zahl = (n) => n.toLocaleString('de-DE');

// Texte landen immer als Text im Dokument, nie als HTML
function el(tag, attr = {}, ...kinder) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attr)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kinder.filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}

let meldungWeg;
function melde(text, bleibt = false) {
  clearTimeout(meldungWeg);
  $('meldung').textContent = text;
  $('meldung').hidden = !text;
  if (text && !bleibt) meldungWeg = setTimeout(() => { $('meldung').hidden = true; }, 4000);
}

function frage(titel, text, ja, tun) {
  $('t-frage').textContent = titel;
  $('frage-text').textContent = text;
  $('frage-ja').textContent = ja;
  $('frage-ja').onclick = () => { $('d-frage').close(); tun(); };
  $('d-frage').showModal();
}
$('frage-nein').onclick = () => $('d-frage').close();

/* =====================================================================
   2. Merken im Browser: Spitzname und je Lobby ein Sitz-Token
   ===================================================================== */
const TAG = 24 * 3600e3;
const Merker = {
  lesen() {
    try {
      const m = JSON.parse(localStorage.getItem('poker')) ?? {};
      const sitze = Object.entries(m.sitze ?? {}).filter(([, s]) => s && Date.now() - s.um < TAG);
      return { name: typeof m.name === 'string' ? m.name : '', sitze: Object.fromEntries(sitze) };
    } catch { return { name: '', sitze: {} }; }
  },
  aendern(tun) {
    const m = this.lesen();
    tun(m);
    try { localStorage.setItem('poker', JSON.stringify(m)); } catch { /* privates Fenster: dann eben ohne Wiedereinstieg */ }
  },
  token(code) { return this.lesen().sitze[code]?.token; },
  merke(code, token) { this.aendern((m) => { m.sitze[code] = { token, um: Date.now() }; }); },
  vergiss(code) { this.aendern((m) => { delete m.sitze[code]; }); },
};

/* =====================================================================
   3. Verbindung: hält sich selbst am Leben und kommt nach Abbrüchen zurück
   ===================================================================== */
const ABSCHIED = {   // diese Gründe sind endgültig, sonst wird neu verbunden
  4000: '',
  4003: 'Du wurdest aus der Lobby entfernt.',
  4004: 'Diese Lobby gibt es nicht (mehr).',
  4013: 'In dieser Lobby sind zu viele Geräte verbunden.',
  4029: 'Zu viele Versuche. Warte bitte eine Minute.',
};

const Leitung = {
  ws: null, code: null, name: '', versuch: 0, wieder: null, puls: null, antwortBis: null,

  verbinde(code, name = '') {
    this.trenne();
    Object.assign(this, { code, name, versuch: 0 });
    this.oeffne();
  },
  oeffne() {
    clearTimeout(this.wieder);
    const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/lobby/${this.code}`);
    ws.onopen = () => {
      ws.send(JSON.stringify({ typ: 'beitreten', name: this.name, token: Merker.token(this.code) }));
      clearInterval(this.puls);
      this.puls = setInterval(() => this.klopfe(), 30_000);
    };
    ws.onmessage = ({ data }) => {
      if (ws !== this.ws) return;
      clearTimeout(this.antwortBis);
      if (data !== 'pong') empfange(JSON.parse(data));
    };
    ws.onclose = ({ code }) => { if (ws === this.ws) this.verloren(code); };
  },
  verloren(grund) {
    this.trenne();
    if (grund in ABSCHIED) return zurueckZumStart(ABSCHIED[grund], grund === 4000 || grund === 4003 || grund === 4004);
    if (this.versuch > 0) melde('Keine Verbindung, neuer Versuch …', true);
    this.wieder = setTimeout(() => this.oeffne(), Math.min(8000, 400 * 2 ** this.versuch++));
  },
  // Nach einer Bildschirmsperre sieht die Leitung oft offen aus, ist aber tot: kurz anklopfen
  klopfe(frist = 8000) {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send('ping');
    clearTimeout(this.antwortBis);
    this.antwortBis = setTimeout(() => this.verloren(0), frist);
  },
  aufgewacht() {
    if (!this.code) return;
    if (this.ws?.readyState === WebSocket.OPEN) this.klopfe(2500);
    else if (this.ws?.readyState !== WebSocket.CONNECTING) { this.versuch = 0; this.oeffne(); }
  },
  trenne() {
    clearTimeout(this.wieder); clearInterval(this.puls); clearTimeout(this.antwortBis);
    const ws = this.ws;
    this.ws = null;
    if (ws) { ws.onclose = ws.onmessage = ws.onopen = null; ws.close(); }
  },
  sende(nachricht) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(nachricht));
    else melde('Gerade keine Verbindung.');
  },
};
document.addEventListener('visibilitychange', () => { if (!document.hidden) Leitung.aufgewacht(); });
addEventListener('online', () => Leitung.aufgewacht());
addEventListener('pageshow', (e) => { if (e.persisted) Leitung.aufgewacht(); });

let stand = null, fristEnde = null, standSeit = 0;   // Der Server schickt die Restzeit, gezählt wird hier

let letzteRunde = null;   // { nummer, gross }
function sageBlinds({ runde, blinds: { klein, gross }, einstellungen: { steigen } }) {
  if (!runde || runde.nummer === letzteRunde?.nummer) return;
  if (steigen && runde.nummer === letzteRunde?.nummer + 1 && gross > letzteRunde.gross) melde(`Die Blinds steigen auf ${zahl(klein)}/${zahl(gross)}.`);
  letzteRunde = { nummer: runde.nummer, gross };
}

function empfange(n) {
  if (n.typ === 'sitz') {
    Merker.merke(Leitung.code, n.token);
    Leitung.versuch = 0;
    melde('');
  } else if (n.typ === 'stand') {
    stand = n;
    standSeit = performance.now();
    fristEnde = n.frist && standSeit + n.frist.rest;
    zeichne();
    sageBlinds(n);
  } else if (n.typ === 'reaktion') {
    if (stand) zeigeRuf(n.von, n.welche);
  } else if (n.typ === 'fehler') {
    melde(n.text);
    if (!stand) zurueckZumStart(n.text, false);   // Beitritt abgelehnt, etwa weil der Tisch voll ist
  }
}

/* =====================================================================
   4. Ansichten
   ===================================================================== */
function zeige(ansicht) {
  if ($(`ansicht-${ansicht}`).hidden) scrollTo(0, 0);
  for (const a of ['start', 'lobby', 'tisch']) $(`ansicht-${a}`).hidden = a !== ansicht;
}

const ich = () => stand.spieler.find((s) => s.id === stand.ich);
const nenne = (id) => stand.spieler.find((s) => s.id === id)?.name ?? '';

let lobbyOffen = false;   // während des Spiels kurz zurück in die Lobby, etwa um den Link zu teilen
function zeichne() {
  if (!stand.laeuft) lobbyOffen = false;   // nach einem Turnier sind alle in der Lobby, zum nächsten geht es gemeinsam an den Tisch
  zeichneLobby();
  if (stand.laeuft) zeichneTisch();
  zeige(stand.laeuft && !lobbyOffen ? 'tisch' : 'lobby');
  if (stand.laeuft && !lobbyOffen) faeden();
  document.title = stand.runde?.moeglich ? 'Du bist dran! · Poker' : 'Poker';
}
function wechsle(zurLobby) { lobbyOffen = zurLobby; zeichne(); }
$('zur-lobby').onclick = () => wechsle(true);
$('zum-tisch').onclick = () => wechsle(false);

/* ---------- Start ---------- */

const CODE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
// Auch ein eingefügter Link oder „abc-def“ ist in Ordnung
const alsCode = (text) => (text.includes('#') ? text.split('#').pop() : text).toUpperCase().replace(/[^A-Z0-9]/g, '');

function zeigeStart(code = '') {
  stand = letzteRunde = null;
  lobbyOffen = false;
  const eingeladen = CODE.test(code);
  document.title = 'Poker';
  $('name').value ||= Merker.lesen().name;
  $('code').value = '';
  $('einladung').hidden = !eingeladen;
  $('einladung-code').textContent = code;
  $('mit-code').hidden = eingeladen;
  $('start-eigene').hidden = !eingeladen;
  $('start-haupt').textContent = eingeladen ? 'Beitreten' : 'Lobby erstellen';
  $('start-form').dataset.code = eingeladen ? code : '';
  beschaeftigt(false);
  zeige('start');
}

function zurueckZumStart(text, vergessen) {
  const code = Leitung.code;
  Leitung.trenne();
  Leitung.code = null;
  if (vergessen && code) Merker.vergiss(code);
  history.replaceState(null, '', location.pathname);
  zeigeStart(vergessen ? '' : code ?? '');
  melde(text);
}

const beschaeftigt = (ja) => { for (const id of ['start-haupt', 'start-beitreten', 'start-eigene']) $(id).disabled = ja; };

function leseName() {
  const name = $('name').value.trim();
  $('name').setAttribute('aria-invalid', String(!name));
  if (!name) { melde('Bitte gib einen Spitznamen ein.'); $('name').focus(); return null; }
  Merker.aendern((m) => { m.name = name; });
  return name;
}

function trittBei(code, name) {
  beschaeftigt(true);
  history.replaceState(null, '', `#${code}`);
  Leitung.verbinde(code, name);
}

async function erstelle() {
  const name = leseName();
  if (!name) return;
  beschaeftigt(true);
  try {
    const antwort = await fetch('/api/lobby', { method: 'POST' });
    const { code, fehler } = await antwort.json();
    if (!code) throw new Error(fehler);
    trittBei(code, name);
  } catch (e) {
    beschaeftigt(false);
    melde(e instanceof TypeError ? 'Keine Verbindung zum Server.' : e.message);
  }
}

$('start-form').onsubmit = (e) => {
  e.preventDefault();
  const eingeladen = e.target.dataset.code, getippt = $('code').value.trim();
  // Eingabetaste löst den ersten Knopf aus: Steht ein Code da, ist trotzdem „Beitreten“ gemeint
  if (!eingeladen && !getippt && e.submitter !== $('start-beitreten')) return erstelle();
  const code = eingeladen || alsCode(getippt);
  $('code').setAttribute('aria-invalid', String(!CODE.test(code)));
  if (!CODE.test(code)) { melde('Ein Code hat 6 Zeichen, ohne 0, O, 1, I und L.'); return $('code').focus(); }
  const name = leseName();
  if (name) trittBei(code, name);
};
$('start-eigene').onclick = erstelle;

/* ---------- Lobby ---------- */

function zeichneLobby() {
  const host = stand.host === stand.ich, { startchips, klein, gross, steigen, turnier } = stand.einstellungen, { sieger } = stand;
  $('sieger').hidden = !sieger;
  $('sieger-dazu').hidden = !sieger?.vorzeitig;
  setzeText('sieger-text', !sieger ? '' : sieger.id === stand.ich ? 'Du gewinnst!' : `${sieger.name} gewinnt!`);
  $('lobby-code').textContent = stand.code;
  $('leute-zahl').textContent = `${stand.spieler.length} von 8`;
  $('leute').replaceChildren(...stand.spieler.map((s) => el('li', {},
    el('div', { class: 'wer' },
      el('b', {}, s.name),
      s.id === stand.ich && el('span', { class: 'marke' }, 'du'),
      s.id === stand.host && el('span', { class: 'marke' }, 'Host'),
      s.bot && el('span', { class: 'marke' }, 'Bot'),
      el('span', { class: 'klein' }, [`${zahl(s.chips)} Chips`, !s.verbunden && 'nicht verbunden', s.aussetzen && 'setzt aus'].filter(Boolean).join(' · '))),
    host && s.id !== stand.ich && el('button', {
      type: 'button', class: 'knopf leise', 'aria-label': `${s.name} entfernen`,
      onclick: () => {
        const weg = () => Leitung.sende({ typ: 'entfernen', spieler: s.id });
        if (s.bot) weg(); else frage(`${s.name} entfernen?`, 'Der Platz wird frei, die Chips sind weg.', 'Entfernen', weg);
      },
    }, 'Entfernen'))));

  const voll = stand.spieler.length === 8;
  $('bot-dazu').hidden = !host;
  $('bot-dazu').disabled = voll;
  $('bot-hinweis').hidden = !voll || !stand.spieler.some((s) => s.bot);

  zeichneBilanz();

  $('einstellungen-text').textContent = [turnier && 'Turnier', `${zahl(startchips)} Startchips`, `Blinds ${zahl(klein)}/${zahl(gross)}${steigen ? ', alle 10 Minuten höher' : ''}`].filter(Boolean).join(' · ');
  $('e-auf').hidden = !host;
  if (!host) klappeEinstellungen(false);
  // Felder nur überschreiben, wenn sich beim Server etwas geändert hat, nicht mitten im Tippen
  const neu = [startchips, klein, gross, steigen, turnier].join();
  if ($('einstellungen').dataset.stand !== neu) {
    $('einstellungen').dataset.stand = neu;
    fuelleEinstellungen();
  }
  $('e-hinweis').hidden = !stand.laeuft;

  $('zum-tisch').hidden = !stand.laeuft;
  $('zum-tisch').textContent = stand.runde?.moeglich ? 'Zum Tisch, du bist dran' : 'Zum Tisch';
  $('starten').hidden = !host || stand.laeuft;
  $('starten').disabled = stand.spieler.length < 2;
  $('starten').textContent = !turnier ? 'Spiel starten' : sieger ? 'Neues Turnier starten' : 'Turnier starten';
  const hinweis = stand.laeuft ? '' : host
    ? (stand.spieler.length < 2 ? 'Teile den Link oder füge einen Bot hinzu.' : '')
    : `Warte auf ${nenne(stand.host)}: Der Host startet das Spiel.`;
  $('starten-text').textContent = hinweis;
  $('starten-text').hidden = !hinweis;
}

// Gewinn und Verlust ohne die geschenkten Chips, auch von denen, die schon gegangen sind
function zeichneBilanz() {
  const { gespielt, groessterPot: pot } = stand;
  $('bilanz').hidden = !gespielt;
  if (!gespielt) return;
  $('bilanz-runden').textContent = gespielt === 1 ? 'nach einer Runde' : `nach ${zahl(gespielt)} Runden`;
  const alle = [...stand.spieler, ...stand.gegangen.map((s) => ({ ...s, weg: true }))].sort((a, b) => b.bilanz - a.bilanz);
  $('bilanz-liste').replaceChildren(...alle.map((s) => {
    const dazu = [s.kaeufe && (s.kaeufe === 1 ? 'einmal nachgekauft' : `${zahl(s.kaeufe)}-mal nachgekauft`), s.weg && 'nicht mehr am Tisch'].filter(Boolean).join(' · ');
    return el('li', {},
      el('div', { class: 'wer' }, el('b', {}, s.name), s.id === stand.ich && el('span', { class: 'marke' }, 'du'), dazu && el('span', { class: 'klein' }, dazu)),
      el('span', { class: `bilanz ${s.bilanz > 0 ? 'plus' : ''}` }, `${s.bilanz > 0 ? '+' : s.bilanz < 0 ? '−' : ''}${zahl(Math.abs(s.bilanz))}`));
  }));
  $('bilanz-pot').textContent = pot ? [`Größter Pot: ${zahl(pot.betrag)}`, pot.namen.join(' und '), pot.hand].filter(Boolean).join(' · ') : '';
}

function fuelleEinstellungen() {
  const { startchips, klein, gross, steigen, turnier } = stand.einstellungen;
  [$('e-chips').value, $('e-klein').value, $('e-gross').value] = [startchips, klein, gross];
  [$('e-steigen').checked, $('e-turnier').checked] = [steigen, turnier];
}
function klappeEinstellungen(auf) {
  $('einstellungen').hidden = !auf;
  $('e-auf').setAttribute('aria-expanded', String(auf));
  $('e-auf').textContent = auf ? 'Zuklappen' : 'Ändern';
}
$('e-auf').onclick = () => { fuelleEinstellungen(); klappeEinstellungen($('einstellungen').hidden); };

$('teilen').onclick = async () => {
  const url = `${location.origin}/#${stand.code}`;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Poker', text: `Komm an den Pokertisch, Code ${stand.code}`, url });
    else { await navigator.clipboard.writeText(url); melde('Link kopiert.'); }
  } catch (e) { if (e.name !== 'AbortError') melde(`Teilen klappt hier nicht. Der Code ist ${stand.code}.`); }
};

$('einstellungen').onsubmit = (e) => {
  e.preventDefault();
  const [startchips, klein, gross] = ['e-chips', 'e-klein', 'e-gross'].map((id) => { const t = $(id).value.replace(/[.\s]/g, ''); return /^\d{1,9}$/.test(t) ? Number(t) : null; });
  Leitung.sende({ typ: 'einstellen', startchips, klein, gross, steigen: $('e-steigen').checked, turnier: $('e-turnier').checked });
  document.activeElement?.blur();
};
// Häkchen gelten sofort. Ohne steigende Blinds dauert ein Turnier ewig, also gleich mit ankreuzen.
$('e-steigen').onchange = $('e-turnier').onchange = (e) => {
  if (e.target.id === 'e-turnier' && e.target.checked) $('e-steigen').checked = true;
  $('einstellungen').requestSubmit();
};
$('bot-dazu').onclick = () => Leitung.sende({ typ: 'bot' });
$('starten').onclick = () => Leitung.sende({ typ: 'starten' });
$('verlassen').onclick = () => frage('Lobby verlassen?', 'Dein Platz und deine Chips sind dann weg.', 'Verlassen', () => Leitung.sende({ typ: 'verlassen' }));

/* ---------- Tisch ---------- */

const WERTE = { T: ['10', 'Zehn'], J: ['J', 'Bube'], Q: ['Q', 'Dame'], K: ['K', 'König'], A: ['A', 'Ass'] };
const FARBEN = { s: ['pik', 'Pik'], h: ['herz', 'Herz'], d: ['karo', 'Karo'], c: ['kreuz', 'Kreuz'] };

function karte(k, klasse = '') {
  if (!k) return el('li', { class: `karte leer ${klasse}`, 'aria-hidden': 'true' });
  const [zeichen, wort] = WERTE[k[0]] ?? [k[0], k[0]], [farbe, name] = FARBEN[k[1]];
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', `#${farbe}`);
  svg.append(use);
  return el('li', { class: `karte ${klasse}`, 'data-farbe': farbe, role: 'img', 'aria-label': `${name} ${wort}` }, el('b', {}, zeichen), svg);
}

// Plätze als [Reihe, Spalte] um den Pot herum, im Uhrzeigersinn ab links von mir, je nach Zahl der Mitspieler
const ORTE = {
  1: ['1/2'], 2: ['1/1', '1/3'], 3: ['2/1', '1/2', '2/3'], 4: ['2/1', '1/1', '1/3', '2/3'], 5: ['2/1', '1/1', '1/2', '1/3', '2/3'],
  6: ['3/1', '2/1', '1/1', '1/3', '2/3', '3/3'], 7: ['3/1', '2/1', '1/1', '1/2', '1/3', '2/3', '3/3'],
};
const POT_ORT = { 0: '1/2', 1: '2/2', 2: '2/2', 3: '2/2', 4: '1/2/3', 5: '2/2', 6: '1/2/4', 7: '2/2/4' };

const ROLLEN = { D: 'Dealer', SB: 'Small Blind', BB: 'Big Blind', 'D/SB': 'Dealer und Small Blind' };
const marke = (rolle) => el('abbr', { class: 'rolle', title: ROLLEN[rolle] }, rolle);
const gewinnVon = (id) => stand.runde?.ergebnis?.gewinne.find((g) => g.id === id);
const sekunden = () => Math.max(0, Math.ceil((fristEnde - performance.now()) / 1000));
const setzeText = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };   // sonst liest der Screenreader alles doppelt

function lage(s) {
  const h = s.hand, gewinn = gewinnVon(s.id);
  if (gewinn) return `+${zahl(gewinn.betrag)}`;
  if (s.id === stand.runde?.dran) return s.bot ? 'überlegt' : 'ist dran';
  if (h?.raus) return 'Fold';
  if (h?.allin) return 'All-in';
  if (!s.verbunden) return 'offline';
  if (s.aussetzen) return 'setzt aus';
  if (!h) return s.chips ? 'wartet' : stand.einstellungen.turnier ? 'raus' : 'ohne Chips';
  return '';
}

function platz(s, ort, siegerkarten) {
  const h = s.hand, dran = s.id === stand.runde?.dran, gewinn = gewinnVon(s.id);
  const e = el('li', { class: `platz${dran ? ' dran' : ''}${!h || h.raus ? ' raus' : ''}${gewinn ? ' sieger' : ''}`, 'data-id': s.id },
    el('b', { class: 'name' }, s.name), s.bot && el('span', { class: 'rolle bot' }, 'Bot'), h?.rolle && marke(h.rolle),
    h?.karten
      ? el('ul', { class: 'offen', 'aria-label': `Karten von ${s.name}` }, ...h.karten.map((k) => karte(k, siegerkarten.has(k) ? 'mini gewinnt' : 'mini')))
      : el('span', { class: 'chips' }, zahl(s.chips), el('span', { class: s.chips >= 1e6 ? 'nur-vorlesen' : 'wort' }, ' Chips')),
    (!h?.karten || lage(s)) && el('span', { class: 'lage' }, lage(s), dran && el('span', { class: 'rest', 'aria-hidden': 'true' })),
    h?.karten && el('span', { class: 'mitworten' }, h.worte.split(',')[0]),
    h?.einsatz > 0 && el('span', { class: 'einsatz' }, el('span', { class: 'nur-vorlesen' }, 'Einsatz '), zahl(h.einsatz)));
  e.style.gridArea = ort;
  return e;
}

let gelegt = 0, gelegtIn = 0;   // nur neu dazugekommene Tischkarten werden animiert

function zeichneTisch() {
  const r = stand.runde, selbst = ich(), ergebnis = r?.ergebnis, { klein, gross } = stand.blinds;
  setzeText('runde-text', `${r ? `Runde ${r.nummer} · ` : ''}Blinds ${zahl(klein)}/${zahl(gross)}`);
  const siegerkarten = new Set(ergebnis?.gewinne.flatMap((g) => g.karten));

  const andere = stand.spieler.filter((s) => s !== selbst).sort((a, b) => (a.platz - selbst.platz + 8) % 8 - (b.platz - selbst.platz + 8) % 8);
  $('plaetze').replaceChildren(...andere.map((s, i) => platz(s, ORTE[andere.length][i], siegerkarten)));

  $('pot').style.gridArea = POT_ORT[andere.length];
  setzeText('pot-zahl', zahl(r?.pot ?? 0));
  $('pot-teile').hidden = !r?.pots.length;
  $('pot-teile').textContent = (r?.pots ?? []).map((p, i) => `${i ? 'Side' : 'Main'} ${zahl(p)}`).join('\n');
  $('pot').classList.toggle('lang', (r?.pot ?? 0) >= 1e6);

  if (gelegtIn !== r?.nummer) { gelegt = 0; gelegtIn = r?.nummer; }
  $('tischkarten').replaceChildren(...Array.from({ length: 5 }, (_, i) => karte(r?.tisch[i],
    `${i >= gelegt ? 'neu' : ''}${siegerkarten.has(r?.tisch[i]) ? ' gewinnt' : ''}`)));
  gelegt = r?.tisch.length ?? 0;

  setzeText('ansage', ansage());
  $('verlauf').replaceChildren(...(ergebnis ? [] : r?.verlauf.slice(-3) ?? []).map((v) => el('li', {}, `${v.name} ${v.art === 'Raise' ? 'Raise auf' : v.art}${v.betrag ? ` ${zahl(v.betrag)}` : ''}`)));
  zeichneHand(selbst, siegerkarten);
  tickt();
}

function gezeigt({ id }) {
  const h = stand.spieler.find((s) => s.id === id)?.hand;
  return h?.gezeigt ? ` und ${id === stand.ich ? 'zeigst' : 'zeigt'}: ${h.worte}` : '';
}

function ansage() {
  const r = stand.runde;
  const weg = stand.spieler.filter((s) => !s.bot && s.aussetzen && s.chips).map((s) => s.name);
  if (!r && !stand.frist && stand.einstellungen.turnier && weg.length) return `Pause: Es fehlt ${weg.join(' und ')}.`;
  if (!r) return stand.frist ? 'Gleich geht es weiter.' : stand.spieler.some((s) => s.bot) ? 'Pause: Die Bots warten auf euch.' : 'Pause: Es braucht zwei Spieler mit Chips.';
  if (r.ergebnis) return r.ergebnis.gewinne.map((g) => `${g.id === stand.ich ? 'Du gewinnst' : `${g.name} gewinnt`} ${zahl(g.betrag)}${g.hand ? `: ${g.hand}` : gezeigt(g)}`).join('\n');
  if (stand.frist?.art === 'aufdecken') return 'Alle Hände liegen offen.';
  if (r.moeglich) return r.moeglich.call ? `Du bist dran, ${zahl(r.moeglich.call)} zum Mitgehen` : 'Du bist dran';
  return `${nenne(r.dran)} ${stand.frist?.art === 'bot' ? 'überlegt' : 'ist dran'}`;
}

/* ---------- Eigene Hand und Knöpfe ---------- */

function zeichneHand(s, siegerkarten) {
  const r = stand.runde, h = s.hand, m = r?.moeglich, gewinn = gewinnVon(s.id);
  // Beim Aufdecken zählen die Tischkarten: Dann klebt die Hand auf kleinen Handys nicht darüber
  const zeigt = r?.ergebnis || stand.frist?.art === 'aufdecken';
  $('hand').className = `kasten hand${m ? ' dran' : ''}${gewinn ? ' sieger' : ''}${zeigt ? ' frei' : ''}`;
  $('hand-karten').replaceChildren(...(h?.karten ?? [null, null]).map((k) => karte(k, `${h?.raus ? 'weg' : ''}${siegerkarten.has(k) ? ' gewinnt' : ''}`)));
  $('hand-worte').textContent = gewinn ? `+${zahl(gewinn.betrag)}` : h?.raus ? 'Fold' : h?.worte ?? 'Keine Karten';
  $('hand-chips').textContent = `${zahl(s.chips)} Chips`;
  $('hand-rolle').replaceChildren(...[h?.allin && 'All-in', h?.rolle && marke(h.rolle)].filter(Boolean));
  $('hand-einsatz').hidden = !h?.einsatz;
  $('hand-einsatz').replaceChildren(el('span', { class: 'nur-vorlesen' }, 'Dein Einsatz '), zahl(h?.einsatz ?? 0));

  // Unten steht immer genau eins von drei: Knöpfe, Raise-Feld oder ein Hinweis
  const pause = pausentext(s);
  pauseZaehlt = Boolean(pause?.zeit);
  if (!m || raiseZug !== r.zug) raiseZug = null;
  $('pause').hidden = !pause;
  $('zug').hidden = Boolean(pause) || raiseZug !== null;
  $('raise').hidden = raiseZug === null;
  $('z-raise').setAttribute('aria-expanded', String(raiseZug !== null));
  if (pause) {
    $('pause').classList.toggle('mit-knopf', Boolean(pause.knopf));
    $('pause-text').textContent = pause.text;
    $('pause-knopf').hidden = !pause.knopf;
    $('pause-knopf').textContent = pause.knopf ?? '';
    $('pause-knopf').onclick = pause.tun ?? null;
    return;
  }
  const offen = Math.max(0, (r?.hoch ?? 0) - h.einsatz);
  $('z-fold').disabled = $('z-mit').disabled = !m;
  $('z-raise').disabled = !m?.max;
  $('z-mit').textContent = m ? (m.check ? 'Check' : m.call === s.chips ? `All-in ${zahl(m.call)}` : `Call ${zahl(m.call)}`) : offen ? `Call ${zahl(Math.min(offen, s.chips))}` : 'Check';
  $('z-mit').classList.toggle('haupt', Boolean(m));
}

let pauseZaehlt = false;   // statt des Textes steht da, wann die nächste Runde beginnt

function pausentext(s) {
  const r = stand.runde, h = s.hand, laeuft = r && !r.ergebnis, { turnier } = stand.einstellungen;
  const mitChips = stand.spieler.filter((x) => x.chips), entschieden = turnier && !laeuft && (mitChips.length < 2 || mitChips.every((x) => x.bot));
  if (r?.moeglich) return null;
  if (s.aussetzen) return { text: 'Zugzeit um, du setzt aus.', knopf: 'Weiterspielen', tun: () => Leitung.sende({ typ: 'weiterspielen' }) };
  if (r?.ergebnis && !r.ergebnis.showdown && gewinnVon(s.id) && !h.gezeigt) return { text: 'Gleich geht es weiter', zeit: !entschieden, knopf: 'Karten zeigen', tun: () => Leitung.sende({ typ: 'zeigen' }) };
  if (entschieden) return { text: 'Das Turnier ist entschieden.' };
  if (turnier && !s.chips && !(laeuft && h)) return { text: 'Du schaust jetzt zu. Beim nächsten Turnier spielst du mit.' };
  if (!s.chips && !(laeuft && h)) return { text: 'Deine Chips sind alle.', knopf: `Neue Chips: ${zahl(stand.einstellungen.startchips)}`, tun: () => Leitung.sende({ typ: 'nachkaufen' }) };
  if (!laeuft) return { text: stand.frist ? 'Gleich geht es weiter' : 'Warte auf Mitspieler.', zeit: Boolean(stand.frist) };
  if (!h) return { text: 'Du bist ab der nächsten Runde dabei.' };
  if (h.raus) return { text: 'Du bist raus, bis die nächste Runde beginnt.' };
  if (h.allin || stand.frist?.art === 'aufdecken') return { text: h.allin ? 'Du bist All-in. Jetzt entscheiden die Karten.' : 'Jetzt entscheiden die Karten.' };
  return null;
}

const ziehe = (art, betrag) => { Leitung.sende({ typ: 'aktion', art, betrag, zug: stand.runde.zug }); };
$('z-fold').onclick = () => {
  const { zug } = stand.runde;
  if (!stand.runde.moeglich.check) return ziehe('fold');
  frage('Wirklich Fold?', 'Du kannst kostenlos im Spiel bleiben, mit Check.', 'Fold', () => { if (stand?.runde?.zug === zug) ziehe('fold'); });
};
$('z-mit').onclick = () => ziehe(stand.runde.moeglich.check ? 'check' : 'call');

/* ---------- Raise ---------- */

let raiseZug = null, raiseAuf = 0;   // offen für diesen einen Zug

$('z-raise').onclick = () => {
  raiseZug = stand.runde.zug;
  zeichne();
  setzeRaise(stand.runde.moeglich.min);
  $('r-regler').focus({ preventScroll: true });
};
$('r-zurueck').onclick = () => { raiseZug = null; zeichne(); $('z-raise').focus({ preventScroll: true }); };

// Der Regler wächst quadratisch: Kleine Einsätze lassen sich auch bei vielen Chips genau treffen
function setzeRaise(wert, quelle) {
  const { min, max } = stand.runde.moeglich;
  raiseAuf = wert;
  const ok = Number.isSafeInteger(wert) && wert >= min && wert <= max;
  if (quelle !== 'zahl') $('r-zahl').value = zahl(wert);
  if (quelle !== 'regler') $('r-regler').value = max === min ? 200 : Math.sqrt(Math.max(0, Math.min(1, ((wert || min) - min) / (max - min)))) * 200;
  $('r-regler').disabled = max === min;
  $('r-regler').setAttribute('aria-valuetext', ok ? zahl(wert) : '');
  $('r-regler').style.setProperty('--voll', `${$('r-regler').value / 2}%`);
  $('r-zahl').setAttribute('aria-invalid', String(!ok));
  $('r-hinweis').hidden = ok;
  $('r-hinweis').textContent = min === max ? `Hier geht nur All-in mit ${zahl(max)}.` : `Von ${zahl(min)} bis ${zahl(max)}.`;
  $('r-los').disabled = !ok;
  $('r-los').textContent = !ok ? 'Raise' : wert === max ? `All-in ${zahl(max)}` : `Raise auf ${zahl(wert)}`;
}
const grenze = (wert) => { const { min, max } = stand.runde.moeglich; return Math.max(min, Math.min(max, wert)); };

$('r-regler').oninput = (e) => {
  const { min, max } = stand.runde.moeglich, t = e.target.value / 200, schritt = stand.blinds.klein;
  setzeRaise(t === 0 ? min : t === 1 ? max : grenze(Math.round((min + (max - min) * t * t) / schritt) * schritt), 'regler');
};
$('r-zahl').oninput = (e) => { const t = e.target.value.replace(/[.\s]/g, ''); setzeRaise(/^\d{1,9}$/.test(t) ? Number(t) : NaN, 'zahl'); };
$('r-zahl').onfocus = (e) => e.target.select();
$('schnell').onclick = (e) => {
  const { wahl } = e.target.dataset, { hoch, pot, moeglich: { min, max, call } } = stand.runde;
  if (!wahl) return;
  // Pot-Raise: erst mitgehen, dann um den Pot erhöhen, der dann daliegt
  const anteil = (f) => grenze(hoch + Math.floor(f * (pot + call)));
  setzeRaise({ min, max, halb: anteil(.5), pot: anteil(1) }[wahl]);
};
$('raise').onsubmit = (e) => { e.preventDefault(); if (!$('r-los').disabled) ziehe('raise', raiseAuf); };

/* ---------- Reaktionen ---------- */

const REAKTIONEN = [['👏', 'Applaus'], ['😂', 'Lachen'], ['😱', 'Schreck'], ['😭', 'Weinen'], ['🤔', 'Grübeln'], ['🔥', 'Feuer']];

function klappeReaktionen(auf) {
  $('reaktionen').hidden = !auf;
  $('reaktion-auf').setAttribute('aria-expanded', String(auf));
}
$('reaktionen').append(...REAKTIONEN.map(([zeichen, wort], welche) => el('button', {
  type: 'button', class: 'knopf leise', 'aria-label': wort, title: wort,
  onclick: () => {
    Leitung.sende({ typ: 'reaktion', welche });
    klappeReaktionen(false);
    $('reaktion-auf').focus({ preventScroll: true });
    $('reaktion-auf').disabled = true;   // der Server nimmt eine je Sekunde an
    setTimeout(() => { $('reaktion-auf').disabled = false; }, 1100);
  },
}, zeichen)));
$('reaktion-auf').onclick = () => klappeReaktionen($('reaktionen').hidden);

// Schwebt über dem Platz und liegt in einer eigenen Ebene: Der Tisch wird bei jedem Zug neu gezeichnet
function zeigeRuf(von, welche) {
  const selbst = von === stand.ich, e = selbst ? $('hand') : document.querySelector(`.platz[data-id="${Number(von)}"]`);
  if (!REAKTIONEN[welche] || !e || !stand.laeuft || lobbyOffen) return;
  const b = e.getBoundingClientRect();
  const ruf = el('span', { class: 'ruf' }, el('span', { class: 'nur-vorlesen' }, `${nenne(von)}: `), REAKTIONEN[welche][0]);
  ruf.style.left = `${selbst ? b.right - 34 : b.left + b.width / 2}px`;
  ruf.style.top = `${b.top}px`;
  $('rufe').append(ruf);
  setTimeout(() => ruf.remove(), 2600);
}

/* ---------- Spickzettel ---------- */

// Name wie vom Server, fünf Beispielkarten, davon so viele, wie die Hand ausmachen
const HAENDE = [
  ['Royal Flush', 'As Ks Qs Js Ts', 5], ['Straight Flush', '9h 8h 7h 6h 5h', 5], ['Vierling', 'Qs Qh Qd Qc 4s', 4], ['Full House', 'Ks Kh Kd 8c 8s', 5],
  ['Flush', 'Ad Jd 8d 6d 3d', 5], ['Straße', '9c 8h 7s 6d 5c', 5], ['Drilling', '7s 7h 7d Kc 2s', 3], ['Zwei Paare', 'Js Jh 4d 4c As', 4],
  ['Ein Paar', 'As Ah Td 6c 3s', 2], ['Hohe Karte', 'Ac Jd 8s 5h 2c', 1],
];
$('haende-auf').onclick = () => {
  const h = ich()?.hand, meine = h && !h.raus ? h.worte : null;
  $('haende').replaceChildren(...HAENDE.map(([name, karten, zaehlt]) => {
    const jetzt = Boolean(meine?.startsWith(name));
    return el('li', { class: jetzt && 'jetzt' },
      el('p', {}, el('b', {}, name), jetzt && el('span', { class: 'klein' }, 'hast du gerade')),
      el('ul', { class: 'offen', 'aria-hidden': 'true' }, ...karten.split(' ').map((k, i) => karte(k, `mini${i < zaehlt ? '' : ' weg'}`))));
  }));
  $('d-haende').showModal();
  $('d-haende').scrollTop = 0;
};
$('haende-zu').onclick = () => $('d-haende').close();
$('d-haende').onclick = (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); };   // daneben getippt

/* ---------- Uhr und Fäden ---------- */

function tickt() {
  if (!stand?.laeuft) return;
  const { frist, runde: r } = stand, rest = sekunden(), dran = Boolean(r?.moeglich);
  for (const e of document.querySelectorAll('.platz .rest')) e.textContent = frist?.art === 'zug' ? ` · ${rest} s` : ' …';
  $('uhr').hidden = !dran;
  if (dran) $('uhr-balken').style.transform = `scaleX(${Math.max(0, Math.min(1, (fristEnde - performance.now()) / 60_000))})`;
  $('uhr').classList.toggle('knapp', rest <= 10);
  if (frist?.art === 'runde' && pauseZaehlt) $('pause-text').textContent = rest ? `Nächste Runde in ${rest} s` : 'Nächste Runde …';
  const { naechste, laeuft } = stand.blinds;
  $('blind-uhr').hidden = !naechste;
  if (naechste) {
    const min = Math.ceil((naechste.rest - (laeuft ? performance.now() - standSeit : 0)) / 60_000);
    setzeText('blind-uhr', `${min > 0 ? `in ${min} min` : 'gleich'} ${zahl(naechste.klein)}/${zahl(naechste.gross)}`);
  }
}
setInterval(tickt, 250);

// Von jedem Platz führt ein Faden zum Pot, von dort einer zu den Tischkarten
function faeden() {
  const netz = $('netz'), rahmen = netz.getBoundingClientRect();
  if (!rahmen.width) return;
  const mitte = (e) => { const b = e.getBoundingClientRect(); return [b.left + b.width / 2 - rahmen.left, b.top + b.height / 2 - rahmen.top]; };
  const [px, py] = mitte($('pot'));
  const faden = (x, y, klasse) => {
    const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    for (const [k, v] of Object.entries({ x1: px, y1: py, x2: x, y2: y, class: klasse })) l.setAttribute(k, v);
    return l;
  };
  const linien = [...$('plaetze').children].map((e) => faden(...mitte(e), ['dran', 'sieger', 'raus'].find((k) => e.classList.contains(k)) ?? ''));
  const h = $('hand').classList, eigener = ich()?.hand;
  linien.push(faden(rahmen.width / 2, rahmen.height, h.contains('dran') ? 'dran' : h.contains('sieger') ? 'sieger' : !eigener || eigener.raus ? 'raus' : ''));
  netz.replaceChildren(...linien.sort((a, b) => (a.getAttribute('class') === 'dran') - (b.getAttribute('class') === 'dran')));
}
new ResizeObserver(() => { if (stand?.laeuft && !lobbyOffen) faeden(); }).observe($('tisch'));

/* =====================================================================
   5. Los: mit Sitz-Token direkt zurück an den Tisch
   ===================================================================== */
function oeffneAusAdresse() {
  const code = alsCode(location.hash);
  if (Leitung.code && Leitung.code === code) return;
  Leitung.trenne();
  Leitung.code = null;
  if (CODE.test(code) && Merker.token(code)) Leitung.verbinde(code, Merker.lesen().name);
  else zeigeStart(code);
}
addEventListener('hashchange', oeffneAusAdresse);
oeffneAusAdresse();
