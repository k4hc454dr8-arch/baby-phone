// Lien avec le petit serveur d'alerte : il envoie une notification si l'écoute tombe pendant qu'on est ailleurs.
export const SERVER = 'https://baby-phone-alerte.imagine-521945ed.workers.dev/';
export const VAPID_PUB = 'BLc8zG6aJ9kYxnD8X7fE0nb0lORWr0Cco3pW8PSTpQhMV5cM6OMIhsl9XmjBhrHV0SjldsBRFSfYa-j7vYjLRFw';
export const cleanKey = (k) => (typeof k === 'string' && /^babyphone-[0-9a-f]{18}$/.test(k.trim()) ? k.trim() : null);

// Texte simple : le navigateur n'a pas besoin de demander d'autorisation préalable au serveur.
export async function tell(key, s, extra = {}) {
  const r = await fetch(SERVER, {
    method: 'POST', body: JSON.stringify({ k: key, s, ...extra }),
    credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true, signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`refus ${r.status}`);
  return r.json();
}

// Pendant l'écoute : des nouvelles toutes les 15 s, et tout de suite quand quelque chose change.
export class Beacon {
  constructor(key, note) { this.key = key; this.note = note; this.at = 0; this.last = ''; }
  tick(s, away) {
    if (!this.key) return;
    const now = `${s}${away}`;
    if (now === this.last && Date.now() - this.at < 15000) return;
    this.last = now;
    this.at = Date.now();
    tell(this.key, s, { away }).then(
      () => { if (this.fine !== true) this.note('Surveillance par notification active'); this.fine = true; },
      (e) => { if (this.fine !== false) this.note(`Serveur d'alerte injoignable (${e?.message || e?.name})`); this.fine = false; },
    );
  }
  stop() { if (this.key && this.at) tell(this.key, 'stop').catch(() => {}); }
}
