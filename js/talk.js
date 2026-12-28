// Bouton « Parler » : la voix du parent part vers la chambre, seulement pendant l'appui.
const KEEP = 8000;     // le micro reste prêt 8 s après l'appui, pour reparler sans attendre
const LONGEST = 60000; // sécurité : un appui bloqué ne laisse pas le micro ouvert

const session = (type) => { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* ancien iPhone */ } };

export class Talk {
  constructor(onChange) {
    this.onChange = onChange;
    this.state = 'off'; // off → opening → on
    this.error = '';
    this.endedAt = 0;
  }
  get on() { return this.state === 'on'; }
  // Vrai pendant la parole et juste après : le micro de la chambre entend la voix du parent.
  get echo() { return this.on || Date.now() - this.endedAt < 2500; }

  // La chambre envoie l'offre : on garde la place pour la voix dans la réponse, sans rien envoyer.
  prepare(pc) {
    this.close();
    const t = pc.getTransceivers().find((x) => x.receiver.track?.kind === 'audio');
    if (!t) return;
    t.direction = 'sendrecv';
    this.sender = t.sender;
  }

  async press(dc) {
    if (this.state !== 'off' || !this.sender) return;
    this.held = true;
    this.error = '';
    this.state = 'opening';
    clearTimeout(this.release);
    this.onChange();
    const sender = this.sender;
    try {
      if (this.track?.readyState !== 'live') {
        session('play-and-record');
        const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
        this.track = s.getAudioTracks()[0];
      }
      // Le doigt s'est levé pendant l'ouverture (ou la demande d'autorisation) : rien n'est envoyé.
      if (!this.held || this.sender !== sender) { this._rest(); return; }
      this.track.enabled = true;
      await sender.replaceTrack(this.track);
      if (!this.held || this.sender !== sender) { sender.replaceTrack(null).catch(() => {}); this._rest(); return; }
      this.state = 'on';
      const say = () => { if (dc?.readyState === 'open') { try { dc.send('T'); } catch { /* coupure vue ailleurs */ } } };
      say();
      this.timer = setInterval(say, 300);
      this.limit = setTimeout(() => this.lift(), LONGEST);
      this.onChange();
    } catch (e) {
      this.error = e?.name === 'NotAllowedError' ? "Le micro est refusé. Autorise-le dans les réglages du site, puis réessaie." : `Micro indisponible (${e?.name ?? 'erreur'}).`;
      this._drop();
    }
  }

  lift() {
    this.held = false;
    if (this.state !== 'on') return; // l'ouverture en cours s'arrêtera d'elle-même
    this.sender?.replaceTrack(null).catch(() => {});
    this.endedAt = Date.now();
    this._rest();
  }

  _rest() {
    clearInterval(this.timer);
    clearTimeout(this.limit);
    clearTimeout(this.release);
    if (this.track) this.track.enabled = false;
    this.state = 'off';
    this.release = setTimeout(() => this._drop(), KEEP);
    this.onChange();
  }
  // Éteint vraiment le micro et rend le son normal à l'iPhone.
  _drop() {
    clearInterval(this.timer);
    clearTimeout(this.limit);
    clearTimeout(this.release);
    const had = Boolean(this.track);
    this.track?.stop();
    this.track = null;
    this.state = 'off';
    if (had || this.error) session('playback');
    this.onChange(had);
  }
  // Page quittée : micro éteint tout de suite, la place reste prête.
  away() { this.lift(); if (this.track) this._drop(); }
  close() {
    this.held = false;
    if (this.on) this.endedAt = Date.now();
    this.sender?.replaceTrack(null).catch(() => {});
    this.sender = null;
    if (this.track || this.state === 'on') this._drop();
  }
}
