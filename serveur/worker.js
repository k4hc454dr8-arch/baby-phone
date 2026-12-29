// Baby Phone : surveille l'écoute et prévient par notification directe sur l'iPhone (Web Push).
// L'iPhone donne des nouvelles toutes les 15 s. Panne signalée, ou plus de nouvelles : notification.
// Chaque compte a sa clé d'alerte.
// Comptes : le téléphone transforme le mot de passe avant l'envoi. Le serveur ne reçoit jamais le mot de passe,
// et le code de liaison est rangé chiffré avec une clé qu'il ne connaît pas.
import { DurableObject } from 'cloudflare:workers';

const STATES = new Set(['ok', 'lost', 'mic', 'stop', 'hush', 'test', 'sub']);
// Seuls les services de notification d'Apple et de Google sont acceptés.
function endpoint(e) {
  try {
    const u = new URL(e);
    return u.protocol === 'https:' && e.length < 1500 && (u.hostname.endsWith('.push.apple.com') || u.hostname === 'fcm.googleapis.com') ? u.href : null;
  } catch { return null; }
}
const b64 = (d) => btoa(typeof d === 'string' ? d : String.fromCharCode(...new Uint8Array(d))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
async function sha(s) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const name = (v) => { const s = typeof v === 'string' ? v.normalize('NFC').replace(/[\p{C}<>]/gu, '').replace(/\s+/g, ' ').trim() : ''; return s.length >= 1 && s.length <= 40 ? s : null; };
const mail = (v) => { const s = typeof v === 'string' ? v.trim().toLowerCase() : ''; return s.length <= 120 && /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/.test(s) ? s : null; };
const isAuth = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);
const isVault = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{20,3000}$/.test(v);

// D'où vient l'appel. En IPv6, une box a des milliards d'adresses : on ne garde que le début, commun à toute la box
// (/64), et le début du quartier (/48), pour que changer la fin de l'adresse ne remette pas les compteurs à zéro.
function places(ip) {
  const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4 || !ip.includes(':')) return { box: v4?.[1] ?? ip, area: null };
  const [a, b] = ip.toLowerCase().split('%')[0].split('::');
  const x = a ? a.split(':') : [];
  const y = b ? b.split(':') : [];
  const g = (b === undefined ? x : [...x, ...Array(Math.max(0, 8 - x.length - y.length)).fill('0'), ...y]).map((n) => n.replace(/^0+(?=.)/, ''));
  return { box: `${g.slice(0, 4).join(':')}/64`, area: `${g.slice(0, 3).join(':')}/48` };
}

async function same(a, b) {
  const h = (s) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  const [x, y] = await Promise.all([h(a), h(b)]);
  return crypto.subtle.timingSafeEqual(x, y);
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('origin');
    if (origin !== env.SITE) return new Response('non', { status: 403 });
    const reply = (status, data) => new Response(JSON.stringify(data), {
      status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': env.SITE, vary: 'origin', 'cache-control': 'no-store' },
    });
    if (req.method !== 'POST' || Number(req.headers.get('content-length') ?? 0) > 6000) return reply(400, { ok: false });
    let m;
    try { m = JSON.parse((await req.text()).slice(0, 6000)); } catch { return reply(400, { ok: false }); }
    if (new URL(req.url).pathname === '/compte') return account(req, env, m, reply);
    if (typeof m?.k !== 'string' || m.k.length > 100 || !STATES.has(m.s)) return reply(typeof m?.k === 'string' && STATES.has(m.s) ? 401 : 400, { ok: false });
    if (!/^babyphone-[0-9a-f]{18}$/.test(m.k)) return reply(401, { ok: false });
    const r = await env.WATCH.get(env.WATCH.idFromName(`k:${await sha(m.k)}`)).beat(m.s, m.away === true, m.e);
    return r ? reply(200, r) : reply(401, { ok: false });
  },
};

async function account(req, env, m, reply) {
  const { box, area } = places(req.headers.get('cf-connecting-ip') ?? '');
  const gate = async (x) => env.GATE.get(env.GATE.idFromName(`ip:${await sha(x + env.SALT)}`));
  // Une limite pour la box, une plus large pour le quartier.
  const pass = async (what, max, span) => (await (await gate(box)).pass(what, max, span)) && (!area || (await (await gate(area)).pass(what, max * 3, span)));
  const from = await sha(`compte:${area ?? box}${env.SALT}`); // empreinte : l'adresse elle-même n'est jamais gardée
  if (m?.a === 'signup' || m?.a === 'login') {
    const email = mail(m.email);
    if (!email || !isAuth(m.auth)) return reply(400, { ok: false, e: 'form' });
    if (!(await pass(m.a, m.a === 'signup' ? 5 : 40, m.a === 'signup' ? 86400000 : 3600000))) return reply(429, { ok: false, e: 'slow' });
    const id = await sha(email);
    const acc = env.ACCOUNT.get(env.ACCOUNT.idFromName(id));
    if (m.a === 'login') { const r = await acc.login(id, m.auth, from); return reply(r.ok ? 200 : r.e === 'locked' ? 429 : 401, r); }
    const first = name(m.first);
    const last = name(m.last);
    if (!first || !last || !isVault(m.vault)) return reply(400, { ok: false, e: 'form' });
    if (await acc.exists()) return reply(409, { ok: false, e: 'exists' });
    const total = env.GATE.get(env.GATE.idFromName('comptes'));
    if (!(await total.take(Number(env.MAX_ACCOUNTS)))) return reply(503, { ok: false, e: 'full' });
    const r = await acc.signup(id, { first, last, email, auth: m.auth, vault: m.vault }, from);
    if (!r.ok) await total.give();
    return reply(r.ok ? 200 : 409, r);
  }
  // Mot de passe oublié : même réponse que l'e-mail existe ou non.
  if (m?.a === 'forgot') {
    const email = mail(m.email);
    if (!email) return reply(400, { ok: false, e: 'form' });
    if (!(await pass('forgot', 5, 3600000))) return reply(429, { ok: false, e: 'slow' });
    const id = await sha(email);
    await env.ACCOUNT.get(env.ACCOUNT.idFromName(id)).forgot(id);
    return reply(200, { ok: true });
  }
  if (m?.a === 'link' || m?.a === 'reset') {
    const l = /^([0-9a-f]{64})\.([0-9a-f]{64})$/.exec(typeof m.l === 'string' ? m.l : '');
    if (!l || !(await pass('link', 30, 3600000))) return reply(400, { ok: false, e: 'link' });
    const r = await env.ACCOUNT.get(env.ACCOUNT.idFromName(l[1])).reset(l[1], l[2], m, from);
    return reply(r.ok ? 200 : 400, r);
  }
  // Tout le reste demande d'être connecté. Le jeton contient l'adresse du compte (son empreinte) et un secret.
  const t = /^([0-9a-f]{64})\.([0-9a-f]{64})$/.exec(typeof m?.t === 'string' ? m.t : '');
  if (!t) return reply(401, { ok: false, e: 'out' });
  const r = await env.ACCOUNT.get(env.ACCOUNT.idFromName(t[1])).act(t[2], m);
  if (r.ok && m.a === 'delete') await env.GATE.get(env.GATE.idFromName('comptes')).give();
  return reply(r.ok ? 200 : r.e === 'out' || r.e === 'bad' ? 401 : r.e === 'locked' ? 429 : 400, r);
}

// Compteurs : essais par connexion Internet, et nombre total de comptes.
export class Gate extends DurableObject {
  async pass(what, max, span) {
    const now = Date.now();
    const c = (await this.ctx.storage.get(what)) ?? { n: 0, until: now + span };
    if (now > c.until) { c.n = 0; c.until = now + span; }
    c.n += 1;
    await this.ctx.storage.put(what, c);
    await this.ctx.storage.setAlarm(now + 86400000);
    return c.n <= max;
  }
  async alarm() { await this.ctx.storage.deleteAll(); }
  async take(max) {
    const n = (await this.ctx.storage.get('n')) ?? 0;
    if (n >= max) return false;
    await this.ctx.storage.put('n', n + 1);
    return true;
  }
  async give() { await this.ctx.storage.put('n', Math.max(0, ((await this.ctx.storage.get('n')) ?? 0) - 1)); }
}

export class Account extends DurableObject {
  async exists() { return Boolean(await this.ctx.storage.get('a')); }
  me(a) { return { first: a.first, last: a.last, email: a.email }; }

  // Vérifie le mot de passe transformé. 8 erreurs depuis un endroit : cet endroit attend 15 minutes, pas les autres.
  // 50 erreurs en une heure depuis des endroits inconnus : tous les inconnus attendent. Là où un parent s'est déjà
  // connecté, ça marche toujours. Ailleurs, il reste « Mot de passe oublié ».
  async check(a, auth, from, home = false) {
    if (!a) return 'bad';
    const st = this.ctx.storage;
    const now = Date.now();
    const known = home || ((await st.get('known')) ?? []).some((x) => x.p === from && x.until > now);
    const all = ((await st.get('tries')) ?? []).filter((x) => x.until > now || x.end > now);
    const at = (p, span) => { let x = all.find((y) => y.p === p); if (!x) { x = { p, n: 0, until: 0, end: now + span }; all.push(x); } return x; };
    const mine = at(from, 900000);
    const rest = known ? null : at('*', 3600000);
    if (mine.until > now || rest?.until > now) return 'locked';
    // L'essai est compté AVANT la vérification : cent essais envoyés au même instant ne passent pas tous.
    mine.n += 1;
    mine.end = now + 900000;
    if (mine.n >= 8) { mine.n = 0; mine.until = now + 900000; }
    if (rest && ++rest.n >= 50) { rest.n = 0; rest.until = now + 900000; }
    await st.put('tries', all.slice(-300));
    if (!isAuth(auth) || !(await same(await sha(a.salt + auth), a.hash))) return 'bad';
    // Bon mot de passe : cet essai ne compte plus.
    const cur = ((await st.get('tries')) ?? []).filter((x) => x.p !== from);
    const star = rest && cur.find((x) => x.p === '*');
    if (star) { if (star.n) star.n -= 1; else { star.n = 49; star.until = 0; } }
    await st.put('tries', cur);
    if (!home) await this.trust(from);
    return 'ok';
  }
  // Retient les 10 derniers endroits d'où un parent s'est connecté, 90 jours au plus.
  async trust(from) {
    const now = Date.now();
    const list = ((await this.ctx.storage.get('known')) ?? []).filter((x) => x.p !== from && x.until > now).slice(-9);
    await this.ctx.storage.put('known', [...list, { p: from, until: now + 90 * 86400000 }]);
  }

  async open(id) {
    const s = hex(32);
    const now = Date.now();
    const list = ((await this.ctx.storage.get('s')) ?? []).filter((x) => x.until > now).slice(-9);
    list.push({ h: await sha(s), until: now + 400 * 86400000 });
    await this.ctx.storage.put('s', list);
    return `${id}.${s}`;
  }

  async signup(id, p, from) {
    if (await this.exists()) return { ok: false, e: 'exists' };
    const salt = hex(16);
    const alert = `babyphone-${hex(9)}`;
    const a = { first: p.first, last: p.last, email: p.email, salt, hash: await sha(salt + p.auth), vault: p.vault, alert, at: Date.now() };
    await this.ctx.storage.put('a', a);
    await this.trust(from);
    await this.env.WATCH.get(this.env.WATCH.idFromName(`k:${await sha(alert)}`)).enable();
    return { ok: true, t: await this.open(id), me: this.me(a), vault: a.vault, alert };
  }

  async login(id, auth, from) {
    const a = await this.ctx.storage.get('a');
    const r = await this.check(a, auth, from);
    if (r !== 'ok') return { ok: false, e: r };
    return { ok: true, t: await this.open(id), me: this.me(a), vault: a.vault, alert: a.alert };
  }

  async forgot(id) {
    const st = this.ctx.storage;
    const a = await st.get('a');
    if (!a) return;
    const now = Date.now();
    const old = (await st.get('r')) ?? { sent: [] };
    const sent = old.sent.filter((t) => now - t < 3600000);
    if (sent.length >= 3) return; // 3 e-mails par heure au plus
    const secret = hex(32);
    await st.put('r', { h: await sha(secret), until: now + 1800000, sent: [...sent, now] });
    this.ctx.waitUntil(this.send(a, `${this.env.APP}#r=${id}.${secret}`));
  }

  async send(a, link) {
    const safe = a.first.replace(/[&"']/g, ' ');
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${this.env.RESEND_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: this.env.MAIL_FROM, reply_to: this.env.MAIL_REPLY, to: [a.email],
          subject: 'Choisis un nouveau mot de passe Baby Phone',
          text: `Bonjour ${a.first},\n\nOuvre ce lien pour choisir un nouveau mot de passe. Il marche une seule fois, pendant 30 minutes :\n${link}\n\nSi tu n'as rien demandé, ne fais rien : ton mot de passe ne change pas.\n\nBaby Phone`,
          html: `<div style="font:17px/1.5 system-ui,sans-serif;color:#1a1530;max-width:460px"><p>Bonjour ${safe},</p><p>Appuie sur ce bouton pour choisir un nouveau mot de passe. Il marche une seule fois, pendant 30 minutes.</p><p><a href="${link}" style="display:inline-block;background:#1a1530;color:#ffe6ad;padding:14px 26px;border-radius:28px;text-decoration:none;font-weight:600">Choisir un mot de passe</a></p><p>Si tu n'as rien demandé, ne fais rien : ton mot de passe ne change pas.</p><p>Baby Phone</p></div>`,
        }),
        signal: AbortSignal.timeout(10000),
      });
      console.log('mail', r.status, (await r.text()).slice(0, 200));
    } catch (e) { console.log('mail', String(e)); }
  }

  // Sans nouveau mot de passe : vérifie juste le lien. Avec : change le mot de passe et déconnecte tous les téléphones.
  async reset(id, secret, m, from) {
    const st = this.ctx.storage;
    const a = await st.get('a');
    const r = await st.get('r');
    if (!a || !r?.h || r.until < Date.now() || !(await same(await sha(secret), r.h))) return { ok: false, e: 'link' };
    if (m.a === 'link') return { ok: true, me: this.me(a) };
    if (!isAuth(m.auth) || !isVault(m.vault)) return { ok: false, e: 'form' };
    const salt = hex(16);
    await st.put('a', { ...a, salt, hash: await sha(salt + m.auth), vault: m.vault });
    await st.put('r', { sent: r.sent });
    await st.delete('s');
    await st.delete('tries');
    await st.delete('known');
    await this.trust(from);
    return { ok: true, t: await this.open(id), me: this.me(a), vault: m.vault, alert: a.alert };
  }

  // Accès au relais, pour les comptes connectés seulement. Valable 48 h, puis il s'éteint tout seul.
  async relay() {
    const st = this.ctx.storage;
    const now = Date.now();
    const old = await st.get('turn');
    if (old && old.until - now > 129600000) return old; // encore 36 h : assez pour une nuit
    const left = old && old.until - now > 3600000 ? old : null;
    if (!this.env.TURN_ID || !this.env.TURN_KEY) return left;
    try {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${this.env.TURN_ID}/credentials/generate-ice-servers`, {
        method: 'POST', headers: { authorization: `Bearer ${this.env.TURN_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({ ttl: 172800 }), signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) { console.log('relais', r.status); return left; }
      const s = (await r.json()).iceServers?.find((x) => x.username && x.credential);
      if (!s) return left;
      const urls = [s.urls].flat().filter((u) => !/:5349|:443\?transport=udp/.test(u)).slice(0, 4);
      const fresh = { relay: { urls, username: s.username, credential: s.credential }, until: now + 172800000 };
      await st.put('turn', fresh);
      return fresh;
    } catch (e) { console.log('relais', String(e)); return left; }
  }

  async act(secret, m) {
    const st = this.ctx.storage;
    const a = await st.get('a');
    const h = await sha(secret);
    const list = (await st.get('s')) ?? [];
    if (!a || !list.some((x) => x.h === h && x.until > Date.now())) return { ok: false, e: 'out' };
    if (m.a === 'me') return { ok: true, me: this.me(a), vault: a.vault, alert: a.alert };
    if (m.a === 'logout') { await st.put('s', list.filter((x) => x.h !== h)); return { ok: true }; }
    if (m.a === 'relay') {
      const r = await this.relay();
      return r ? { ok: true, ...r } : { ok: false, e: 'relay' };
    }
    if (m.a === 'vault') {
      if (!isVault(m.vault)) return { ok: false, e: 'form' };
      await st.put('a', { ...a, vault: m.vault });
      return { ok: true };
    }
    if (m.a === 'password' || m.a === 'delete') {
      const r = await this.check(a, m.auth, `t:${h}`, true); // compté pour ce téléphone seulement
      if (r !== 'ok') return { ok: false, e: r };
      if (m.a === 'delete') {
        await this.env.WATCH.get(this.env.WATCH.idFromName(`k:${await sha(a.alert)}`)).disable();
        await st.deleteAll();
        return { ok: true };
      }
      if (!isAuth(m.fresh) || !isVault(m.vault)) return { ok: false, e: 'form' };
      const salt = hex(16);
      await st.put('a', { ...a, salt, hash: await sha(salt + m.fresh), vault: m.vault });
      await st.put('s', list.filter((x) => x.h === h)); // les autres téléphones devront se reconnecter
      return { ok: true };
    }
    return { ok: false, e: 'form' };
  }
}

export class Veille extends DurableObject {
  async enable() { await this.ctx.storage.put('valid', true); }
  async disable() { await this.ctx.storage.deleteAlarm(); await this.ctx.storage.deleteAll(); }

  get dead() { return Number(this.env.DEAD_MS); }
  get again() { return Number(this.env.AGAIN_MS); }

  async beat(s, away, e) {
    const st = this.ctx.storage;
    if (!(await st.get('valid'))) return null;
    if (s === 'sub') {
      const url = endpoint(e);
      if (!url) return { ok: false };
      const subs = (await st.get('subs')) ?? [];
      await st.put('subs', [url, ...subs.filter((x) => x !== url)].slice(0, 4));
      return { ok: true };
    }
    if (s === 'test') { // 10 s, pour avoir le temps de changer d'appli ou de verrouiller
      const n = ((await st.get('subs')) ?? []).length;
      if (n) this.ctx.waitUntil(scheduler.wait(Number(this.env.TEST_MS)).then(() => this.push()));
      return { ok: n > 0, last: await st.get('codes') };
    }
    if (s === 'stop') { await st.deleteAlarm(); await st.delete('w'); return { ok: true }; }
    const now = Date.now();
    if (s === 'hush') { // « Arrêter l'alarme » : silence pour cette panne, 30 min au plus
      await st.deleteAlarm();
      await st.delete('w');
      await st.put('hush', now + 1800000);
      return { ok: true };
    }
    const hush = (await st.get('hush')) ?? 0;
    if (hush && (s === 'ok' || now > hush)) await st.delete('hush');
    else if (hush) return { ok: true };
    const old = await st.get('w');
    const bad = away && s !== 'ok';
    const w = { s, bad, last: now, n: bad && old?.bad ? old.n : 0 };
    await st.put('w', w);
    if (bad && !old?.bad) await st.setAlarm(now); // panne : tout de suite
    else if (!bad && old?.bad) await st.setAlarm(now + this.dead);
    else if ((await st.getAlarm()) === null) await st.setAlarm(now + (bad ? this.again : this.dead));
    return { ok: true };
  }

  async alarm() {
    const st = this.ctx.storage;
    const w = await st.get('w');
    if (!w) return;
    const now = Date.now();
    const silent = now - w.last >= this.dead;
    if (!w.bad && !silent) { await st.setAlarm(w.last + this.dead); return; }
    w.n += 1;
    const max = w.bad && !silent ? 40 : 5; // Safari fermé : 5 rappels, pas plus
    await st.put('w', w);
    await this.push();
    // Pendant l'envoi, l'iPhone a pu redonner des nouvelles : on relit avant de programmer la suite.
    const cur = await st.get('w');
    if (!cur) return;
    if (cur.last !== w.last && !cur.bad) { await st.setAlarm(cur.last + this.dead); return; }
    if (w.n >= max) { await st.delete('w'); return; }
    await st.setAlarm(now + (w.n < 15 ? this.again : this.again * 6));
  }

  async token(aud) {
    const now = Math.floor(Date.now() / 1000);
    this.jwt ??= {};
    if (this.jwt[aud]?.until > now) return this.jwt[aud].t;
    const key = await crypto.subtle.importKey('jwk', JSON.parse(this.env.VAPID), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const body = `${b64('{"typ":"JWT","alg":"ES256"}')}.${b64(JSON.stringify({ aud, exp: now + 43200, sub: this.env.SITE }))}`;
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(body));
    this.jwt[aud] = { t: `${body}.${b64(sig)}`, until: now + 36000 };
    return this.jwt[aud].t;
  }

  async push() {
    const st = this.ctx.storage;
    const codes = [];
    for (const url of (await st.get('subs')) ?? []) {
      let code = 0;
      try {
        const r = await fetch(url, {
          method: 'POST',
          headers: { TTL: '120', Urgency: 'high', Authorization: `vapid t=${await this.token(new URL(url).origin)}, k=${this.env.VAPID_PUB}` },
          signal: AbortSignal.timeout(8000),
        });
        code = r.status;
        if (!r.ok) console.log('push', code, (await r.text()).slice(0, 200));
      } catch (e) { console.log('push', String(e)); }
      if (code === 404 || code === 410) await st.put('subs', ((await st.get('subs')) ?? []).filter((x) => x !== url)); // appli supprimée
      codes.push(code);
    }
    await st.put('codes', codes);
  }
}
