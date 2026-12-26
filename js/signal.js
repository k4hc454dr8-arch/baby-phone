// Rendez-vous entre les deux téléphones : messages chiffrés, envoyés par plusieurs chemins à la fois.
import { BROKERS, ICE_POLICY, RELAY, STUN, T } from './config.js';
import { openRoom, seal, unseal } from './crypto.js';
import { Mqtt } from './mqtt.js';

export class Signal {
  // role : 'b' (chambre) ou 'p' (parent)
  constructor(role, onMessage, onStatus) {
    this.role = role;
    this.other = role === 'b' ? 'p' : 'b';
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.links = [];
    this.seen = new Set();
    this.closed = false;
  }

  async start(code) {
    const room = await openRoom(code);
    if (this.closed) return;
    this.room = room;
    this.links = BROKERS.map((u) => new Mqtt(u, room.topic(this.other), (b) => this._in(b), () => this.onStatus?.(this.online)));
  }

  get mark() { return this.room?.mark ?? '…'; }
  // E, H, M : les trois services ; en majuscule quand il répond.
  get services() { return ['e', 'h', 'm'].map((c, i) => (this.links[i]?.ready ? c.toUpperCase() : c)).join(''); }
  get online() { return this.links.some((l) => l.ready); }

  async _in(bytes) {
    if (bytes.length < 29 || bytes.length > 32768) return;
    const id = bytes.slice(0, 12).join();
    if (this.seen.has(id)) return; // déjà reçu par un autre chemin, ou message rejoué
    const msg = await unseal(this.room, this.other, bytes);
    if (!msg || this.closed || this.seen.has(id)) return;
    this.seen.add(id);
    if (this.seen.size > 2000) this.seen.delete(this.seen.values().next().value);
    this.onMessage(msg);
  }

  async send(obj) {
    if (!this.room || this.closed) return;
    const bytes = await seal(this.room, this.role, obj);
    for (const l of this.links) l.publish(this.room.topic(this.role), bytes);
  }

  wake() { this.links.forEach((l) => l.wake()); }
  close() { this.closed = true; this.links.forEach((l) => l.close()); }
}

// Réglages de liaison, avec un laissez-passer temporaire (3 jours) pour le relais de secours.
export async function iceConfig() {
  const iceServers = [{ urls: STUN }];
  if (RELAY.urls.length) try {
    const enc = new TextEncoder();
    const username = String(Math.floor(Date.now() / 1000) + 3 * 86400);
    const key = await crypto.subtle.importKey('raw', enc.encode(RELAY.secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(username)));
    iceServers.push({ urls: RELAY.urls, username, credential: btoa(String.fromCharCode(...sig)) });
  } catch { /* sans relais : liaison directe seulement */ }
  return { iceServers, iceTransportPolicy: ICE_POLICY };
}

const CAND = /a=candidate:\S+ \d+ (\S+) \d+ (\S+) \d+ typ (\S+)/g;

// Sortes de chemins proposés (sans les adresses) : L = local, C = local caché, P = public, R = relais.
export function kinds(sdp) {
  const k = new Set();
  for (const m of String(sdp).matchAll(CAND)) {
    if (m[3] === 'relay') k.add('R');
    else if (m[1].toLowerCase() === 'udp') k.add(m[3] === 'srflx' ? 'P' : m[2].endsWith('.local') ? 'C' : 'L');
  }
  return [...k].sort().join('') || '0';
}

// Les deux téléphones sortent-ils par la même box ? (IPv4 seulement ; '?' si on ne sait pas)
export function sameBox(a, b) {
  const pub = (sdp) => new Set([...String(sdp).matchAll(CAND)].filter((m) => m[3] === 'srflx' && m[2].includes('.')).map((m) => m[2]));
  const x = pub(a);
  const y = pub(b);
  return !x.size || !y.size ? '?' : [...x].some((i) => y.has(i)) ? 'oui' : 'non';
}

// Attend la liste des chemins. Dès qu'un relais est trouvé, une demi-seconde de plus suffit.
export function gathered(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((ok) => {
    const t = setTimeout(ok, T.gather);
    const done = () => { clearTimeout(t); ok(); };
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') done(); });
    pc.addEventListener('icecandidate', (e) => { if (e.candidate && / typ relay/.test(e.candidate.candidate)) setTimeout(done, 500); });
  });
}
