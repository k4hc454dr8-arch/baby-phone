// Alarme de secours : tourne avec le son lui-même, donc même si l'iPhone endort le reste de la page.
// Si plus aucun son n'arrive de la chambre pendant 10 s, elle sonne toute seule.
const SILENT = 3e-5; // −90 dB : la chambre envoie toujours un souffle plus fort que ça
class Guard extends AudioWorkletProcessor {
  constructor() {
    super();
    this.heardAt = null; // pas armée tant qu'on n'a rien reçu
    this.holdUntil = 0;
    this.firing = false;
    this.phase = 0;
    this.on = true;
    this.port.onmessage = (e) => {
      if (typeof e.data?.hold === 'number') this.holdUntil = currentTime + e.data.hold;
      if (e.data?.stop) this.on = false;
    };
  }
  process(inputs, outputs) {
    const out = outputs[0][0];
    const inp = inputs[0]?.[0];
    if (inp) for (const v of inp) if (v > SILENT || v < -SILENT) { this.heardAt = currentTime; break; }
    const fire = this.heardAt !== null && currentTime - this.heardAt > 10 && currentTime > this.holdUntil;
    if (fire !== this.firing) { this.firing = fire; this.port.postMessage({ fire }); }
    for (let i = 0; i < out.length; i++) {
      if (fire) {
        const t = currentTime + i / sampleRate;
        this.phase += (t % 0.6 < 0.3 ? 990 : 660) / sampleRate;
        if (this.phase > 1) this.phase -= 1;
        out[i] = t % 1.3 < 1.2 ? (this.phase < 0.5 ? 0.6 : -0.6) : 0;
      } else out[i] = (Math.random() - 0.5) * 2e-4; // souffle inaudible : garde le son de la page actif
    }
    return this.on;
  }
}
registerProcessor('guard', Guard);
