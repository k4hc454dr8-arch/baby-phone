// Téléphone de la chambre : écoute le micro et envoie le son au parent.
import { T } from './config.js';
import { randomId } from './crypto.js';
import { Signal, cleanRelay, gathered, iceConfig, kinds, sameBox } from './signal.js';

const MAX_PEERS = 4;

export class Baby {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.peers = new Map();
    this.stopped = false;
    this.diag = { calls: 0, answers: 0, mine: '-', theirs: '-', box: '?', ice: '-' };
    this.micOk = false;
    this.level = -100;
    this.peak = -100;
    this.lastSound = Date.now();
  }

  // À appeler depuis un appui sur un bouton (obligatoire pour le micro).
  async start(code) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new Ctx({ latencyHint: 'interactive' });
    const resumed = this.ctx.resume();
    // Micro → mesure du niveau, puis amplification avec limiteur → son envoyé.
    this.meter = this.ctx.createAnalyser();
    this.meter.fftSize = 2048;
    this.samples = new Float32Array(2048);
    const gain = this.ctx.createGain();
    gain.gain.value = 3;
    const limit = this.ctx.createDynamicsCompressor();
    limit.threshold.value = -12;
    limit.ratio.value = 12;
    this.out = this.ctx.createMediaStreamDestination();
    this.meter.connect(gain).connect(limit).connect(this.out);
    try {
      await this._mic();
      await resumed;
    } catch (e) {
      this.stop();
      throw e;
    }
    if (this.stopped) return;

    try {
      this.battery = await navigator.getBattery?.();
    } catch { /* niveau de batterie non disponible */ }

    this.signal = new Signal('b', (m) => this._message(m), () => this.onUpdate());
    await this.signal.start(code);
    if (this.stopped) { this.signal.close(); return; }
    this.fast = setInterval(() => this._measure(), 100);
    this.slow = setInterval(() => this._beat(), T.beat);
  }

  async _mic() {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      video: false,
    });
    if (this.stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = stream;
    this.source = this.ctx.createMediaStreamSource(stream);
    this.source.connect(this.meter);
    this.lastSound = Date.now();
    this.micOk = true;
  }

  async _repairMic() {
    if (this.repairing || Date.now() - (this.lastRepair || 0) < 5000) return;
    this.repairing = true;
    this.lastRepair = Date.now();
    try { await this._mic(); } catch { /* on réessaiera dans 5 s */ } finally { this.repairing = false; }
  }

  _measure() {
    this.meter.getFloatTimeDomainData(this.samples);
    let sum = 0;
    for (const v of this.samples) sum += v * v;
    if (sum > 0) this.lastSound = Date.now(); // un vrai micro n'est jamais à zéro parfait
    this.level = Math.max(-100, 10 * Math.log10(sum / this.samples.length + 1e-12));
    this.peak = Math.max(this.peak, this.level);
  }

  _beat() {
    const now = Date.now();
    const track = this.stream?.getAudioTracks()[0];
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    this.micOk = this.ctx.state === 'running' && track?.readyState === 'live' && !track.muted && now - this.lastSound < 6000;
    if (!this.micOk && this.ctx.state === 'running') this._repairMic();

    for (const p of this.peers.values()) if (p.voice?.paused) p.voice.play().catch(() => {});
    const b = this.battery;
    const beat = JSON.stringify({
      l: Math.round(this.peak * 10) / 10,
      m: this.micOk,
      k: this.voiced(2500),
      v: document.visibilityState === 'visible',
      b: b ? Math.round(b.level * 100) : null,
      c: b ? b.charging : null,
    });
    this.peak = -100;

    for (const [pid, p] of this.peers) {
      const quiet = now - p.lastPing;
      if (p.pc.connectionState === 'failed' || p.pc.connectionState === 'closed' || quiet > (p.dc.readyState === 'open' ? T.peerSilent : T.pending)) this._close(pid);
      else if (p.dc.readyState === 'open') { try { p.dc.send(beat); } catch { /* le parent verra la coupure */ } }
    }
    this.onUpdate();
  }

  // Un parent parle-t-il, ou vient-il de parler ?
  voiced(ms) { return [...this.peers.values()].some((p) => Date.now() - (p.talkAt ?? 0) < ms); }
  get listeners() { return [...this.peers.values()].filter((p) => p.dc.readyState === 'open').length; }

  async _message(m) {
    if (this.stopped || typeof m.pid !== 'string' || m.pid.length > 40) return;
    if (m.t === 'call') {
      this.diag.calls++;
      const p = this.peers.get(m.pid);
      if (!p) {
        // La chambre retient le relais du premier parent et le passe à un 2e parent qui ne l'a pas.
        this.relay = cleanRelay(m.relay) ?? this.own ?? this.relay ?? null;
        await this._invite(m.pid, this.relay);
      }
      else if (p.offer && p.pc.signalingState === 'have-local-offer') this.signal.send(p.offer);
    } else if (m.t === 'answer') {
      const p = this.peers.get(m.pid);
      if (!p || m.cid !== p.cid || p.answered || typeof m.sdp !== 'string') return;
      p.answered = true;
      this.diag.answers++;
      this.diag.theirs = kinds(m.sdp);
      this.diag.box = sameBox(p.offer?.sdp, m.sdp);
      try { await p.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }); } catch { this._close(m.pid); }
    }
  }

  async _invite(pid, relay) {
    // Trop de demandes : on retire d'abord celle qui n'est pas vraiment reliée.
    if (this.peers.size >= MAX_PEERS) {
      const idle = [...this.peers].find(([, p]) => p.dc.readyState !== 'open');
      if (!idle) return;
      this._close(idle[0]);
    }
    const pc = new RTCPeerConnection(iceConfig(relay));
    const dc = pc.createDataChannel('beat', { ordered: false, maxRetransmits: 0 });
    const p = { pc, dc, cid: randomId(), lastPing: Date.now() };
    this.peers.set(pid, p);
    pc.oniceconnectionstatechange = () => { this.diag.ice = pc.iceConnectionState; };
    dc.onopen = () => { p.lastPing = Date.now(); };
    dc.onmessage = (e) => { p.lastPing = Date.now(); if (e.data === 'T') p.talkAt = Date.now(); };
    // Voix du parent : silence tant qu'il n'appuie pas sur « Parler ».
    pc.ontrack = (e) => {
      p.voice = new Audio();
      p.voice.srcObject = new MediaStream([e.track]);
      p.voice.play().catch(() => {});
    };
    pc.addTrack(this.out.stream.getAudioTracks()[0], this.out.stream);
    try {
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc, relay);
      if (this.peers.get(pid) !== p) return;
      p.offer = { t: 'offer', pid, cid: p.cid, relay, sdp: pc.localDescription.sdp };
      this.diag.mine = kinds(p.offer.sdp);
      await this.signal.send(p.offer);
    } catch { if (this.peers.get(pid) === p) this._close(pid); }
  }

  _close(pid) {
    const p = this.peers.get(pid);
    this.peers.delete(pid);
    if (p?.voice) { p.voice.pause(); p.voice.srcObject = null; }
    try { p?.pc.close(); } catch { /* déjà fermé */ }
  }

  useRelay(r) { this.own = r; }
  wake() { this.signal?.wake(); this.ctx?.resume().catch(() => {}); }

  stop() {
    this.stopped = true;
    clearInterval(this.fast);
    clearInterval(this.slow);
    for (const pid of [...this.peers.keys()]) this._close(pid);
    this.signal?.close();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
  }
}
