import { Account, cleanMail } from './account.js';
import { cleanCode, newCode, prettyCode } from './crypto.js';
import { SENS } from './config.js';
import { Baby } from './baby.js';
import { cleanKey, tell } from './alert.js';
import { Parent } from './parent.js';
import { cleanRelay, parseRelay } from './signal.js';
import { Scanner } from './scan.js';
import { Wake } from './wake.js';
import qrcode from '../vendor/qrcode.mjs';

const $ = (id) => document.getElementById(id);
const text = (id, s) => { const e = $(id); if (e.textContent !== s) e.textContent = s; };
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

const memory = {};
const store = {
  get(k) { try { return localStorage.getItem('bb.' + k); } catch { return memory[k] ?? null; } },
  set(k, v) { memory[k] = v; try { localStorage.setItem('bb.' + k, v); } catch { /* navigation privée */ } },
};

// Nouveau départ (27 déc. 2026) : les liaisons d'avant les comptes sont effacées une fois.
// Le relais et les réglages du son restent, ils ne relient aucun téléphone.
if (store.get('gen') !== '2') {
  for (const k of ['role', 'code', 'alert', 'log', 'linked', 'topic', 'token', 'lock', 'me']) store.set(k, '');
  store.set('gen', '2');
}

let role = store.get('role') === 'b' ? 'b' : store.get('role') === 'p' ? 'p' : null;
let code = cleanCode(store.get('code'));
let run = null;      // Baby ou Parent en marche
let wake = null;
let wakeOk = true;
let darkTimer;

const account = new Account(store);
let scanner = null;
const setCode = (c) => { code = c; store.set('code', c ?? ''); };
const setRole = (r) => { role = r; store.set('role', r ?? ''); };
const esc = (id, ok) => { $(id).disabled = !ok; };

// Ce que partagent les téléphones d'un même compte.
const shared = () => ({ c: code, r: readRelay(), k: cleanKey(store.get('alert')) });
function adopt(x) {
  const c = cleanCode(x?.c);
  if (c) setCode(c);
  if (cleanRelay(x?.r)) store.set('relay', JSON.stringify(cleanRelay(x.r)));
  if (cleanKey(x?.k)) store.set('alert', cleanKey(x.k));
}
const saveShared = () => account.save(shared()).catch((e) => run?.note?.(`Compte non mis à jour (${e.message})`));

// --- Navigation : barre du haut et bouton « retour » du téléphone ---
const TITLES = { 's-settings': 'Paramètres' };
const ROOTS = ['s-welcome', 's-ready', 's-role', 's-reset'];
let here = null;
function show(id) {
  if (here === 's-scan' && id !== 's-scan') { scanner?.stop(); scanner = null; }
  here = id;
  for (const s of document.querySelectorAll('section')) s.hidden = s.id !== id;
  const live = id === 's-parent' || id === 's-baby';
  $('bar').hidden = live || id === 's-welcome';
  $('bar-back').style.visibility = ROOTS.includes(id) ? 'hidden' : 'visible';
  $('bar-gear').style.visibility = id === 's-ready' ? 'visible' : 'hidden';
  text('bar-title', TITLES[id] ?? (id === 's-ready' ? 'Baby Phone' : ''));
  scrollTo(0, 0);
}
// Ouvre une page par-dessus ; « retour » revient à la précédente.
function open(id) { history.pushState({ id }, ''); show(id); }
function root(id) { history.replaceState({ id }, ''); show(id); }
addEventListener('popstate', (e) => {
  if (run) { history.pushState({ id: here }, ''); return; }
  const id = e.state?.id;
  if (id === 's-settings') settings(false); else if (id && !ROOTS.includes(id) && id !== 's-scan') show(id); else home();
});
$('bar-back').onclick = () => history.back();
$('bar-gear').onclick = () => settings(true);

// L'écran qui convient selon ce que ce téléphone sait déjà.
function home() {
  if (!code) root('s-welcome'); else if (!role) askRole(); else ready();
}

// --- Connexion et inscription ---
$('w-login').onclick = $('to-login').onclick = () => { tab('qr'); open('s-login'); };
$('w-signup').onclick = $('to-signup').onclick = () => { text('u-error', ''); open('s-signup'); };
function tab(t) {
  for (const x of ['qr', 'mail']) {
    $(`t-${x}`).setAttribute('aria-selected', x === t);
    $(`login-${x}`).hidden = x !== t;
  }
  text('l-error', '');
}
$('t-qr').onclick = () => tab('qr');
$('t-mail').onclick = () => tab('mail');
for (const b of document.querySelectorAll('.eye')) {
  b.onclick = () => {
    const i = $(b.dataset.for);
    i.type = i.type === 'password' ? 'text' : 'password';
    b.textContent = i.type === 'password' ? 'Voir' : 'Cacher';
  };
}
async function working(button, error, label, fn) {
  const before = $(button).textContent;
  esc(button, false);
  text(button, label);
  text(error, '');
  try { await fn(); } catch (e) { text(error, e?.message || 'Ça n\'a pas marché. Réessaie.'); } finally { esc(button, true); text(button, before); }
}
$('login-mail').onsubmit = (e) => {
  e.preventDefault();
  const email = cleanMail($('l-mail').value);
  const pass = $('l-pass').value;
  if (!email || !pass) { text('l-error', 'Remplis ton e-mail et ton mot de passe.'); return; }
  working('l-go', 'l-error', 'Connexion…', async () => {
    const x = await account.login(email, pass);
    adopt(x);
    if (!cleanRelay(x?.r) && readRelay()) saveShared(); // ce téléphone a le relais, pas le compte : on l'ajoute
    $('l-pass').value = '';
    if (role) home(); else askRole();
  });
};
$('l-lost').onclick = () => { $('f-mail').value = $('l-mail').value; text('f-state', ''); open('s-forgot'); };
$('forgot').onsubmit = (e) => {
  e.preventDefault();
  const email = cleanMail($('f-mail').value);
  if (!email) { text('f-state', "Cet e-mail n'est pas valable."); return; }
  working('f-go', 'f-state', 'Envoi…', async () => {
    await account.forgot(email);
    text('f-state', "Si un compte existe avec cet e-mail, le lien arrive dans quelques minutes. Regarde aussi dans les spams.");
  });
};
let link = null; // lien reçu par e-mail
async function openReset(l) {
  link = { l };
  text('r-mail', '');
  text('r-error', 'Vérification du lien…');
  esc('r-go', false);
  root('s-reset');
  try {
    link.email = (await account.link(l)).email;
    $('r-user').value = link.email;
    text('r-mail', link.email);
    text('r-error', '');
    esc('r-go', true);
  } catch (e) { text('r-error', e.message); }
}
$('reset').onsubmit = (e) => {
  e.preventDefault();
  const pass = $('r-pass').value;
  if (pass.length < 10) { text('r-error', 'Le mot de passe doit avoir 10 caractères au moins.'); return; }
  working('r-go', 'r-error', 'Enregistrement…', async () => {
    // Le code de liaison est gardé si ce téléphone le connaît déjà. Sinon, il en faut un neuf.
    const mine = code && (!account.in || account.me.email === link.email);
    if (!mine) { setCode(newCode()); store.set('linked', ''); }
    adopt(await account.reset(link.l, link.email, pass, shared()));
    $('r-pass').value = '';
    link = null;
    if (role) home(); else askRole();
  });
};
$('signup').onsubmit = (e) => {
  e.preventDefault();
  const p = { first: $('u-first').value.trim(), last: $('u-last').value.trim(), email: cleanMail($('u-mail').value), password: $('u-pass').value };
  if (!p.first || !p.last) { text('u-error', 'Remplis ton prénom et ton nom.'); return; }
  if (!p.email) { text('u-error', "Cet e-mail n'est pas valable."); return; }
  if (p.password.length < 10) { text('u-error', 'Le mot de passe doit avoir 10 caractères au moins.'); return; }
  working('u-go', 'u-error', 'Création…', async () => {
    if (!code) setCode(newCode());
    adopt(await account.signup(p, shared()));
    $('u-pass').value = '';
    if (role) home(); else askRole();
  });
};

// --- QR code et code tapé ---
$('scan-go').onclick = async () => {
  open('s-scan');
  text('scan-state', "Vise le QR code de l'autre téléphone.");
  const mine = new Scanner($('cam'), (t) => {
    const c = cleanCode(/#c=([^&]+)$/.exec(t)?.[1] ?? t);
    if (!c) { text('scan-state', "Ce n'est pas un QR code Baby Phone."); return; }
    navigator.vibrate?.(60);
    arrive(c);
  });
  scanner = mine;
  try { await mine.start(); } catch (e) {
    text('scan-state', e?.name === 'NotAllowedError' ? "L'appareil photo est refusé. Autorise-le pour ce site, ou tape le code." : "Impossible d'ouvrir l'appareil photo. Tape le code à la place.");
  }
};
$('code-go').onclick = $('scan-code').onclick = () => { $('code-in').value = ''; text('enter-error', ''); if (here === 's-scan') root('s-enter'); else open('s-enter'); };
$('enter').onsubmit = (e) => {
  e.preventDefault();
  const c = cleanCode($('code-in').value);
  if (!c) { text('enter-error', "Ce code n'est pas bon : il faut 16 lettres et chiffres, comme sur l'autre téléphone."); return; }
  arrive(c);
};

// --- Place du téléphone ---
let arriving = null;
function arrive(c) {
  if (c === code && role) { home(); return; }
  arriving = c;
  askRole(code && c !== code ? 'Ce téléphone est déjà relié avec un autre code. Ce nouveau code va le remplacer.'
    : "Dans la chambre, il permettra d'écouter la pièce. Continue seulement si ce QR code ou ce lien vient de toi ou de l'autre parent.");
}
function askRole(warn = '') {
  text('role-warn', warn);
  $('role-no').hidden = !arriving && !role;
  root('s-role');
}
function place(r) {
  if (arriving) {
    if (account.in && arriving !== code) account.logout(); // ce code vient d'un autre foyer
    setCode(arriving);
    arriving = null;
  }
  setRole(r);
  ready();
}
$('go-parent').onclick = () => place('p');
$('go-baby').onclick = () => place('b');
$('role-no').onclick = () => { arriving = null; home(); };

function pairLink() { return `${location.origin}${location.pathname}#c=${code}`; }

function pair() {
  text('code', prettyCode(code));
  const qr = qrcode(0, 'M');
  qr.addData(pairLink());
  qr.make();
  const n = qr.getModuleCount();
  const px = 8;
  const cv = $('qr');
  cv.width = cv.height = (n + 8) * px;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, cv.width, cv.height);
  g.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect((c + 4) * px, (r + 4) * px, px, px);
  text('share', 'Envoyer le lien');
  if (here !== 's-pair') open('s-pair');
}

function ready() {
  const baby = role === 'b';
  const { first } = account.me;
  text('ready-title', baby ? 'Prêt à écouter le bébé' : first ? `Bonjour ${first}` : 'Prêt pour la nuit');
  const list = baby
    ? ['Branche-le et pose-le à 1 ou 2 mètres du lit, câble hors de portée du bébé.', "Laisse l'appli ouverte, sans verrouiller."]
    : ["Branche ce téléphone et garde l'écran allumé.", "Monte le volume, puis teste l'alarme une fois l'écoute lancée."];
  if (isApple && !baby && installed) list.unshift("Ouvre plutôt cette page dans Safari : depuis l'écran d'accueil, l'iPhone peut couper le son.");
  if (/CriOS|FxiOS|EdgiOS|OPiOS|Brave/.test(navigator.userAgent) && !baby) list.unshift('Sur iPhone, utilise Safari : les autres navigateurs peuvent bloquer la liaison.');
  if (navigator.brave && baby) list.unshift('Brave peut bloquer la liaison : ouvre plutôt cette page dans Chrome.');
  $('ready-list').replaceChildren(...list.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  text('ready-error', '');
  text('ready-go', baby ? 'Commencer' : 'Écouter la chambre');
  esc('ready-go', true);
  $('ready-add').hidden = baby || store.get('linked') === '1';
  $('ready-install').hidden = !installPrompt;
  root('s-ready');
}
$('ready-add').onclick = () => pair();

// --- Paramètres ---
function settings(push) {
  const m = account.me;
  text('set-name', account.in ? `${m.first} ${m.last}` : 'Créer un compte');
  text('set-mail', account.in ? m.email : 'Pour retrouver tes réglages sur tous tes téléphones');
  text('set-face', account.in ? m.first.slice(0, 1).toUpperCase() : '+');
  text('set-role-now', role === 'b' ? 'Chambre' : 'Avec moi');
  $('set-parent').hidden = role === 'b';
  $('set-sens').value = readSens();
  text('set-notif-now', cleanKey(store.get('alert')) ? 'Prêtes' : 'À activer');
  text('set-relay-now', readRelay() ? 'Enregistré' : 'Aucun');
  if (push) open('s-settings'); else show('s-settings');
}
$('set-account').onclick = () => {
  if (!account.in) { text('u-error', ''); open('s-signup'); return; }
  text('acc-name', `${account.me.first} ${account.me.last}`);
  text('acc-mail', account.me.email);
  $('acc-user').value = account.me.email;
  text('acc-error', '');
  open('s-account');
};
$('set-pair').onclick = () => pair();
$('set-role').onclick = () => askRole();
$('set-about').onclick = () => open('s-about');
$('set-log').onclick = () => {
  const l = readLog();
  $('log-none').hidden = l.length > 0;
  $('log-list').replaceChildren(...l.map(logLine));
  open('s-log');
};
$('set-notif').onclick = () => { text('notif-state', ''); open('s-notif'); };
$('notif-install').onclick = () => {
  const k = cleanKey(store.get('alert'));
  if (!k) { text('notif-state', "Crée d'abord un compte, dans les paramètres."); return; }
  location.href = `../alerte.html#k=${k}`;
};
$('notif-try').onclick = async () => {
  const k = cleanKey(store.get('alert'));
  if (!k) { text('notif-state', "Crée d'abord un compte, dans les paramètres."); return; }
  text('notif-state', 'Envoi…');
  try {
    text('notif-state', (await tell(k, 'test')).ok ? 'Elle arrive dans 10 secondes.' : "Aucune icône « Alerte bébé » activée pour l'instant.");
  } catch { text('notif-state', "Envoi impossible. Vérifie ta connexion Internet."); }
};
$('acc-pass').onsubmit = (e) => {
  e.preventDefault();
  const [a, b] = [$('acc-old').value, $('acc-new').value];
  if (!a || b.length < 10) { text('acc-error', 'Le nouveau mot de passe doit avoir 10 caractères au moins.'); return; }
  working('acc-go', 'acc-error', 'Changement…', async () => {
    await account.password(a, b, shared());
    $('acc-old').value = $('acc-new').value = '';
    text('acc-error', 'Mot de passe changé. Tes autres téléphones restent reliés, mais devront se reconnecter au compte.');
  });
};
$('acc-del').onclick = () => { $('del-pass').value = ''; text('del-error', ''); open('s-delete'); };
$('del').onsubmit = (e) => {
  e.preventDefault();
  working('del-go', 'del-error', 'Suppression…', async () => { await account.remove($('del-pass').value); wipe(); });
};
function wipe() {
  for (const k of ['relay', 'alert', 'linked', 'log']) store.set(k, '');
  setCode(null);
  setRole(null);
  home();
}
$('set-out').onclick = async () => {
  if (!confirm("Déconnecter ce téléphone ? Il faudra se reconnecter pour s'en servir.")) return;
  await account.logout();
  wipe();
};
$('new-code').onclick = async () => {
  if (!confirm('Changer le code ? Il faudra relier à nouveau tous les autres téléphones.')) return;
  setCode(newCode());
  store.set('linked', '');
  pair();
  await saveShared();
};
$('share').onclick = async () => {
  const url = pairLink();
  if (navigator.share) {
    try { await navigator.share({ title: 'Baby Phone', url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); text('share', 'Lien copié'); } catch { prompt('Copie ce lien :', url); }
};
$('pair-done').onclick = home;

// --- Lien reçu, ou QR code lu par l'appareil photo du téléphone ---
function readLink() {
  const r = /^#r=([0-9a-f]{64}\.[0-9a-f]{64})$/.exec(location.hash);
  if (r && !run) {
    history.replaceState(history.state, '', location.pathname + location.search);
    openReset(r[1]);
    return true;
  }
  const m = /^#c=([^&]*)$/.exec(location.hash);
  if (!m) return false;
  history.replaceState(history.state, '', location.pathname + location.search); // le code ne reste pas dans l'adresse
  const c = cleanCode(m[1]);
  if (!c || run) return false;
  arrive(c);
  return true;
}
addEventListener('hashchange', readLink);

// --- Installation (Android) ---
let installPrompt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; $('ready-install').hidden = false; });
addEventListener('appinstalled', () => { installPrompt = null; $('ready-install').hidden = true; });
$('ready-install').onclick = async () => {
  const p = installPrompt;
  installPrompt = null;
  $('ready-install').hidden = true;
  await p?.prompt();
};

// --- Démarrage ---
const micErrors = {
  NotAllowedError: "Le micro est refusé. Appuie sur l'icône à gauche de l'adresse, puis Autorisations, et autorise le micro.",
  NotFoundError: "Aucun micro trouvé sur ce téléphone.",
  NotReadableError: 'Le micro est déjà pris par une autre appli. Ferme-la, puis réessaie.',
};

$('ready-go').onclick = async () => {
  if (run) return;
  $('ready-go').disabled = true;
  text('ready-error', '');
  const mine = role === 'b' ? new Baby(drawBaby) : new Parent($('p-audio'), $('p-siren'), drawParent);
  run = mine;
  history.pushState({ id: 's-ready' }, ''); // le bouton « retour » ne doit pas fermer l'écoute
  try {
    if (role === 'p') { mine.relayAccess = readRelay(); mine.alertKey = cleanKey(store.get('alert')); mine.sens = readSens(); mine.log = readLog(); mine.onNote = (l) => store.set('log', JSON.stringify(l)); mine.mode = store.get('mode') || (isApple ? 'balise' : 'web'); setMute(false); drawSens(readSens()); }
    const started = mine.start(code);
    wakeOk = true;
    wake = new Wake((ok) => { wakeOk = ok; });
    wake.start();
    if (role === 'p') show('s-parent'); // tout de suite : la liaison se fait derrière
    await started;
    if (run !== mine) return;
    if (role === 'b') { show('s-baby'); armDark(); }
  } catch (e) {
    mine.stop();
    if (run === mine) run = null;
    wake?.stop();
    ready();
    text('ready-error', micErrors[e?.name] || 'Impossible de démarrer. Ferme la page, rouvre-la et réessaie.');
  }
};

function halt() {
  text('p-test', "Tester l'alarme");
  run?.stop();
  run = null;
  wake?.stop();
  wake = null;
  light();
  clearTimeout(darkTimer);
  ready();
}

// Arrêt par appui long, pour qu'un geste involontaire ne coupe pas l'écoute.
for (const id of ['b-stop', 'p-stop']) {
  const b = $(id);
  let t;
  const off = () => { clearTimeout(t); b.classList.remove('on'); };
  const on = () => { off(); b.classList.add('on'); t = setTimeout(() => { off(); halt(); }, 1500); };
  b.onpointerdown = on;
  b.onpointerup = b.onpointerleave = b.onpointercancel = b.onblur = off;
  b.onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) on(); };
  b.onkeyup = off;
  b.oncontextmenu = (e) => e.preventDefault();
}

addEventListener('beforeunload', (e) => { if (run) e.preventDefault(); });
document.addEventListener('visibilitychange', () => {
  if (run instanceof Parent) run._volume();
  if (run instanceof Parent && document.visibilityState !== 'visible') { run.talk.away(); run.note('Page quittée'); }
  if (document.visibilityState !== 'visible' || !run) return;
  if (role === 'b') run.wake(); else run.note('Retour sur la page');
});
addEventListener('online', () => run?.signal?.wake());

// --- Écran chambre ---
function armDark() {
  clearTimeout(darkTimer);
  // Noir tout seul après 30 s, mais seulement si le parent écoute vraiment.
  darkTimer = setTimeout(() => { if (run instanceof Baby && run.micOk && run.listeners) dark(); else if (run) armDark(); }, 30000);
}
function dark() { if (run && role === 'b') $('dark').hidden = false; }
function light() { $('dark').hidden = true; if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); if (run && role === 'b') armDark(); }
$('b-dark').onclick = () => { dark(); document.documentElement.requestFullscreen?.()?.catch(() => {}); };
$('dark').onclick = (e) => { e.stopPropagation(); light(); };
$('s-baby').addEventListener('pointerdown', armDark);

const bar = (db) => Math.max(0, Math.min(1, (db + 75) / 65)); // −75 dB → 0, −10 dB → 1

function drawBaby() {
  if (!(run instanceof Baby)) return;
  const n = run.listeners;
  const s = !run.micOk ? 'bad' : n ? 'ok' : 'wait';
  $('b-ring').dataset.s = s;
  $('dark-dot').dataset.s = s;
  $('b-ring').style.setProperty('--l', bar(run.level));
  const said = !run.micOk ? 'Micro en panne' : run.voiced(1000) ? 'Le parent parle' : n ? 'Le parent écoute' : 'En attente du parent';
  text('b-state', said);
  text('dark-text', `Écran de nuit\n${said}\nTouche pour rallumer`);
  text('b-info', n > 1 ? `${n} téléphones écoutent` : '');
  const w = [];
  if (!run.micOk) w.push("Le micro n'envoie rien. Une autre appli l'utilise peut-être.");
  if (!n && !run.signal?.online) w.push('Pas de connexion Internet : elle est nécessaire pour trouver le parent.');
  if (run.battery && !run.battery.charging) w.push('Chargeur non branché.');
  if (!wakeOk) w.push("L'écran risque de s'éteindre. Dans les réglages, mets la mise en veille au maximum.");
  text('b-warn', w.join('\n'));
  const d = run.diag;
  text('b-diag', n ? '' : `Repère ${run.signal?.mark ?? '…'} · ${run.signal?.services ?? 'ehm'} · appels ${d.calls} · réponses ${d.answers} · ${d.mine}/${d.theirs} · box ${d.box} · ${d.ice}`);
}

// --- Écran parent ---
const sensNames = ['Très fort seulement', 'Fort', 'Normal', 'Sensible', 'Très sensible'];
function readSens() { const n = Number(store.get('sens') ?? 2); return Number.isInteger(n) && n >= 0 && n < SENS.length ? n : 2; }
function drawSens(n) {
  $('p-sens').value = n;
  text('p-sens-out', sensNames[n]);
  $('p-sens').setAttribute('aria-valuetext', sensNames[n]);
  $('p-mark').style.left = `${bar(SENS[n]) * 100}%`;
}
$('set-sens').replaceChildren(...sensNames.map((t, i) => new Option(t, i)));
$('p-sens').oninput = $('set-sens').onchange = (e) => {
  const n = Number(e.target.value);
  store.set('sens', n);
  if (run instanceof Parent) { run.sens = n; run.recent = []; }
  drawSens(n);
};
drawSens(readSens());

function setMute(m) {
  if (run instanceof Parent) run.setMuted(m);
  $('p-mute').setAttribute('aria-pressed', m);
  text('p-mute', m ? 'Remettre le son' : 'Couper le son');
}
$('p-mute').onclick = () => { setMute(!run?.muted); drawParent(); };
$('p-mode').onclick = () => {
  if (!(run instanceof Parent)) return;
  const m = run.mode === 'web' ? 'balise' : 'web';
  store.set('mode', m);
  run.setMode(m);
  drawParent();
};
$('p-test').onclick = () => {
  run?.test?.((left) => text('p-test', left === null ? "Tester l'alarme" : left > 0 ? `Sonne dans ${left} s` : 'Ça sonne'));
};
{ // Rester appuyé pour parler
  const b = $('p-talk');
  const up = () => { if (run instanceof Parent) run.hush(); };
  b.onpointerdown = (e) => { if (e.button) return; try { b.setPointerCapture(e.pointerId); } catch { /* sans importance */ } if (run instanceof Parent) run.speak(); };
  b.onpointerup = b.onpointercancel = b.onlostpointercapture = b.onblur = up;
  b.onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); if (run instanceof Parent) run.speak(); } };
  b.onkeyup = up;
  b.oncontextmenu = (e) => e.preventDefault();
}
$('p-ack').onclick = () => run?.acknowledge?.();
document.addEventListener('pointerup', () => run?.touch?.());

function readRelay() { try { return cleanRelay(JSON.parse(store.get('relay') || 'null')); } catch { return null; } }
$('ready-relay').onclick = () => {
  $('relay-in').value = $('relay-pw').value = '';
  text('relay-state', readRelay() ? 'Un relais est déjà enregistré.' : '');
  $('relay-del').hidden = !readRelay();
  open('s-relay');
};
$('relay-ok').onclick = () => {
  const r = parseRelay($('relay-in').value, $('relay-pw').value);
  if (!r) {
    const noPw = parseRelay($('relay-in').value, 'x'); // tout est bon sauf le mot de passe ?
    text('relay-state', noPw ? 'Il manque le mot de passe : copie-le sur le site du relais et colle-le dans la petite case.'
      : "Je ne trouve pas l'adresse et le nom dans ce texte. Copie tout le bloc, puis recolle-le.");
    return;
  }
  store.set('relay', JSON.stringify(r));
  $('relay-in').value = $('relay-pw').value = '';
  text('relay-state', 'Relais enregistré.');
  $('relay-del').hidden = false;
  saveShared();
};
$('relay-del').onclick = () => { store.set('relay', ''); history.back(); saveShared(); };

function readLog() {
  try {
    const l = JSON.parse(store.get('log') || '[]');
    return Array.isArray(l) ? l.filter((x) => Number.isFinite(x?.at) && typeof x.text === 'string').slice(0, 40) : [];
  } catch { return []; }
}
$('p-relay').onclick = () => { halt(); $('ready-relay').click(); };
$('p-unlock').onclick = () => { if (run instanceof Parent) run.unlock(); };

const hour = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
function logLine(x) {
  const li = document.createElement('li');
  const t = document.createElement('time');
  t.textContent = hour(x.at);
  li.append(t, x.text);
  return li;
}
let logTop = null;

function drawParent() {
  if (!(run instanceof Parent)) return;
  const live = run.state === 'live';
  const a = run.alarm?.kind;
  if (live && store.get('linked') !== '1') store.set('linked', '1');
  const broken = run.state === 'lost' || a === 'mic';
  $('p-ring').dataset.s = broken ? 'bad' : a === 'cry' ? 'cry' : live ? 'ok' : 'wait';
  $('p-ring').style.setProperty('--l', bar(run.level));
  $('p-level').style.transform = `scaleX(${bar(run.level)})`;
  text('p-state', run.state === 'lost' ? 'Liaison coupée' : a === 'mic' ? 'Plus de son' : a === 'cry' ? 'Bruit dans la chambre'
    : live ? (run.muted ? 'Son coupé, alertes actives' : "J'écoute la chambre") : 'Recherche de la chambre');
  const t = run.talk.state;
  $('p-talk').disabled = t === 'off' && !run.canTalk;
  $('p-talk').classList.toggle('on', t === 'on');
  $('p-talk').setAttribute('aria-pressed', t === 'on');
  text('p-talk-t', t === 'on' ? 'Parle, le bébé t\'entend' : t === 'opening' ? 'Ouverture du micro…' : 'Parler');
  text('p-talk-s', run.talk.error || (t === 'on' ? 'Relâche pour écouter à nouveau.' : live ? 'Reste appuyé pendant que tu parles.' : ''));
  if (a && $('p-ack').hidden) scrollTo(0, 0);
  $('p-ack').hidden = !a;
  const pct = run.battery;
  text('p-info', !live ? (run.state === 'lost' ? 'Va voir le bébé. Je tente de rétablir la liaison.' : "Rien n'est écouté pour l'instant.")
    : pct == null ? '' : `Batterie de la chambre : ${pct} %${run.charging ? ', en charge' : ''}`);

  const w = [];
  if (run.blocked || !run.sounds?.ok) w.push("Le son est bloqué par le téléphone : touche l'écran pour le remettre.");
  if (run.sleptAt && Date.now() - run.sleptAt < 60000) w.push("L'écoute s'est arrêtée pendant que le téléphone était en veille ou sur une autre appli.");
  if (!live && !run.signal?.online) w.push('Pas de connexion Internet, ou service de liaison injoignable.');
  else if (!live && run.diag.fails > 0) w.push(run.relayAccess ? "La chambre répond, mais les deux téléphones n'arrivent pas à se joindre. Je continue d'essayer."
    : "La chambre répond, mais ton Wi-Fi bloque la liaison directe, et le relais n'est pas enregistré sur ce téléphone.");
  else if (run.state === 'search') w.push("Vérifie que l'appli est démarrée dans la chambre et que le repère est le même sur les deux écrans.");
  if (live && run.visible === false) w.push("L'appli n'est plus au premier plan dans la chambre : le son peut se couper.");
  if (live && run.lowBattery) w.push('Batterie faible dans la chambre, et chargeur non branché.');
  if (!wakeOk) w.push("L'écran risque de se verrouiller. Règle « Verrouillage automatique » sur « Jamais » pendant l'écoute.");
  text('p-warn', w.join('\n'));
  const d = run.diag;
  $('p-mode').hidden = !live;
  $('p-relay').hidden = live || !run.diag.fails || Boolean(run.relayAccess);
  $('p-unlock').hidden = live || !run.diag.fails || Boolean(run.key);
  text('p-diag', live ? `${run.relay ? 'Par relais' : 'En direct'} · son reçu ${run.heard} dB · lecture ${run.mode === 'web' ? 'A' : 'B'} · ${run.sounds.ctx.state}` : `Repère ${run.signal?.mark ?? '…'} · ${run.signal?.services ?? 'ehm'} · offres ${d.offers} · échecs ${d.fails} · ${d.mine}/${d.theirs} · box ${d.box} · ${d.ice}`);

  if (run.log[0] !== logTop) {
    logTop = run.log[0];
    $('p-log').replaceChildren(...run.log.map(logLine));
  }
}

// --- Lancement : la lune se remplit pendant le compte à rebours. Un appui passe l'attente. ---
function splash(then) {
  const el = $('splash');
  const shade = document.querySelector('.defs .shade');
  let n = 3;
  let timer = null;
  const end = () => {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
    shade.style.transform = '';
    $('app').hidden = false;
    then();
    el.classList.add('out');
    setTimeout(() => el.remove(), 350);
  };
  const draw = () => { text('splash-n', String(n)); shade.style.transform = `translate(${[0, -52, -30, -10][n] ?? 0}px, ${[0, -44, -24, -8][n] ?? 0}px)`; };
  draw();
  timer = setInterval(() => { n -= 1; if (n) draw(); else end(); }, 750);
  el.onclick = end;
}

if (window.top !== window.self) {
  document.body.textContent = "Ouvre cette appli directement, pas à l'intérieur d'un autre site.";
} else {
  splash(() => { if (!readLink()) home(); });
  account.sync().then((x) => {
    if (!x || run) return;
    const before = code;
    adopt(x);
    if (before !== code && here === 's-ready') home();
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
