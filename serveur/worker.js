// Baby Phone : surveille l'écoute et prévient par notification directe sur l'iPhone (Web Push).
// L'iPhone donne des nouvelles toutes les 15 s. Panne signalée, ou plus de nouvelles : notification.
// Un seul foyer, une seule clé, gardée en secret (env.TOPIC) : personne d'autre ne peut s'en servir.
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
    if (req.method !== 'POST' || Number(req.headers.get('content-length') ?? 0) > 2000) return reply(400, { ok: false });
    let m;
    try { m = JSON.parse((await req.text()).slice(0, 2000)); } catch { return reply(400, { ok: false }); }
    if (typeof m?.k !== 'string' || m.k.length > 100 || !(await same(m.k, env.TOPIC))) return reply(401, { ok: false });
    if (!STATES.has(m.s)) return reply(400, { ok: false });
    return reply(200, await env.WATCH.get(env.WATCH.idFromName('foyer')).beat(m.s, m.away === true, m.e));
  },
};

export class Watch extends DurableObject {
  get dead() { return Number(this.env.DEAD_MS); }
  get again() { return Number(this.env.AGAIN_MS); }

  async beat(s, away, e) {
    const st = this.ctx.storage;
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
