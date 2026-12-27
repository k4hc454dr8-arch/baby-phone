// Petit client MQTT 3.1.1 (QoS 0) par WebSocket, avec reconnexion automatique.
const enc = new TextEncoder();
const dec = new TextDecoder();
const MAX = 65536;

const str = (s) => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };

function packet(type, body) {
  const len = [];
  let n = body.length;
  do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; len.push(d); } while (n);
  const out = new Uint8Array(1 + len.length + body.length);
  out[0] = type;
  out.set(len, 1);
  out.set(body, 1 + len.length);
  return out;
}

export class Mqtt {
  constructor(url, topic, onMessage, onStatus) {
    Object.assign(this, { url, topic, onMessage, onStatus });
    this.ready = false;
    this.closed = false;
    this.tries = 0;
    this._open();
  }

  _open() {
    if (this.closed) return;
    clearTimeout(this.retry);
    this.buf = new Uint8Array(0);
    let ws;
    try { ws = new WebSocket(this.url, 'mqtt'); } catch { this._again(); return; }
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    this.guard = setTimeout(() => this._drop(ws), 10000);
    ws.onopen = () => {
      const id = 'bb' + [...crypto.getRandomValues(new Uint8Array(9))].map((b) => b.toString(36)).join('').slice(0, 18);
      ws.send(packet(0x10, [...str('MQTT'), 4, 2, 0, 30, ...str(id)]));
    };
    ws.onmessage = (e) => { if (ws === this.ws && e.data instanceof ArrayBuffer) this._data(new Uint8Array(e.data), ws); };
    ws.onclose = ws.onerror = () => this._drop(ws);
  }

  _drop(ws) {
    if (ws !== this.ws) return;
    this.ws = null;
    clearTimeout(this.guard);
    clearInterval(this.ping);
    try { ws.close(); } catch { /* déjà fermé */ }
    this._set(false);
    this._again();
  }

  _again() {
    if (this.closed) return;
    const wait = Math.min(15000, 1000 * 2 ** this.tries++) * (0.7 + Math.random() * 0.6);
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this._open(), wait);
  }

  _set(v) { if (this.ready !== v) { this.ready = v; this.onStatus?.(); } }

  _data(chunk, ws) {
    this.lastIn = Date.now();
    const b = new Uint8Array(this.buf.length + chunk.length);
    b.set(this.buf);
    b.set(chunk, this.buf.length);
    let p = 0;
    while (b.length - p >= 2) {
      let len = 0, mul = 1, i = p + 1, done = false;
      while (i < b.length && i < p + 5) {
        const d = b[i++];
        len += (d & 127) * mul;
        mul *= 128;
        if (!(d & 128)) { done = true; break; }
      }
      if (!done) { if (i >= p + 5) { this._drop(ws); return; } break; }
      if (len > MAX) { this._drop(ws); return; }
      if (b.length < i + len) break;
      this._packet(b[p], b.slice(i, i + len), ws);
      if (ws !== this.ws) return;
      p = i + len;
    }
    this.buf = b.slice(p);
  }

  _packet(head, body, ws) {
    const type = head >> 4;
    if (type === 2) { // accueil accepté ?
      if (body[1] !== 0) { this._drop(ws); return; }
      ws.send(packet(0x82, [0, 1, ...str(this.topic), 0]));
    } else if (type === 9) { // abonnement accepté ?
      if (body[2] === 0x80) { this._drop(ws); return; }
      clearTimeout(this.guard);
      this.tries = 0;
      clearInterval(this.ping);
      this.ping = setInterval(() => {
        if (Date.now() - this.lastIn > 45000) this._drop(ws);
        else if (ws.readyState === 1) ws.send(packet(0xc0, []));
      }, 15000);
      this._set(true);
    } else if (type === 3 && body.length >= 2) {
      const n = (body[0] << 8) | body[1];
      const start = 2 + n + (((head >> 1) & 3) ? 2 : 0);
      if (start <= body.length && dec.decode(body.slice(2, 2 + n)) === this.topic) this.onMessage(body.slice(start));
    }
  }

  publish(topic, bytes) {
    if (!this.ready || this.ws?.readyState !== 1) return;
    const t = str(topic);
    const body = new Uint8Array(t.length + bytes.length);
    body.set(t);
    body.set(bytes, t.length);
    this.ws.send(packet(0x30, body));
  }

  // Au retour sur la page : on retente tout de suite au lieu d'attendre.
  wake() { if (!this.closed && !this.ws) { this.tries = 0; this._open(); } }

  close() {
    this.closed = true;
    clearTimeout(this.retry);
    clearTimeout(this.guard);
    clearInterval(this.ping);
    const ws = this.ws;
    this.ws = null;
    try { ws?.close(); } catch { /* rien */ }
    this.ready = false;
  }
}
