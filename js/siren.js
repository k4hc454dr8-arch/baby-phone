// Alarme jouée par un lecteur audio normal : l'iPhone le laisse sonner même quand on est sur une autre appli.
// Le fichier tourne en boucle depuis le début de l'écoute : 40 s de souffle inaudible, puis la sirène, puis le carillon.
// Tant que tout va bien, on le ramène au début. Si la page se fige, il arrive tout seul à la sirène.
const RATE = 11025;
const SIREN = 40;
const CHIME = 70;
const END = 90;

function build() {
  const n = END * RATE;
  const v = new DataView(new ArrayBuffer(44 + n * 2));
  const word = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  word(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); word(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  word(36, 'data'); v.setUint32(40, n * 2, true);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let s;
    if (t < SIREN) s = (Math.random() - 0.5) * 1.5e-4;
    else if (t < CHIME) {
      phase = (phase + (t % 0.6 < 0.3 ? 990 : 660) / RATE) % 1;
      s = t % 1.3 < 1.2 ? (phase < 0.5 ? 0.75 : -0.75) : 0;
    } else {
      const u = (t - CHIME) % 2.5;
      const k = Math.floor(u / 0.25);
      s = k < 3 ? 0.6 * Math.sin(2 * Math.PI * [523, 659, 784][k] * u) * Math.exp(-(u % 0.25) * 6) : 0;
    }
    v.setInt16(44 + i * 2, s * 32767, true);
  }
  return new Blob([v.buffer], { type: 'audio/wav' });
}

export class Siren {
  // À créer depuis un appui sur un bouton.
  constructor(el) {
    this.el = el;
    this.kind = null;
    this.url = URL.createObjectURL(build());
    el.src = this.url;
    el.loop = true;
    this._play();
  }
  _play() { this.el.play()?.catch(() => {}); }
  get ok() { return !this.el.paused && !this.el.error; }

  // Appelé deux fois par seconde.
  tick() {
    const el = this.el;
    if (el.paused) this._play();
    const t = el.currentTime;
    if (this.kind === 'siren') { if (t < SIREN || t >= CHIME - 1) el.currentTime = SIREN; }
    else if (this.kind === 'chime') { if (t < CHIME || t >= END - 1) el.currentTime = CHIME; }
    else if (t > 8) el.currentTime = 0;
  }
  ring(kind) { this.kind = kind; this.tick(); }
  quiet() { this.kind = null; this.el.currentTime = 0; }
  close() { this.el.pause(); this.el.removeAttribute('src'); this.el.load(); URL.revokeObjectURL(this.url); }
}
