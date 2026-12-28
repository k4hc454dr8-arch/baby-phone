// Résumé d'une écoute : durée, bruits, coupures et courbe du son. Reste sur ce téléphone, sans aucun son.
const KEEP = 14;
const FULL = 3; // les courbes ne sont gardées que pour les dernières écoutes

export class Night {
  constructor(store) {
    this.store = store;
    this.now = { at: Date.now(), end: Date.now(), cries: 0, cuts: 0, talks: 0, curve: [] };
    this.strip = []; // les 10 dernières minutes, par tranches de 15 s
  }
  // Appelé à chaque signe de vie de la chambre.
  beat(level) {
    const t = Date.now();
    if (!this.live) { this.live = true; this.now.at = t; }
    this.now.end = t;
    const put = (list, size, max) => {
      const k = Math.floor(t / size);
      const last = list.at(-1);
      if (last?.k === k) last.l = Math.max(last.l, level); else { list.push({ k, l: level }); if (list.length > max) list.shift(); }
    };
    put(this.strip, 15000, 40);
    put(this.minutes ??= [], 60000, 900);
    if (t - (this.saved ?? 0) > 60000) this.save();
  }
  add(what) { this.now[what] += 1; this.save(); }
  save() {
    if (!this.live) return;
    this.saved = Date.now();
    this.now.curve = (this.minutes ?? []).map((x) => Math.round(x.l));
    const all = [this.now, ...nights(this.store).filter((n) => n.at !== this.now.at)].slice(0, KEEP);
    this.store.set('nights', JSON.stringify(all.map((n, i) => (i < FULL ? n : { ...n, curve: [] }))));
  }
}

export function nights(store) {
  try {
    const l = JSON.parse(store.get('nights') || '[]');
    return Array.isArray(l) ? l.filter((n) => [n?.at, n?.end, n?.cries, n?.cuts].every(Number.isFinite) && Array.isArray(n.curve)) : [];
  } catch { return []; }
}
export function lasted(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "moins d'une minute";
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}
// Ramène une longue courbe à n colonnes en gardant les pics.
export function columns(curve, n) {
  if (curve.length <= n) return curve;
  return Array.from({ length: n }, (_, i) => Math.max(...curve.slice(Math.floor(i * curve.length / n), Math.max(Math.floor(i * curve.length / n) + 1, Math.floor((i + 1) * curve.length / n)))));
}
