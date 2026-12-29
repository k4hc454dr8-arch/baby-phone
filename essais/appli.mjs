// Essais de l'appli : deux vrais navigateurs, un micro qui joue un son fort, un serveur et des points de rendez-vous imités.
// Rien n'est envoyé dehors. npm i miniflare@4 playwright, puis node essais/appli.mjs [dossier]
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
const need = createRequire(process.cwd() + '/');
const { Miniflare } = need('miniflare');
const { chromium } = need(process.env.PLAYWRIGHT ?? 'playwright');
const ici = new URL('..', import.meta.url).pathname;
const RACINE = resolve(process.argv[2] ?? ici);
const R = [];
const ok = (nom, v, info = '') => { R.push(!!v); console.log(v ? 'OK   ' : 'CASSE', nom, v ? '' : JSON.stringify(info)); };
const wait = (ms) => new Promise((f) => setTimeout(f, ms));

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const site = createServer((q, r) => {
  const f = join(RACINE, decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!f.startsWith(RACINE) || !existsSync(f)) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'text/plain', 'cache-control': 'no-store' }); r.end(readFileSync(f));
}).listen(0);
const BASE = `http://localhost:${site.address().port}`;

// Un son continu et fort pour le micro : 440 Hz, 5 secondes en boucle
const SON = join(tmpdir(), 'bebe.wav');
{ const n = 48000 * 5, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(48000, 24); b.writeUInt32LE(96000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 440 / 48000) * 16000), 44 + i * 2); writeFileSync(SON, b); }

const D = (className) => ({ className, useSQLite: true });
const mails = [];
const mf = new Miniflare({
  modules: true, script: readFileSync(join(ici, 'serveur/worker.js'), 'utf8'), compatibilityDate: '2025-06-01',
  durableObjects: { GATE: D('Gate'), ACCOUNT: D('Account'), WATCH: D('Veille') },
  bindings: { SITE: BASE, SALT: 's', MAX_ACCOUNTS: '50', DEAD_MS: '40000', AGAIN_MS: '20000', TEST_MS: '10', APP: BASE + '/', RESEND_KEY: 'x', MAIL_FROM: 'a', MAIL_REPLY: 'a', TURN_ID: 'id', TURN_KEY: 'x' },
  outboundService: async (r) => { if (r.url.includes('rtc.live')) return Response.json({ iceServers: [{ urls: ['turn:127.0.0.1:9'], username: 'u', credential: 'c' }] }); if (r.url.includes('resend')) mails.push(await r.json()); return new Response('{}'); },
});
const B = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${SON}`, '--disable-features=WebRtcHideLocalIpsWithMdns', '--autoplay-policy=no-user-gesture-required'] });

// Point de rendez-vous imité (le peu de MQTT dont l'appli a besoin) : il répète chaque message à ceux qui écoutent ce sujet
let coupe = false; const abonnes = new Set();
function rendezvous(ws) {
  const moi = { ws, sujet: null }; abonnes.add(moi); ws.onClose(() => abonnes.delete(moi));
  ws.onMessage((d) => {
    const b = Buffer.from(d); let len = 0, mul = 1, i = 1; for (;;) { const x = b[i++]; len += (x & 127) * mul; mul *= 128; if (!(x & 128)) break; }
    const t = b[0] >> 4, c = b.subarray(i, i + len);
    if (t === 1) ws.send(Buffer.from([0x20, 2, 0, 0])); else if (t === 12) ws.send(Buffer.from([0xd0, 0]));
    else if (t === 8) { moi.sujet = c.subarray(4, 4 + c.readUInt16BE(2)).toString(); ws.send(Buffer.from([0x90, 3, 0, 1, 0])); }
    else if (t === 3 && !coupe) { const s = c.subarray(2, 2 + c.readUInt16BE(0)).toString(); for (const a of abonnes) if (a.sujet === s) a.ws.send(b); }
  });
}
const dehors = new Set(), erreurs = [];
async function tel({ ip = '9.9.9.9', vp = { width: 390, height: 844 }, sw = 'block', hash = '' } = {}) {
  const c = await B.newContext({ viewport: vp, hasTouch: true, serviceWorkers: sw, locale: 'fr-FR', permissions: ['microphone', 'camera'] });
  await c.routeWebSocket(/.*/, rendezvous);
  await c.route('**/*', async (route) => {
    const q = route.request(), u = new URL(q.url());
    if (u.origin === BASE) return route.fallback();
    if (u.host === 'baby-phone-alerte.imagine-521945ed.workers.dev') { const r = await mf.dispatchFetch('http://x' + u.pathname, { method: q.method(), headers: { origin: BASE, 'cf-connecting-ip': ip }, body: q.postData() ?? undefined }); return route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body: await r.text() }).catch(() => {}); }
    dehors.add(u.host); return route.abort();
  });
  const g = await c.newPage(); g.on('pageerror', (e) => erreurs.push(String(e))); g.on('dialog', (d) => d.accept().catch(() => {}));
  await g.goto(BASE + '/' + hash); await g.click('#splash').catch(() => {}); await wait(500);
  g.fin = () => c.close(); return g;
}
const ecran = (g) => g.evaluate(() => [...document.querySelectorAll('section')].find((s) => !s.hidden)?.id);
const vers = (g, id, ms = 15000) => g.waitForSelector('#' + id + ':not([hidden])', { timeout: ms }).then(() => true, () => false);
const dit = (g, id, t, ms = 20000) => g.waitForFunction(([i, x]) => document.getElementById(i).textContent.includes(x), [id, t], { timeout: ms }).then(() => true, () => false);
const long = async (g, id, ms) => { await g.locator('#' + id).evaluate((e) => e.scrollIntoView({ block: 'center' })); const b = await g.locator('#' + id).boundingBox(); await g.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await g.mouse.down(); await wait(ms); return () => g.mouse.up(); };

async function essai(nom, f) { try { await f(); } catch (e) { ok(nom, false, String(e).slice(0, 300)); } }
const MDP = 'motdepasse123', M = 'papa@test.fr';
let papa, bebe, code;

await essai('compte', async () => {
  papa = await tel(); ok('premier lancement : accueil', await ecran(papa) === 's-welcome');
  await papa.click('#w-signup'); await papa.fill('#u-first', 'Zoé'); await papa.fill('#u-last', 'Martin'); await papa.fill('#u-mail', M); await papa.fill('#u-pass', 'court'); await papa.click('#u-go');
  ok('mot de passe trop court : expliqué', (await papa.innerText('#u-error')).includes('10 caractères'));
  await papa.fill('#u-pass', MDP); await papa.click('#u-go'); ok('compte créé : choix de la place', await vers(papa, 's-role'));
  await papa.click('#go-parent'); ok('téléphone du parent prêt', await vers(papa, 's-ready') && (await papa.innerText('#ready-title')).includes('Zoé'));
  await papa.click('#ready-add'); code = await papa.innerText('#code'); ok('QR code et code affichés', /^(\w{4}-){3}\w{4}$/.test(code), code);
  ok('le QR code se lit', await papa.evaluate(async () => { const { default: q } = await import('./vendor/jsqr.mjs').then((m) => ({ default: m.default ?? m.jsQR })); const c = document.getElementById('qr'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height); return q(d.data, d.width, d.height)?.data; }).then((t) => t === `${BASE}/#c=${code.replace(/-/g, '')}` || t?.includes('#c='), (e) => String(e)) === true);
  await papa.click('#pair-done');
});

await essai('chambre', async () => {
  bebe = await tel(); await bebe.click('#w-login'); await bebe.click('#code-go'); await bebe.fill('#code-in', 'AAAA'); await bebe.click('#enter-ok'); ok('code faux : expliqué', (await bebe.innerText('#enter-error')).length > 10);
  await bebe.fill('#code-in', code.toLowerCase()); await bebe.click('#enter-ok'); ok('même appli, deuxième téléphone : code accepté', await vers(bebe, 's-role'));
  await bebe.click('#go-baby'); await vers(bebe, 's-ready'); await bebe.click('#ready-go'); ok('la chambre écoute', await vers(bebe, 's-baby') && await dit(bebe, 'b-state', 'En attente'));
  await papa.click('#ready-go'); ok('liaison entre les deux téléphones', await dit(papa, 'p-state', "J'écoute", 40000), await papa.textContent('#p-diag')); ok('  la chambre le sait', await dit(bebe, 'b-state', 'Le parent écoute'));
  await wait(2500); const n = Number(/son reçu (-?\d+)/.exec(await papa.textContent('#p-diag'))?.[1]); ok('  le son arrive vraiment', n > -60, await papa.textContent('#p-diag'));
  const lache = await long(papa, 'p-talk', 1500); ok('bouton Parler : la chambre l\'entend', await dit(bebe, 'b-state', 'Le parent parle', 8000), await papa.innerText('#p-talk-s')); await lache(); ok('  puis l\'écoute reprend', await dit(bebe, 'b-state', 'Le parent écoute', 8000));
  ok('bruit fort : alerte', await dit(papa, 'p-state', 'Bruit dans la chambre', 30000), await papa.innerText('#p-state')); ok('  bouton pour arrêter visible', await papa.isVisible('#p-ack')); await papa.click('#p-ack'); ok('  arrêtée', await dit(papa, 'p-state', "J'écoute", 5000));
});

await essai('panne', async () => {
  await bebe.fin(); ok('chambre éteinte : liaison coupée', await dit(papa, 'p-state', 'Liaison coupée', 15000)); ok('  l\'alarme part en moins de 10 s', await papa.waitForSelector('#p-ack:not([hidden])', { timeout: 10000 }).then(() => true, () => false));
  ok('  elle sonne vraiment', await papa.evaluate(() => { const a = document.getElementById('p-siren'); return !a.paused; }));
  bebe = await tel({ hash: '#c=' + code.replace(/-/g, '') }); ok('lien reçu : choix de la place', await ecran(bebe) === 's-role' && !bebe.url().includes('#c')); await bebe.click('#go-baby'); await vers(bebe, 's-ready'); await bebe.click('#ready-go');
  ok('chambre rallumée : liaison rétablie toute seule', await dit(papa, 'p-state', "J'écoute", 60000), await papa.textContent('#p-diag')); ok('  l\'alarme s\'arrête', await papa.isHidden('#p-ack') || (await papa.innerText('#p-state')).includes('Bruit'));
  await papa.goBack().catch(() => {}); ok('bouton retour : ne coupe pas l\'écoute', await ecran(papa) === 's-parent');
  await (await long(papa, 'p-stop', 400))(); ok('arrêt : un appui court ne suffit pas', await ecran(papa) === 's-parent'); await (await long(papa, 'p-stop', 1900))(); ok('  un appui long arrête', await vers(papa, 's-ready'));
  await papa.click('#tab-log'); ok('activité : coupure et bruit notés', Number(await papa.innerText('#last-cuts')) >= 1 && Number(await papa.innerText('#last-cries')) >= 1);
  await bebe.fin();
});

await essai('connexion', async () => {
  const mechant = await tel({ ip: '6.6.6.6' }); await mechant.click('#w-login'); await mechant.click('#t-mail'); await mechant.fill('#l-mail', M); await mechant.fill('#l-pass', 'mauvais-mot'); let t = '';
  for (let i = 0; i < 9; i++) { await mechant.click('#l-go'); await mechant.waitForFunction(() => !document.getElementById('l-go').disabled, null, { timeout: 20000 }); t = await mechant.innerText('#l-error'); if (!i) ok('mauvais mot de passe : expliqué', t.includes("n'est pas bon"), t); }
  ok('trop d\'essais : attente et solution par e-mail', t.includes('15 minutes') && t.includes('e-mail'), t);
  const maman = await tel(); await maman.click('#w-login'); await maman.click('#t-mail'); await maman.fill('#l-mail', ' PAPA@test.fr '); await maman.fill('#l-pass', MDP); await maman.click('#l-go'); ok('  l\'autre parent se connecte quand même', await vers(maman, 's-role'), await maman.innerText('#l-error'));
  await maman.click('#go-parent'); await maman.click('#ready-add'); ok('  il retrouve le même code de liaison', await maman.innerText('#code') === code); await maman.fin();
  await mechant.click('#l-lost'); await mechant.fill('#f-mail', M); await mechant.click('#f-go'); ok('mot de passe oublié : même message pour tous', await dit(mechant, 'f-state', 'Si un compte existe')); await wait(300); await mechant.fin();
  const h = /(#r=[0-9a-f.]+)/.exec(mails[0].text)[1], neuf = await tel({ hash: h }); ok('lien reçu par e-mail', await vers(neuf, 's-reset') && await dit(neuf, 'r-mail', M)); await neuf.fill('#r-pass', 'nouveaumotdepasse'); await neuf.click('#r-go'); ok('  nouveau mot de passe enregistré', await vers(neuf, 's-role')); await neuf.fin();
});

await essai('réglages', async () => {
  const g = await tel({ ip: '4.4.4.4' }); await g.click('#w-login'); await g.click('#t-mail'); await g.fill('#l-mail', M); await g.fill('#l-pass', 'nouveaumotdepasse'); await g.click('#l-go'); await vers(g, 's-role'); await g.click('#go-parent'); await g.reload(); await g.click('#splash').catch(() => {}); ok('rouvrir l\'appli : toujours connecté', await vers(g, 's-ready'));
  await g.click('#tab-set'); await g.click('#set-account'); await g.click('#acc-del'); await g.fill('#del-pass', 'faux-mot-de-passe'); await g.click('#del-go'); ok('supprimer le compte : mauvais mot de passe refusé', await dit(g, 'del-error', "n'est pas bon")); await g.fill('#del-pass', 'nouveaumotdepasse'); await g.click('#del-go'); ok('  compte supprimé, téléphone remis à zéro', await vers(g, 's-welcome') && await g.evaluate(() => !localStorage.getItem('bb.token') && !localStorage.getItem('bb.code'))); await g.fin();
});

await essai('abîmé', async () => {
  for (const v of ['{', '[]', '"x"', '{"a":1}', 'null']) { const n = erreurs.length, g = await tel(); await g.evaluate((x) => { for (const k of ['me', 'relay', 'log', 'nights', 'sens', 'lock', 'token', 'alert']) localStorage.setItem('bb.' + k, x); localStorage.setItem('bb.role', 'p'); }, v); await g.evaluate((c) => localStorage.setItem('bb.code', c), code.replace(/-/g, '')); await g.reload(); await g.click('#splash').catch(() => {}); const a = await vers(g, 's-ready', 4000); await g.click('#tab-log').catch(() => {}); await g.click('#tab-set').catch(() => {}); ok(`mémoire du téléphone abîmée (${v}) : l'appli s'ouvre`, a && await ecran(g) === 's-settings' && erreurs.length === n, erreurs.slice(n)); await g.fin(); }
});

await essai('écrans', async () => {
  for (const vp of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const g = await tel({ vp }); const L = await g.evaluate(() => { const bad = []; for (const s of document.querySelectorAll('section')) { for (const x of document.querySelectorAll('section')) x.hidden = x !== s; scrollTo(200, 0); if (scrollX > 0) bad.push([s.id, ...[...s.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.id || e.className || e.tagName).slice(0, 6)]); } return bad; }); ok(`écran ${vp.width}x${vp.height} : rien ne dépasse`, !L.length, L); await g.fin();
  }
  const g = await tel({ sw: 'allow' }); const t = await g.evaluate(() => document.body.textContent + document.title); ok('plus aucune mention « test » dans l\'appli', process.argv[2] || !/copie de test|Baby TEST|\(test\)/i.test(t));
  await g.evaluate(() => navigator.serviceWorker.ready); await wait(1500); await g.context().setOffline(true); const v = await g.reload().then(() => g.click('#splash')).then(() => ecran(g), (e) => String(e)); ok('l\'appli s\'ouvre sans internet', v === 's-welcome', v); await g.fin();
});

ok('aucune erreur dans l\'appli', !erreurs.length, erreurs); ok('rien n\'est demandé à un autre site', !dehors.size, [...dehors]);
await B.close(); await mf.dispose(); site.close();
console.log(`\n${R.filter(Boolean).length} OK sur ${R.length}`); process.exit(R.every(Boolean) ? 0 : 1);
