// Rendez-vous entre les deux téléphones : messages chiffrés, envoyés par plusieurs chemins à la fois.
import { BROKERS } from './config.js';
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

// Sorte d'adresses proposées (sans les adresses elles-mêmes) : L = locale, C = cachée, P = publique.
export function kinds(sdp) {
  const k = new Set();
  for (const m of String(sdp).matchAll(/a=candidate:\S+ \d+ (\S+) \d+ (\S+) \d+ typ (\S+)/g)) {
    if (m[1].toLowerCase() === 'udp') k.add(m[3] === 'srflx' ? 'P' : m[2].endsWith('.local') ? 'C' : 'L');
  }
  return [...k].sort().join('') || '0';
}

// Attend que le téléphone ait listé ses adresses réseau (2 s au maximum).
export function gathered(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((ok) => {
    const t = setTimeout(ok, 2000);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); }
    });
  });
}
