// Prévient par une notification (appli gratuite ntfy) quand l'alarme part et qu'on n'est pas sur la page.
// Le message ne contient ni son, ni code de liaison, ni nom.
const URL_NTFY = 'https://ntfy.sh/';
export const cleanTopic = (t) => (typeof t === 'string' && /^babyphone-[0-9a-f]{24}$/.test(t) ? t : null);

export async function push(topic, title, message, priority = 5) {
  const r = await fetch(URL_NTFY, {
    method: 'POST',
    body: JSON.stringify({ topic, title, message, priority, tags: ['baby'] }),
    referrerPolicy: 'no-referrer',
    credentials: 'omit',
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`refus ${r.status}`);
}

export class Notifier {
  constructor(topic, note) { this.topic = topic; this.note = note; this.sent = 0; this.nextAt = 0; }

  // Appelé deux fois par seconde. what : texte de l'alarme en cours, ou null.
  tick(what, away) {
    if (!this.topic) return;
    if (!what || !away) {
      this.sent = 0;
      this.nextAt = 0;
      return;
    }
    // Toutes les 15 s pendant 5 min, puis toutes les 2 min : ntfy limite le nombre de messages par jour.
    if (Date.now() < this.nextAt || this.sent >= 60) return;
    this.sent += 1;
    this.nextAt = Date.now() + (this.sent < 20 ? 15000 : 120000);
    const n = this.sent;
    push(this.topic, 'Baby Phone', what).then(
      () => { if (n === 1) this.note('Notification envoyée'); },
      (e) => { this.note(`Notification non envoyée (${e?.message || e?.name})`); },
    );
  }
}
