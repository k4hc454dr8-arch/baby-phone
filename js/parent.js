// Téléphone du parent : reçoit le son, surveille la liaison et sonne en cas de problème.
import { SENS, T } from './config.js';
import { randomId } from './crypto.js';
import { Signal, cleanRelay, gathered, iceConfig, kinds, sameBox } from './signal.js';
import { Beacon } from './alert.js';
import { Siren } from './siren.js';
import { Sounds } from './sound.js';
import { Talk } from './talk.js';

export class Parent {
  constructor(audio, sirenAudio, onUpdate) {
    this.audio = audio;
    this.sirenAudio = sirenAudio;
    this.onUpdate = onUpdate;
    this.state = 'search'; // search → live → lost → live…
    this.alarm = null;     // { kind: 'lost' | 'mic' | 'cry', since }
    this.level = -100;
    this.sens = 2;
    this.log = [];
    this.onNote = null;
    this.recent = [];
    this.snoozed = {};
    this.stopped = false;
    this.muted = false;
    this.mode = 'web';
    this.relayAccess = null;
    this.alertKey = null;
    this.talk = new Talk((freed) => {
      this._volume();
      if (freed) this.touch(); // l'iPhone peut avoir mis la lecture en pause en ouvrant le micro
      this.onUpdate();
    });
    this.diag = { offers: 0, fails: 0, mine: '-', theirs: '-', box: '?', ice: '-' };
  }

  // À appeler depuis un appui sur un bouton (obligatoire pour le son).
  async start(code) {
    this.sounds = new Sounds();
    this.siren = new Siren(this.sirenAudio);
    this._controls();
    this.beacon = new Beacon(this.alertKey, (t) => this.note(t));
    // Lance tout de suite un son vide : l'iPhone n'autorise la lecture que pendant l'appui.
    this.audio.srcObject = this.sounds.silence();
    this.audio.play()?.catch(() => {});
    this.lastTick = Date.now();
    this.tick = setInterval(() => this._tick(), 500);
    this.stats = setInterval(() => this._flow(), 2000);
    this.signal = new Signal('p', (m) => this._message(m), () => this.onUpdate());
    await this.signal.start(code);
    if (this.stopped) { this.signal.close(); return; }
    this.note(`Écoute lancée, repère ${this.signal.mark}`);
    this._attempt();
  }

  // big : événement utile aux parents. Le reste ne sert qu'à comprendre une panne.
  note(text, big = false) {
    this.log.unshift(big ? { at: Date.now(), text, big } : { at: Date.now(), text });
    this.log.length = Math.min(this.log.length, 120);
    this.onNote?.(this.log);
  }

  // --- Liaison ---
  _attempt() {
    if (this.cid && this.state !== 'live') { // la chambre avait répondu, mais la liaison n'a pas abouti
      this.diag.fails++;
      this.note(`Échec ${this.diag.fails} : ${this.diag.mine}/${this.diag.theirs}, ${this.pc?.connectionState ?? 'rien'}`);
    }
    this._hangup();
    if (this.stopped) return;
    const pid = randomId();
    this.pid = pid;
    this.attemptAt = Date.now();
    const call = () => { if (this.pid === pid && !this.cid) this.signal.send({ t: 'call', pid, relay: this.relayAccess }); };
    call();
    this.caller = setInterval(call, T.callEvery);
  }

  // Le relais peut arriver après le début de l'écoute : on réessaie tout de suite avec lui.
  useRelay(r) {
    const first = !this.relayAccess;
    this.relayAccess = r;
    if (first && this.pid && this.state !== 'live' && !this.stopped) { this.note('Relais reçu'); this._attempt(); }
  }
  get hasRelay() { return Boolean(this.relayAccess || this.lent); }

  _hangup() {
    clearInterval(this.caller);
    this.talk.close();
    this.pid = this.cid = this.answer = null;
    const pc = this.pc;
    this.pc = null;
    if (pc) { pc.ontrack = pc.ondatachannel = pc.onconnectionstatechange = null; pc.close(); }
  }

  async _message(m) {
    if (this.stopped || m.t !== 'offer' || !this.pid || m.pid !== this.pid) return;
    if (typeof m.sdp !== 'string' || typeof m.cid !== 'string') return;
    if (this.cid) { // déjà répondu : on renvoie la réponse si elle s'est perdue
      if (m.cid === this.cid && this.answer) this.signal.send(this.answer);
      return;
    }
    this.cid = m.cid;
    this.diag.offers++;
    this.diag.theirs = kinds(m.sdp);
    this.note('La chambre a répondu');
    clearInterval(this.caller);
    this.attemptAt = Date.now();
    const pid = this.pid;
    const relay = this.relayAccess ?? cleanRelay(m.relay);
    this.lent = relay; // prêté par la chambre si ce téléphone n'en a pas
    const pc = new RTCPeerConnection(iceConfig(relay));
    this.pc = pc;
    pc.oniceconnectionstatechange = () => {
      if (this.pc !== pc) return;
      this.diag.ice = pc.iceConnectionState;
      this.note(`Passage direct : ${pc.iceConnectionState}`);
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0] || new MediaStream([e.track]);
      this.borrowed = false;
      this.remote = stream;
      this.audio.srcObject = stream;
      this._route(stream);
      this.playSound();
    };
    pc.ondatachannel = (e) => {
      const dc = e.channel;
      this.dc = dc;
      this.note('Canal ouvert');
      dc.onmessage = (x) => { if (this.pc === pc) this._beat(x.data); };
    };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc || pc.connectionState !== 'failed') return;
      if (this.state === 'live') this._lose(); else this._attempt();
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      if (this.pc !== pc) return;
      this.talk.prepare(pc);
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc, relay);
      if (this.pc !== pc) return;
      this.diag.mine = kinds(pc.localDescription.sdp);
      this.diag.box = sameBox(pc.localDescription.sdp, m.sdp);
      this.answer = { t: 'answer', pid, cid: m.cid, sdp: pc.localDescription.sdp };
      await this.signal.send(this.answer);
    } catch { if (this.pc === pc) this._attempt(); }
  }

  // Empêche les boutons pause de l'écran verrouillé d'arrêter l'écoute sans qu'on s'en rende compte.
  _controls() {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: 'Écoute de la chambre', artist: 'Baby Phone' });
      for (const a of ['play', 'pause', 'stop']) navigator.mediaSession.setActionHandler(a, () => { this.playSound(); this.siren.tick(); });
    } catch { /* non disponible */ }
  }
  // Une seule porte pour les alarmes : lecteur audio d'abord, et l'autre moteur de son s'il est arrêté.
  _ring(kind) {
    this.siren.ring(kind);
    const away = document.visibilityState !== 'visible';
    if (this.siren.ok && !away) this.sounds.stop(); else this.sounds.play(kind);
    // Hors de la page : la sirène sort aussi par le lecteur de la chambre, celui qu'on entend déjà.
    if (away && kind === 'siren' && !this.borrowed) {
      this.borrowed = true;
      this.audio.srcObject = this.sounds.tap.stream;
      this._volume();
      this.playSound();
      this.note(`Sirène hors page : ${this._health()}`);
    }
  }
  _quiet() {
    this.siren.quiet();
    this.sounds.stop();
    if (this.borrowed) {
      this.borrowed = false;
      if (this.remote) { this.audio.srcObject = this.remote; this.playSound(); }
      this._volume();
    }
  }
  _health() {
    const s = this.sirenAudio;
    return `lecteur ${s.paused ? 'arrêté' : 'actif'} ${Math.round(s.currentTime)} s, chambre ${this.audio.paused ? 'arrêtée' : 'active'}, moteur ${this.sounds.ctx.state}, lecture ${this.mode === 'web' ? 'A' : 'B'}`;
  }

  // Deux façons de lire le son : 'web' (même chemin que l'alarme) ou 'balise' (lecteur de la page).
  _route(stream) {
    const ctx = this.sounds.ctx;
    this.input?.disconnect();
    if (!this.gain) {
      this.gain = ctx.createGain();
      this.gain.connect(ctx.destination);
      this.ear = ctx.createAnalyser(); // mesure le son vraiment reçu
      this.earData = new Float32Array(this.ear.fftSize);
    }
    try {
      this.input = ctx.createMediaStreamSource(stream);
      this.input.connect(this.gain);
      this.input.connect(this.ear);
    } catch { this.input = null; this.mode = 'balise'; }
    this._volume();
  }
  _volume() {
    // Hors de la page, l'iPhone coupe la lecture « web » : on passe alors par la balise.
    const web = this.mode === 'web' && this.sounds?.ok && document.visibilityState === 'visible';
    if (this.gain) this.gain.gain.value = web && !this.muted && !this.talk.on ? 1.5 : 0;
    const mute = !this.borrowed && (web || this.muted || this.talk.on);
    if (this.audio.muted !== mute) this.audio.muted = mute;
  }
  // On ne parle que si l'écoute va bien. Parler répond aussi à l'alerte de bruit.
  get canTalk() { return this.state === 'live' && Boolean(this.talk.sender) && document.visibilityState === 'visible' && [undefined, 'cry'].includes(this.alarm?.kind) && !this.testing; }
  speak() {
    if (!this.canTalk) return;
    if (this.alarm) this.acknowledge();
    this.talk.press(this.dc);
  }
  hush() { this.talk.lift(); }

  setMuted(m) { this.muted = m; this._volume(); }
  setMode(m) { this.mode = m; this._volume(); this.touch(); }

  // Niveau du son reçu, en dB (−100 = silence total).
  get heard() {
    if (!this.input) return -100;
    this.ear.getFloatTimeDomainData(this.earData);
    let sum = 0;
    for (const v of this.earData) sum += v * v;
    return Math.max(-100, Math.round(10 * Math.log10(sum / this.earData.length + 1e-10)));
  }

  // Safari cache l'adresse de l'iPhone tant que le micro n'est pas autorisé, et ça peut bloquer la liaison.
  // On allume le micro le temps de se relier ; rien n'est écouté ni envoyé, puis on l'éteint.
  async unlock() {
    try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch { /* ancien iPhone */ }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (this.stopped || this.state === 'live') { s.getTracks().forEach((t) => t.stop()); this._endUnlock(); return; }
      this.key = s;
      this.note('Déblocage : micro autorisé');
    } catch (e) {
      this.note(`Déblocage refusé (${e?.name ?? 'erreur'})`);
      this._endUnlock();
      return;
    }
    this._attempt();
    this.onUpdate();
  }
  _endUnlock() {
    this.key?.getTracks().forEach((t) => t.stop());
    this.key = null;
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* ancien iPhone */ }
  }

  playSound() {
    const p = this.audio.play();
    p?.then(() => { this.blocked = false; this.onUpdate(); }, (e) => {
      if (e?.name !== 'AbortError') { this.blocked = true; this.onUpdate(); }
    });
  }

  // Appui sur l'écran : débloque le son si l'iPhone l'avait coupé.
  touch() {
    if (this.stopped) return;
    this.sounds.resume();
    if (this.audio.srcObject && this.audio.paused) this.playSound();
  }

  // --- Signes de vie de la chambre ---
  _beat(data) {
    let b;
    try { b = JSON.parse(data); } catch { return; }
    if (!b || typeof b.l !== 'number' || !Number.isFinite(b.l)) return;
    const now = Date.now();
    this.lastBeat = now;
    if (this.state !== 'live') {
      this.note(this.state === 'lost' ? 'Liaison rétablie' : 'Relié à la chambre', true);
      this.state = 'live';
      this.liveAt = now;
      this.packets = null;
      this._endUnlock();
      this.flowAt = now;
      this.recent = [];
      this.micBadAt = this.pausedAt = null;
      this.snoozed = {};
      if (this.alarm?.kind === 'lost') this._clear();
    }
    this.level = Math.max(-100, Math.min(0, b.l));
    this.night?.beat(this.level);
    this.visible = b.v !== false;
    const pct = Number.isFinite(b.b) ? b.b : null;
    if (this.charging === true && b.c === false) { this.note('Chargeur débranché dans la chambre', true); this.sounds.once('chime'); }
    this.charging = typeof b.c === 'boolean' ? b.c : null;
    this.battery = pct;
    const low = pct !== null && pct <= 20 && this.charging === false;
    if (low && !this.lowBattery) { this.note(`Batterie faible dans la chambre : ${pct} %`, true); this.sounds.once('chime'); }
    this.lowBattery = low;

    if (b.m === false) this.micBadAt ??= now; else this.micBadAt = null;

    // Pleurs : bruit fort et qui dure (4 mesures sur 6, soit environ 2 s), pas un simple choc.
    // La voix d'un parent, entendue par le micro de la chambre, n'est pas un pleur.
    const voice = this.talk.echo || b.k === true;
    this.recent.push(!voice && this.level >= SENS[this.sens]);
    if (this.recent.length > 6) this.recent.shift();
    if (!voice && this.level >= SENS[this.sens]) this.loudAt = now;
    // Rien pendant les 15 premières secondes : on vient de manipuler les téléphones, il y a toujours du bruit.
    const settled = now - this.liveAt > 15000;
    if (settled && this.recent.filter(Boolean).length >= 4) this._raise('cry', 'Bruit fort dans la chambre');
    else if (this.alarm?.kind === 'cry' && now - this.loudAt > 15000) this._clear();
    this.onUpdate();
  }

  // Vérifie que du son arrive vraiment, pas seulement les signes de vie.
  async _flow() {
    const pc = this.pc;
    if (this.state !== 'live' || !pc) return;
    if (this.dc?.readyState === 'open') { try { this.dc.send('.'); } catch { /* coupure vue ailleurs */ } }
    let n = null;
    try {
      const all = await pc.getStats();
      all.forEach((s) => {
        if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') {
          this.relay = [s.localCandidateId, s.remoteCandidateId].some((id) => all.get(id)?.candidateType === 'relay');
        }
      });
      all.forEach((s) => { if (s.type === 'inbound-rtp' && (s.kind || s.mediaType) === 'audio') n = s.packetsReceived; });
    } catch { return; }
    if (this.pc !== pc) return;
    if (n !== null && n !== this.packets) { this.packets = n; this.flowAt = Date.now(); }
  }

  _lose() {
    this._hangup();
    this.diag.fails = 0;
    this.state = 'lost';
    this.lostAt = Date.now();
    this.level = -100;
    this.note('Liaison coupée', true);
    this.night?.add('cuts');
    if (this.alarm && this.alarm.kind !== 'lost') this._clear();
    this._attempt();
    this.onUpdate();
  }

  _tick() {
    const now = Date.now();
    const gap = now - this.lastTick;
    this.lastTick = now;
    this._volume();
    this.siren.tick();
    // Le serveur ne surveille qu'après une première liaison réussie.
    if (this.liveAt) this.beacon.tick(['lost', 'mic'].includes(this.alarm?.kind) ? this.alarm.kind : 'ok', document.visibilityState !== 'visible');
    if (this.alarm) this._ring(this.alarm.kind === 'cry' ? 'chime' : 'siren');
    if (gap > 5000) { // l'iPhone avait endormi la page
      this.sleptFor = gap;
      this.sleptAt = now;
      this.note(`Écoute interrompue ${Math.round(gap / 1000)} s : l'iPhone était en veille ou sur une autre appli`);
      this.lastBeat = this.flowAt = now; // on laisse 5 s à la liaison pour revenir
      if (this.state === 'lost') this.lostAt = now;
      this.signal.wake();
      this.touch();
    }
    if (!this.sounds.ok) this.sounds.resume();

    if (this.state === 'live') {
      if (now - this.lastBeat > T.lostAfter) this._lose();
      else {
        // Lecture en pause (appel reçu, autre appli…) : on relance, et on sonne si ça ne repart pas.
        if (this.audio.paused) { this.pausedAt ??= now; this.playSound(); } else this.pausedAt = null;
        const deaf = now - this.flowAt > T.audioDead || (this.pausedAt && now - this.pausedAt > T.audioDead);
        const mic = this.micBadAt && now - this.micBadAt > 3000;
        if (deaf || mic) this._raise('mic', 'Le son de la chambre ne passe plus');
        else if (this.alarm?.kind === 'mic') { this.note('Le son est revenu', true); this._clear(); }
      }
    } else {
      const almost = ['connected', 'completed'].includes(this.pc?.iceConnectionState);
      if (now - this.attemptAt > T.attemptMax * (almost ? 2 : 1)) this._attempt();
      if (this.state === 'lost' && now - this.lostAt > T.alarmAfter) this._raise('lost', 'Alarme : la chambre ne répond plus');
    }
    this.onUpdate();
  }

  // --- Alarmes ---
  _raise(kind, text) {
    if (Date.now() < (this.snoozed[kind] || 0)) return;
    if (this.alarm?.kind === kind || (this.alarm && kind === 'cry')) return; // une panne passe avant les pleurs
    this.alarm = { kind, since: Date.now() };
    this.note(text, true);
    if (kind === 'cry') this.night?.add('cries');
    if (kind !== 'cry') this.talk.lift(); // la sirène ne doit pas partir dans la chambre
    this._ring(kind === 'cry' ? 'chime' : 'siren');
  }
  _clear() { this.alarm = null; this._quiet(); }

  acknowledge() {
    if (!this.alarm) return;
    this.snoozed[this.alarm.kind] = Date.now() + (this.alarm.kind === 'cry' ? 60000 : T.snooze);
    this._clear();
    this.onUpdate();
  }

  // L'alarme part après 10 s, pour avoir le temps de changer d'appli, et sonne 10 s.
  test(update) {
    if (this.alarm) return;
    this.sounds.resume();
    this._stopTest();
    let left = 10;
    update(left);
    this.testing = setInterval(() => {
      left -= 1;
      update(left);
      if (this.alarm) { this._stopTest(); update(null); return; }
      if (left <= 0 && left > -10) this._ring('siren');
      if (left === -5) this.note(`Essai d'alarme, page ${document.visibilityState === 'visible' ? 'ouverte' : 'cachée'} : ${this._health()}`);
      if (left <= -10) { this._stopTest(); this._quiet(); update(null); }
    }, 1000);
  }
  _stopTest() { clearInterval(this.testing); this.testing = null; }

  stop() {
    this.stopped = true;
    this.night?.save();
    clearInterval(this.tick);
    clearInterval(this.stats);
    this._stopTest();
    this._hangup();
    this._endUnlock();
    this.signal?.close();
    this.beacon?.stop();
    this.siren?.close();
    this.sounds?.close();
    this.audio.srcObject = null;
  }
}
