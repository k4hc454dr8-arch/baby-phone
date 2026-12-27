// Code de liaison et chiffrement des messages de rendez-vous.
const ALPHA = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // sans 0, O, 1, I, L
export const CODE_LEN = 16;                      // environ 79 bits de hasard
const enc = new TextEncoder();
const dec = new TextDecoder();

export function newCode() {
  let s = '';
  while (s.length < CODE_LEN) {
    for (const b of crypto.getRandomValues(new Uint8Array(32))) {
      if (b < 248 && s.length < CODE_LEN) s += ALPHA[b % 31]; // 248 = 8 × 31 : aucun biais
    }
  }
  return s;
}

// Rend le code propre, ou null s'il n'est pas valable.
export function cleanCode(raw) {
  const s = String(raw ?? '').slice(0, 100).toUpperCase().replace(/[\s-]/g, '');
  return s.length === CODE_LEN && [...s].every((c) => ALPHA.includes(c)) ? s : null;
}

export const prettyCode = (c) => c.match(/.{4}/g).join('-');
export const randomId = () =>
  [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function openRoom(code) {
  const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('baby-phone/v1'), iterations: 200000 }, base, 512));
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const name = [...bits.slice(32, 48)].map((b) => b.toString(16).padStart(2, '0')).join('');
  // « mark » : petit repère affiché sur les deux écrans pour comparer les codes sans les montrer.
  return { key, mark: name.slice(0, 4).toUpperCase(), topic: (role) => `bbphone1/${name}/${role}` };
}

// Le sujet (topic) est lié au message : on ne peut pas le renvoyer dans l'autre sens.
export async function seal(room, role, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(room.topic(role)) }, room.key, enc.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}

export async function unseal(room, role, bytes) {
  if (bytes.length < 29 || bytes.length > 32768) return null;
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: enc.encode(room.topic(role)) }, room.key, bytes.slice(12));
    const obj = JSON.parse(dec.decode(pt));
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null; // faux message, ou message d'un inconnu : ignoré
  }
}
