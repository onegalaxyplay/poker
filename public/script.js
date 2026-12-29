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
    if (this.versuch > 0) melde('Verbindung unterbrochen, ich versuche es weiter …', true);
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

let stand = null;

function empfange(n) {
  if (n.typ === 'sitz') {
    Merker.merke(Leitung.code, n.token);
    Leitung.versuch = 0;
    melde('');
  } else if (n.typ === 'stand') {
    stand = n;
    zeichne();
  } else if (n.typ === 'fehler') {
    melde(n.text);
    if (!stand) zurueckZumStart(n.text, false);   // Beitritt abgelehnt, etwa weil der Tisch voll ist
  }
}

/* =====================================================================
   4. Ansichten
   ===================================================================== */
function zeige(ansicht) {
  for (const a of ['start', 'lobby']) $(`ansicht-${a}`).hidden = a !== ansicht;
}

const ich = () => stand.spieler.find((s) => s.id === stand.ich);
const nenne = (id) => stand.spieler.find((s) => s.id === id)?.name ?? '';

function zeichne() {
  zeichneLobby();
  zeige('lobby');
}

/* ---------- Start ---------- */

const CODE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
// Auch ein eingefügter Link oder „abc-def“ ist in Ordnung
const alsCode = (text) => (text.includes('#') ? text.split('#').pop() : text).toUpperCase().replace(/[^A-Z0-9]/g, '');

function zeigeStart(code = '') {
  stand = null;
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
  const host = stand.host === stand.ich, { startchips, klein, gross } = stand.einstellungen;
  $('lobby-code').textContent = stand.code;
  $('leute-zahl').textContent = `${stand.spieler.length} von 8`;
  $('leute').replaceChildren(...stand.spieler.map((s) => el('li', {},
    el('div', { class: 'wer' },
      el('b', {}, s.name),
      s.id === stand.ich && el('span', { class: 'marke' }, 'du'),
      s.id === stand.host && el('span', { class: 'marke' }, 'Host'),
      el('span', { class: 'klein' }, [`${zahl(s.chips)} Chips`, !s.verbunden && 'nicht verbunden', s.aussetzen && 'setzt aus'].filter(Boolean).join(' · '))),
    host && s.id !== stand.ich && el('button', {
      type: 'button', class: 'knopf leise', 'aria-label': `${s.name} entfernen`,
      onclick: () => frage(`${s.name} entfernen?`, 'Der Platz wird frei, die Chips sind weg.', 'Entfernen', () => Leitung.sende({ typ: 'entfernen', spieler: s.id })),
    }, 'Entfernen'))));

  $('einstellungen-text').textContent = `${zahl(startchips)} Startchips, Blinds ${zahl(klein)}/${zahl(gross)}`;
  $('e-auf').hidden = !host;
  if (!host) klappeEinstellungen(false);
  // Felder nur überschreiben, wenn sich beim Server etwas geändert hat, nicht mitten im Tippen
  const neu = [startchips, klein, gross].join();
  if ($('einstellungen').dataset.stand !== neu) {
    $('einstellungen').dataset.stand = neu;
    fuelleEinstellungen();
  }
  $('e-hinweis').hidden = !stand.laeuft;

  $('starten').hidden = !host || stand.laeuft;
  $('starten').disabled = stand.spieler.length < 2;
  const hinweis = stand.laeuft ? '' : host
    ? (stand.spieler.length < 2 ? 'Ihr braucht mindestens zwei Spieler.' : '')
    : `Warte auf ${nenne(stand.host)}: Der Host startet das Spiel.`;
  $('starten-text').textContent = hinweis;
  $('starten-text').hidden = !hinweis;
}

function fuelleEinstellungen() {
  const { startchips, klein, gross } = stand.einstellungen;
  [$('e-chips').value, $('e-klein').value, $('e-gross').value] = [startchips, klein, gross];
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
  Leitung.sende({ typ: 'einstellen', startchips, klein, gross });
  document.activeElement?.blur();
};
$('starten').onclick = () => Leitung.sende({ typ: 'starten' });
$('verlassen').onclick = () => frage('Lobby verlassen?', 'Dein Platz und deine Chips sind dann weg.', 'Verlassen', () => Leitung.sende({ typ: 'verlassen' }));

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
