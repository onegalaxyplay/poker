// Startet den echten lokalen Server und spielt Browser: WebSocket mit Origin, Sitz-Token und Wartefunktionen.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const pause = (ms) => new Promise((fertig) => setTimeout(fertig, ms));

export async function starteServer(zeiten = {}, lokal = 'ja') {
  // Zufälliger Port: Die Testdateien laufen gleichzeitig, jede mit eigenem Server und eigenem Speicher
  const port = 20_000 + Math.floor(Math.random() * 25_000), ordner = mkdtempSync(join(tmpdir(), 'poker-'));
  const wurzel = join(import.meta.dirname, '..'), adresse = `http://localhost:${port}`;
  let prozess, ausgabe = '';
  const an = async (versuch = 1) => {
    const ab = ausgabe.length;
    prozess = spawn(process.execPath, [join(wurzel, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--port', String(port), '--persist-to', ordner,
      '--var', `LOKAL:${lokal}`, '--var', `TESTZEITEN:${JSON.stringify(zeiten)}`], { cwd: wurzel, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1', WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG_PATH: ordner } });
    for (const strom of [prozess.stdout, prozess.stderr]) strom.on('data', (x) => { ausgabe += x; });
    for (let i = 0; i < 120; i++) {
      if (await fetch(`${adresse}/style.css`).then((r) => r.ok, () => false)) return;
      // Gleichzeitig gestartete Server greifen sich manchmal denselben internen Port
      if (ausgabe.includes('Address already in use', ab) && versuch < 6) { await aus(); await pause(200 * versuch); return an(versuch + 1); }
      await pause(250);
    }
    throw new Error(`Server startet nicht:\n${ausgabe}`);
  };
  const aus = async () => {
    const weg = new Promise((fertig) => prozess.once('exit', fertig));
    const lebt = prozess.exitCode === null && prozess.signalCode === null;
    try { process.kill(-prozess.pid, 'SIGKILL'); } catch { /* schon weg */ }
    if (lebt) await weg;
  };
  await an();
  return {
    adresse,
    protokoll: () => ausgabe,
    neustart: async () => { await aus(); await an(); },
    stopp: async () => { await aus(); rmSync(ordner, { recursive: true, force: true }); },
    neueLobby: async (origin = adresse) => (await fetch(`${adresse}/api/lobby`, { method: 'POST', headers: { Origin: origin } })).json(),
  };
}

export class Client {
  constructor(server, code, { name, token, origin = server.adresse } = {}) {
    Object.assign(this, { server, code, name, token, alles: [], fehler: [], stand: null, ende: null });
    this.ws = new WebSocket(`${server.adresse.replace('http', 'ws')}/api/lobby/${code}`, { headers: { Origin: origin } });
    this.zu = new Promise((fertig) => {
      this.ws.addEventListener('close', (e) => { this.ende = e.code; fertig(e.code); });
      this.ws.addEventListener('error', () => {});
    });
    this.ws.addEventListener('open', () => { if (name !== undefined || token) this.sende({ typ: 'beitreten', name, token }); });
    this.ws.addEventListener('message', ({ data }) => {
      this.alles.push(data);
      if (data === 'pong') return;
      const n = JSON.parse(data);
      if (n.typ === 'sitz') this.token = n.token;
      if (n.typ === 'stand') this.stand = n;
      if (n.typ === 'fehler') this.fehler.push(n.text);
    });
  }
  sende(n) { this.ws.send(typeof n === 'string' ? n : JSON.stringify(n)); }
  async bis(pruefe, was = 'Zustand', ms = 8000) {
    for (const ende = Date.now() + ms; Date.now() < ende; await pause(15)) { const x = pruefe(this); if (x) return x; }
    throw new Error(`Zu lange gewartet auf: ${was} (${this.name})\n${JSON.stringify(this.stand)}\n${this.fehler}`);
  }
  da() { return this.bis((c) => c.stand && c.token, 'Beitritt').then(() => this); }
  trenne() { this.ws.close(); return this.zu; }
  get ich() { return this.stand.spieler.find((s) => s.id === this.stand.ich); }
}
