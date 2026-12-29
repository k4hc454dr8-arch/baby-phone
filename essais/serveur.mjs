// Essais du serveur sur une imitation de Cloudflare (rien n'est envoyé au vrai, aucun e-mail) :
// npm i miniflare@4, puis node essais/serveur.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const { Miniflare } = createRequire(process.cwd() + '/')('miniflare');
const D = (className) => ({ className, useSQLite: true });
const lance = (vite = {}) => new Miniflare({
  modules: true, script: readFileSync(process.argv[2] ?? new URL('../serveur/worker.js', import.meta.url), 'utf8'), compatibilityDate: '2025-06-01',
  durableObjects: { GATE: D('Gate'), ACCOUNT: D('Account'), WATCH: D('Veille') },
  bindings: { SITE: 'https://k', SALT: 's', MAX_ACCOUNTS: '50', DEAD_MS: '40000', AGAIN_MS: '20000', TEST_MS: '10', APP: 'https://k/', RESEND_KEY: 'x', MAIL_FROM: 'a', MAIL_REPLY: 'a', VAPID: cle, VAPID_PUB: 'x', ...vite },
  outboundService: async (r) => { const u = new URL(r.url); if (u.host === 'rtc.live.cloudflare.com') { tours.push([u.pathname, r.headers.get('authorization')]); return Response.json({ iceServers: [{ urls: ['stun:s'] }, { urls: ['turn:t:3478?transport=udp', 'turns:t:5349?transport=tcp', 'turns:t:443?transport=tcp'], username: 'u', credential: 'c' }] }); } if (u.host === 'api.resend.com') { mails.push(await r.json()); return new Response('{}'); } envois.push(u.host); return new Response('', { status: 201 }); },
});
const mails = [], envois = [], tours = [], R = [];
const cle = JSON.stringify(await crypto.subtle.exportKey('jwk', (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])).privateKey));
const ok = (nom, v, info = '') => { R.push(!!v); console.log(v ? 'OK   ' : 'CASSE', nom, v ? '' : JSON.stringify(info)); };
let mf = lance();
const p = async (b, ip = '1.1.1.1', path = '/compte', origin = 'https://k') => {
  const r = await mf.dispatchFetch('http://x' + path, { method: 'POST', headers: { origin, 'cf-connecting-ip': ip }, body: typeof b === 'string' ? b : JSON.stringify(b) });
  return { s: r.status, ...(await r.json().catch(() => ({}))) };
};
const neuf = async (vite) => { await mf.dispose(); mails.length = envois.length = 0; mf = lance(vite); };
const attends = (ms) => new Promise((f) => setTimeout(f, ms));
const A = 'a'.repeat(43), B = 'b'.repeat(43), C = 'c'.repeat(43), V = 'v'.repeat(40), W = 'w'.repeat(40);
const inscrit = (email, ip, auth = A) => p({ a: 'signup', email, auth, first: 'Zoé', last: 'É', vault: V }, ip);
const entre = (email, auth, ip) => p({ a: 'login', email, auth }, ip);
const M = 'papa@test.fr', MAISON = '9.9.9.9';

// --- Comptes ---
let a = await inscrit(M, MAISON);
ok('inscription', a.s === 200 && a.me.first === 'Zoé' && /^babyphone-/.test(a.alert), a);
ok('même e-mail refusé, même en majuscules', (await inscrit('PAPA@test.fr ', MAISON)).e === 'exists');
let r = await entre(M, A, MAISON);
ok('connexion', r.s === 200 && r.vault === V && r.alert === a.alert, r);
ok('mauvais mot de passe', (await entre(M, B, MAISON)).e === 'bad');
ok('e-mail inconnu : même réponse', (await entre('rien@test.fr', B, MAISON)).e === 'bad');
ok('le jeton marche', (await p({ a: 'me', t: a.t })).me?.email === M);
ok('jeton faux refusé', (await p({ a: 'me', t: a.t.slice(0, -1) + (a.t.endsWith('0') ? '1' : '0') })).e === 'out');
ok('le code de liaison se met à jour', (await p({ a: 'vault', t: a.t, vault: W })).ok && (await p({ a: 'me', t: r.t })).vault === W);
ok('déconnexion', (await p({ a: 'logout', t: r.t })).ok && (await p({ a: 'me', t: r.t })).e === 'out' && (await p({ a: 'me', t: a.t })).ok);
ok('autre site refusé', (await p({ a: 'me', t: a.t }, MAISON, '/compte', 'https://mechant')).s === 403);

// --- Blocage de la connexion ---
let l = [];
for (let i = 0; i < 12; i++) l.push((await entre(M, B, '6.6.6.6')).e);
ok('8 faux mots de passe : cet endroit attend', l.slice(0, 8).every((x) => x === 'bad') && l.slice(8).every((x) => x === 'locked'), l);
ok('  même avec le bon mot de passe', (await entre(M, A, '6.6.6.6')).e === 'locked');
ok('  le vrai parent se connecte chez lui', (await entre(M, A, MAISON)).s === 200);
ok('  et aussi depuis un nouvel endroit', (await entre(M, A, '8.8.4.4')).s === 200);
ok('  sa connexion ne débloque pas l\'attaquant', (await entre(M, A, '6.6.6.6')).e === 'locked');
l = [];
for (let i = 0; i < 12; i++) l.push((await entre(M, B, `2a01:cb00:1:${i.toString(16)}::${i}`)).e);
ok('IPv6 : changer d\'adresse ne donne pas plus d\'essais', l.filter((x) => x === 'bad').length === 8, l);
await neuf(); await inscrit(M, MAISON);
l = await Promise.all(Array.from({ length: 30 }, () => entre(M, B, '6.6.6.6')));
ok('30 essais au même instant : 8 au plus', l.filter((x) => x.e === 'bad').length === 8, l.filter((x) => x.e === 'bad').length);
l = [];
for (let i = 0; i < 12; i++) for (let j = 0; j < 7; j++) l.push((await entre(M, B, `7.7.${i}.1`)).e);
ok('attaque depuis beaucoup d\'endroits : 50 essais par heure au plus', l.filter((x) => x === 'bad').length <= 50 && l.at(-1) === 'locked', l.filter((x) => x === 'bad').length);
ok('  le vrai parent se connecte chez lui pendant l\'attaque', (await entre(M, A, MAISON)).s === 200);
r = await entre(M, A, '8.8.8.8');
ok('  depuis un endroit inconnu : il doit passer par l\'e-mail', r.e === 'locked', r);
await p({ a: 'forgot', email: M }, '8.8.8.8'); await new Promise((f) => setTimeout(f, 300));
const lien = /#r=([0-9a-f.]+)/.exec(mails[0]?.text ?? '')?.[1];
ok('  « Mot de passe oublié » marche quand même', lien && (await p({ a: 'link', l: lien }, '8.8.8.8')).me?.email === M, mails);
r = await p({ a: 'reset', l: lien, auth: C, vault: W }, '8.8.8.8');
ok('  nouveau mot de passe : connecté', r.s === 200 && (await entre(M, C, '8.8.8.8')).s === 200, r);
ok('  l\'ancien ne marche plus, le lien non plus', (await entre(M, A, '8.8.8.8')).e === 'bad' && (await p({ a: 'reset', l: lien, auth: A, vault: V }, '8.8.8.8')).e === 'link');

// --- Changer le mot de passe, supprimer ---
await neuf(); a = await inscrit(M, MAISON); r = await entre(M, A, MAISON);
l = []; for (let i = 0; i < 9; i++) l.push((await p({ a: 'delete', t: r.t, auth: B })).e);
ok('supprimer : 8 essais au plus', l[8] === 'locked', l);
ok('  un autre téléphone du compte n\'est pas bloqué', (await p({ a: 'password', t: a.t, auth: A, fresh: C, vault: W })).ok);
ok('  les autres téléphones sont déconnectés du compte', (await p({ a: 'me', t: r.t })).e === 'out' && (await p({ a: 'me', t: a.t })).vault === W);
ok('suppression du compte', (await p({ a: 'delete', t: a.t, auth: C })).ok && (await entre(M, C, MAISON)).e === 'bad' && (await p({ k: a.alert, s: 'ok' }, MAISON, '/')).s === 401);
ok('  l\'e-mail peut resservir', (await inscrit(M, MAISON)).s === 200);

// --- Inscriptions ---
await neuf();
l = await Promise.all(Array.from({ length: 80 }, (_, i) => inscrit(`r${i}@test.fr`, `2a01:1:1:2::${i.toString(16)}`)));
ok('80 inscriptions depuis une box IPv6 : 5 au plus', l.filter((x) => x.s === 200).length === 5, l.filter((x) => x.s === 200).length);
l = await Promise.all(Array.from({ length: 80 }, (_, i) => inscrit(`q${i}@test.fr`, `2a01:1:2:${i.toString(16)}::1`)));
ok('80 depuis le même quartier IPv6 : 15 au plus', l.filter((x) => x.s === 200).length === 15, l.filter((x) => x.s === 200).length);
l = await Promise.all(Array.from({ length: 30 }, (_, i) => inscrit(`z${i}@test.fr`, i % 2 ? '7.7.7.7' : '::ffff:7.7.7.7')));
ok('30 depuis une box IPv4 : 5 au plus', l.filter((x) => x.s === 200).length === 5, l.filter((x) => x.s === 200).length);
ok('les autres familles s\'inscrivent toujours', (await inscrit('maman@test.fr', '3.3.3.3')).s === 200);
l = await Promise.all(Array.from({ length: 60 }, (_, i) => inscrit(`y${i}@test.fr`, `4.4.4.${i}`)));
ok('50 comptes au total, jamais plus', l.filter((x) => x.s === 200).length === 50 - 26 && l.some((x) => x.e === 'full'), l.filter((x) => x.s === 200).length);
r = []; for (let i = 0; i < 5; i++) { r.push((await p({ a: 'forgot', email: 'maman@test.fr' }, `5.5.5.${i}`)).s); } await new Promise((f) => setTimeout(f, 300));
ok('3 e-mails par heure au plus, réponse toujours pareille', mails.length === 3 && r.every((x) => x === 200) && (await p({ a: 'forgot', email: 'inconnu@test.fr' }, '5.5.6.1')).s === 200, mails.length);

// --- Demandes abîmées ---
for (const b of ['null', '[]', '{', '5', '"x"', '', '{"a":"login"}', '{"a":"signup","email":5}', '{"a":"reset","l":{}}', 'x'.repeat(9000)]) {
  const [x, y] = [await p(b, '2.2.2.2'), await p(b, '2.2.2.2', '/')];
  ok(`demande abîmée ${b.slice(0, 24)}`, [x.s, y.s].every((s) => s >= 400 && s < 500), [x, y]);
}

// --- Relais ---
await neuf(); a = await inscrit(M, MAISON); ok('relais sans clé : refus propre', (await p({ a: 'relay', t: a.t }, MAISON)).e === 'relay');
await neuf({ TURN_ID: 'id', TURN_KEY: 'secret' }); a = await inscrit(M, MAISON); r = await p({ a: 'relay', t: a.t }, MAISON);
ok('relais donné au compte connecté', r.ok && r.relay.username === 'u' && r.relay.urls.length === 2 && r.until > Date.now() + 47 * 36e5, r);
ok('  la clé ne sort jamais', !JSON.stringify(r).includes('secret') && tours[0][1] === 'Bearer secret'); await p({ a: 'relay', t: a.t }, MAISON); ok('  gardé, pas redemandé à chaque fois', tours.length === 1, tours.length);
ok('  refusé sans compte', (await p({ a: 'relay', t: a.t.replace(/.$/, (c) => (c === '0' ? '1' : '0')) }, MAISON)).e === 'out' && (await p({ a: 'relay' }, MAISON)).e === 'out');

// --- Alarme ---
await neuf(); a = await inscrit(M, MAISON); const K = a.alert, dire = (s, x = {}) => p({ k: K, s, ...x }, MAISON, '/');
ok('clé inventée refusée', (await p({ k: 'babyphone-' + '0'.repeat(18), s: 'ok' }, MAISON, '/')).s === 401);
ok('adresse d\'alerte inconnue refusée', (await dire('sub', { e: 'https://mechant.fr/x' })).ok === false);
ok('téléphone inscrit aux alertes', (await dire('sub', { e: 'https://web.push.apple.com/x' })).ok === true);
ok('nouvelles reçues', (await dire('ok', { away: false })).ok === true);
ok('fin d\'écoute', (await dire('stop')).ok === true);
// DEAD_MS assez large : la machine de GitHub met parfois 0,3 s à répondre.
await neuf({ DEAD_MS: '1800', AGAIN_MS: '300' }); { const { alert } = await inscrit(M, MAISON), dit = (s, x = {}) => p({ k: alert, s, ...x }, MAISON, '/');
  await dit('sub', { e: 'https://web.push.apple.com/x' }); for (let i = 0; i < 5; i++) { await dit('ok', { away: true }); await attends(200); }
  ok('tout va bien : aucune notification', envois.length === 0, envois.length);
  await dit('lost', { away: true }); await attends(250); ok('panne, appli en arrière-plan : notification tout de suite', envois.length === 1, envois.length);
  await attends(500); ok('  puis elle insiste', envois.length >= 2, envois.length); await dit('hush'); await attends(100); let n = envois.length; await attends(900); ok('  « Arrêter l\'alarme » : silence', envois.length === n, [n, envois.length]);
  await dit('ok', { away: false }); n = envois.length; await attends(450); ok('téléphone à l\'heure : rien', envois.length === n); await attends(1700); ok('téléphone du parent éteint : notification', envois.length > n, envois.length);
  await attends(3000); ok('  5 rappels, pas plus', envois.length - n === 5, envois.length - n); }

await mf.dispose();
console.log(`\n${R.filter(Boolean).length} OK sur ${R.length}`);
process.exit(R.every(Boolean) ? 0 : 1);
