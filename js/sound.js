// Sons d'alerte fabriqués par l'appli (aucun fichier à télécharger, donc rien qui puisse manquer).
export class Sounds {
  // À créer depuis un appui sur un bouton, sinon l'iPhone bloque le son.
  constructor() {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* ancien iPhone */ }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new Ctx();
    this.tap = this.ctx.createMediaStreamDestination(); // copie des alarmes, pour le lecteur de la chambre
    this.resume();
  }
  get ok() { return this.ctx.state === 'running'; }
  resume() { return this.ctx.resume().catch(() => {}); }

  silence() { return this.ctx.createMediaStreamDestination().stream; }

  _note(freq, at, dur, vol, type) {
    const t = this.ctx.currentTime + at;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
    g.gain.setValueAtTime(vol, t + dur - 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.ctx.destination);
    g.connect(this.tap);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
  _pattern(kind) {
    if (!this.ok) return;
    if (kind === 'siren') {
      [0, 0.3, 0.6, 0.9].forEach((at, i) => this._note(i % 2 ? 660 : 990, at, 0.28, 0.7, 'square'));
    } else {
      [523, 659, 784].forEach((f, i) => this._note(f, i * 0.22, 0.4, 0.5, 'triangle'));
    }
    navigator.vibrate?.(kind === 'siren' ? [400, 100, 400] : [200]);
  }
  play(kind) {
    if (this.kind === kind) return;
    this.stop();
    this.kind = kind;
    this._pattern(kind);
    this.timer = setInterval(() => this._pattern(kind), kind === 'siren' ? 1300 : 2500);
  }
  once(kind) { if (!this.kind) this._pattern(kind); }
  stop() { clearInterval(this.timer); this.kind = null; }
  close() { this.stop(); this.ctx.close().catch(() => {}); }
}
