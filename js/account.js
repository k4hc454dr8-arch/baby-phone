// Compte : inscription, connexion, et code de liaison partagé entre les téléphones du même compte.
// Le mot de passe ne quitte jamais le téléphone. On en tire deux clés : l'une prouve qui on est,
// l'autre chiffre le code de liaison, que le serveur garde sans pouvoir le lire.
import { SERVER } from './alert.js';

const enc = new TextEncoder();
const b64 = (d) => btoa(String.fromCharCode(...new Uint8Array(d))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const raw = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const cleanMail = (v) => {
  const s = String(v ?? '').trim().toLowerCase();
  return s.length <= 120 && /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/.test(s) ? s : null;
};

async function derive(email, password) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(`baby-phone/compte/${email}`), iterations: 600000 }, base, 512);
  return { auth: b64(bits.slice(0, 32)), lock: b64(bits.slice(32)) };
}
const aes = (lock) => crypto.subtle.importKey('raw', raw(lock), 'AES-GCM', false, ['encrypt', 'decrypt']);

async function seal(lock, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(lock), enc.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return b64(out);
}
async function unseal(lock, vault) {
  const b = raw(vault);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, await aes(lock), b.slice(12))));
}

const WHY = {
  exists: 'Un compte existe déjà avec cet e-mail. Connecte-toi.',
  bad: "L'e-mail ou le mot de passe n'est pas bon.",
  locked: "Trop d'essais. Attends 15 minutes, ou choisis un nouveau mot de passe par e-mail.",
  slow: "Trop d'essais depuis cette connexion Internet. Réessaie plus tard.",
  full: "Les inscriptions sont fermées pour l'instant.",
  relay: 'Relais indisponible pour le moment.',
  form: 'Vérifie les informations saisies.',
  link: 'Ce lien a expiré ou a déjà servi. Demande-en un nouveau.',
  out: 'Tu as été déconnecté. Reconnecte-toi.',
};

async function call(body) {
  let r;
  try {
    r = await fetch(`${SERVER}compte`, { method: 'POST', body: JSON.stringify(body), credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000) });
  } catch { throw Object.assign(new Error('Pas de connexion Internet, ou serveur injoignable.'), { code: 'net' }); }
  const d = await r.json().catch(() => ({}));
  if (!d.ok) throw Object.assign(new Error(WHY[d.e] ?? 'Le serveur a refusé. Réessaie.'), { code: d.e });
  return d;
}

export class Account {
  constructor(store) { this.store = store; }
  get in() { return Boolean(this.store.get('token')); }
  get me() { try { return JSON.parse(this.store.get('me') || 'null') ?? {}; } catch { return {}; } }

  _keep(d, lock) {
    if (d.t) this.store.set('token', d.t);
    if (lock) this.store.set('lock', lock);
    this.store.set('me', JSON.stringify(d.me));
  }
  _forget() { for (const k of ['token', 'lock', 'me']) this.store.set(k, ''); }

  // content : { c: code de liaison, r: relais, k: clé d'alerte }
  async signup({ first, last, email, password }, content) {
    const { auth, lock } = await derive(email, password);
    const d = await call({ a: 'signup', first, last, email, auth, vault: await seal(lock, content) });
    this._keep(d, lock);
    if (!content.k) { content.k = d.alert; await this.save(content); }
    return content;
  }
  async login(email, password) {
    const { auth, lock } = await derive(email, password);
    const d = await call({ a: 'login', email, auth });
    const content = await unseal(lock, d.vault);
    this._keep(d, lock);
    return { k: d.alert, ...content };
  }
  forgot(email) { return call({ a: 'forgot', email }); }
  async link(l) { return (await call({ a: 'link', l })).me; }
  async reset(l, email, password, content) {
    const { auth, lock } = await derive(email, password);
    const d = await call({ a: 'reset', l, auth, vault: await seal(lock, content) });
    this._keep(d, lock);
    const full = { ...content, k: d.alert };
    await this.save(full);
    return full;
  }
  // Récupère les changements faits sur un autre téléphone.
  async sync() {
    if (!this.in) return null;
    try {
      const d = await call({ a: 'me', t: this.store.get('token') });
      this._keep(d);
      return await unseal(this.store.get('lock'), d.vault);
    } catch (e) {
      if (e.code === 'out') this._forget();
      return null;
    }
  }
  async save(content) {
    if (this.in) await call({ a: 'vault', t: this.store.get('token'), vault: await seal(this.store.get('lock'), content) });
  }
  // Accès au relais, donné par le serveur : { relay, until }.
  relay() { return call({ a: 'relay', t: this.store.get('token') }); }
  async password(old, fresh, content) {
    const { email } = this.me;
    const a = await derive(email, old);
    const b = await derive(email, fresh);
    await call({ a: 'password', t: this.store.get('token'), auth: a.auth, fresh: b.auth, vault: await seal(b.lock, content) });
    this.store.set('lock', b.lock);
  }
  async logout() {
    const t = this.store.get('token');
    this._forget();
    if (t) await call({ a: 'logout', t }).catch(() => {});
  }
  async remove(password) {
    const { auth } = await derive(this.me.email, password);
    await call({ a: 'delete', t: this.store.get('token'), auth });
    this._forget();
  }
}
