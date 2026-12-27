import { cleanCode, newCode, prettyCode, randomId } from './crypto.js';
import { SENS } from './config.js';
import { Baby } from './baby.js';
import { cleanTopic, push } from './notify.js';
import { Parent } from './parent.js';
import { cleanRelay, parseRelay } from './signal.js';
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

let role = store.get('role') === 'b' ? 'b' : store.get('role') === 'p' ? 'p' : null;
let code = cleanCode(store.get('code'));
let run = null;      // Baby ou Parent en marche
let wake = null;
let wakeOk = true;
let darkTimer;

const setCode = (c) => { code = c; store.set('code', c); };
const setRole = (r) => { role = r; store.set('role', r); };

function show(id) {
  for (const s of document.querySelectorAll('section')) s.hidden = s.id !== id;
  scrollTo(0, 0);
}

// --- Navigation : le bouton « retour » ramène à l'accueil, mais jamais pendant l'écoute ---
history.replaceState({ n: 0 }, '');
function go(fn) { history.pushState({ n: 1 }, ''); fn(); }
addEventListener('popstate', () => {
  if (run) history.pushState({ n: 1 }, ''); else home();
});

function home() { show('s-home'); }

function pairLink() { return `${location.origin}${location.pathname}#c=${code}`; }

function pair() {
  if (!code) setCode(newCode());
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
  show('s-pair');
}

function enter() {
  $('code-in').value = '';
  text('enter-error', '');
  show('s-enter');
}

function ready() {
  const baby = role === 'b';
  text('ready-title', baby ? 'Prêt pour la chambre' : "Prêt pour l'écoute");
  const list = baby
    ? ['Branche ce téléphone au chargeur.',
      'Pose-le à 1 ou 2 mètres du lit, avec son câble hors de portée du bébé.',
      'Laisse cette appli ouverte : ne verrouille pas le téléphone.']
    : ["Branche ce téléphone et garde l'écran allumé. S'il se verrouille, tu n'entends plus rien.",
      "Monte le volume. Une fois l'écoute lancée, appuie sur « Tester l'alarme ».",
      "L'appli aide à entendre. Elle ne surveille pas la respiration et ne remplace pas un adulte à proximité."];
  if (isApple && !baby && installed) list.unshift("Ouvre plutôt cette page dans Safari : depuis l'écran d'accueil, l'iPhone peut couper le son.");
  if (/CriOS|FxiOS|EdgiOS|OPiOS|Brave/.test(navigator.userAgent) && !baby) list.unshift("Sur iPhone, utilise Safari : les autres navigateurs peuvent bloquer la liaison.");
  if (navigator.brave && baby) list.unshift('Brave peut bloquer la liaison : ouvre plutôt cette page dans Chrome.');
  $('ready-list').replaceChildren(...list.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  text('ready-error', '');
  text('ready-go', baby ? 'Commencer' : 'Écouter la chambre');
  $('ready-go').disabled = false;
  text('ready-pair', baby ? 'Changer le code de liaison' : 'Lien et code de liaison');
  $('ready-install').hidden = !installPrompt;
  $('ready-relay').hidden = $('ready-notif').hidden = baby;
  show('s-ready');
}

$('go-parent').onclick = () => go(() => {
  const known = role === 'p' && code;
  // Un téléphone qui servait dans la chambre reçoit un code neuf en devenant parent.
  if (role === 'b') { if (code && !confirm('Ce téléphone était celui de la chambre. Le passer en parent, avec un nouveau code ?')) { ready(); return; } setCode(newCode()); }
  setRole('p');
  if (known) ready(); else pair();
});
$('go-baby').onclick = () => go(() => {
  if (role === 'b' && code) { ready(); return; }
  setRoleAfter = 'b';
  enter();
});

let setRoleAfter = null;
$('have-code').onclick = () => { setRoleAfter = 'p'; enter(); };
$('enter-ok').onclick = () => {
  const c = cleanCode($('code-in').value);
  if (!c) { text('enter-error', "Ce code n'est pas bon : il faut 16 lettres et chiffres, exactement comme sur l'autre téléphone."); return; }
  setCode(c);
  setRole(setRoleAfter || role || 'b');
  ready();
};
$('code-in').onkeydown = (e) => { if (e.key === 'Enter') $('enter-ok').click(); };
$('new-code').onclick = () => {
  if (!confirm('Changer le code ? Il faudra relier à nouveau le téléphone de la chambre.')) return;
  setCode(newCode());
  pair();
};
$('share').onclick = async () => {
  const url = pairLink();
  if (navigator.share) {
    try { await navigator.share({ title: 'Baby Phone', url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); text('share', 'Lien copié'); } catch { prompt('Copie ce lien :', url); }
};
$('pair-done').onclick = ready;
$('ready-role').onclick = home;
$('ready-pair').onclick = () => { if (role === 'b') { setRoleAfter = 'b'; enter(); } else pair(); };

// --- Lien reçu sur le téléphone de la chambre ---
let linkCode = null;
function readLink() {
  const m = /^#c=([^&]*)$/.exec(location.hash);
  if (!m) return false;
  history.replaceState(history.state, '', location.pathname + location.search); // le code ne reste pas dans l'adresse
  const c = cleanCode(m[1]);
  if (!c || run) return false;
  if (c === code && role) { ready(); return true; }
  linkCode = c;
  text('link-text', code
    ? 'Attention : ce téléphone est déjà relié avec un autre code. Ce lien va le remplacer. Est-ce bien le téléphone qui reste près du bébé ?'
    : 'Ce téléphone va écouter la pièce et envoyer le son au parent. Est-ce bien celui qui reste près du bébé ?');
  show('s-link');
  return true;
}
addEventListener('hashchange', readLink);
$('link-ok').onclick = () => { setCode(linkCode); setRole('b'); ready(); };
$('link-no').onclick = () => { linkCode = null; home(); };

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
  history.pushState({ n: 1 }, ''); // le bouton « retour » ne doit pas fermer l'écoute
  try {
    if (role === 'p') { mine.relayAccess = readRelay(); mine.topic = cleanTopic(store.get('topic')); mine.sens = readSens(); mine.log = readLog(); mine.onNote = (l) => store.set('log', JSON.stringify(l)); mine.mode = store.get('mode') || (isApple ? 'balise' : 'web'); setMute(false); }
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
  if (run instanceof Parent && document.visibilityState !== 'visible') run.note('Page quittée');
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
  text('b-state', !run.micOk ? 'Micro en panne' : n ? 'Le parent écoute' : 'En attente du parent');
  text('dark-text', `Écran de nuit\n${!run.micOk ? 'Micro en panne' : n ? 'Le parent écoute' : 'En attente du parent'}\nTouche pour rallumer`);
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
$('p-sens').oninput = (e) => {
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
$('p-ack').onclick = () => run?.acknowledge?.();
document.addEventListener('pointerup', () => run?.touch?.());

function readRelay() { try { return cleanRelay(JSON.parse(store.get('relay') || 'null')); } catch { return null; } }
$('ready-relay').onclick = () => {
  $('relay-in').value = $('relay-pw').value = '';
  text('relay-state', readRelay() ? 'Un relais est déjà enregistré sur ce téléphone.' : '');
  $('relay-del').hidden = !readRelay();
  show('s-relay');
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
  ready();
  text('ready-error', 'Relais enregistré.');
};
$('relay-del').onclick = () => { store.set('relay', 'null'); ready(); };
$('relay-back').onclick = ready;

$('ready-notif').onclick = () => {
  const on = cleanTopic(store.get('topic'));
  if (!on) store.set('topic', `babyphone-${randomId()}`);
  text('notif-topic', store.get('topic'));
  text('notif-state', '');
  text('notif-copy', 'Copier le nom');
  show('s-notif');
};
$('notif-copy').onclick = async () => {
  try { await navigator.clipboard.writeText(store.get('topic')); text('notif-copy', 'Nom copié'); } catch { text('notif-state', 'Garde le doigt sur le nom pour le copier.'); }
};
$('notif-try').onclick = async () => {
  text('notif-state', 'Envoi…');
  try {
    await push(cleanTopic(store.get('topic')), 'Baby Phone', 'Essai réussi : les notifications marchent.');
    text('notif-state', "Envoyée. Si tu ne la reçois pas, vérifie le nom dans ntfy.");
  } catch (e) { text('notif-state', `Envoi impossible (${e?.message || e?.name}). Vérifie ta connexion.`); }
};
$('notif-off').onclick = () => { store.set('topic', ''); ready(); };
$('notif-back').onclick = ready;

function readLog() {
  try {
    const l = JSON.parse(store.get('log') || '[]');
    return Array.isArray(l) ? l.filter((x) => Number.isFinite(x?.at) && typeof x.text === 'string').slice(0, 40) : [];
  } catch { return []; }
}
$('p-unlock').onclick = () => { if (run instanceof Parent) run.unlock(); };

const hour = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
let logTop = null;

function drawParent() {
  if (!(run instanceof Parent)) return;
  const live = run.state === 'live';
  const a = run.alarm?.kind;
  const broken = run.state === 'lost' || a === 'mic';
  $('p-ring').dataset.s = broken ? 'bad' : a === 'cry' ? 'cry' : live ? 'ok' : 'wait';
  $('p-ring').style.setProperty('--l', bar(run.level));
  $('p-level').style.transform = `scaleX(${bar(run.level)})`;
  text('p-state', run.state === 'lost' ? 'Liaison coupée' : a === 'mic' ? 'Plus de son' : a === 'cry' ? 'Bruit dans la chambre'
    : live ? (run.muted ? 'Son coupé, alertes actives' : "J'écoute la chambre") : 'Recherche de la chambre');
  $('p-ack').hidden = !a;
  const pct = run.battery;
  text('p-info', !live ? (run.state === 'lost' ? 'Va voir le bébé. Je tente de rétablir la liaison.' : "Rien n'est écouté pour l'instant.")
    : pct == null ? '' : `Batterie de la chambre : ${pct} %${run.charging ? ', en charge' : ''}`);

  const w = [];
  if (run.blocked || !run.sounds?.ok) w.push("Le son est bloqué par le téléphone : touche l'écran pour le remettre.");
  if (run.sleptAt && Date.now() - run.sleptAt < 60000) w.push("L'écoute s'est arrêtée pendant que le téléphone était en veille ou sur une autre appli.");
  if (!live && !run.signal?.online) w.push('Pas de connexion Internet, ou service de liaison injoignable.');
  else if (!live && run.diag.fails > 0) w.push("La chambre répond, mais les deux téléphones n'arrivent pas à se joindre. " + (run.key || run.relayAccess ? "Je continue d'essayer." : 'Appuie sur « Débloquer la liaison ».'));
  else if (run.state === 'search') w.push("Vérifie que l'appli est démarrée dans la chambre et que le repère est le même sur les deux écrans.");
  if (live && run.visible === false) w.push("L'appli n'est plus au premier plan dans la chambre : le son peut se couper.");
  if (live && run.lowBattery) w.push('Batterie faible dans la chambre, et téléphone non branché.');
  if (!wakeOk) w.push("L'écran risque de se verrouiller. Règle « Verrouillage automatique » sur « Jamais » pendant l'écoute.");
  text('p-warn', w.join('\n'));
  const d = run.diag;
  $('p-mode').hidden = !live;
  $('p-unlock').hidden = live || !run.diag.fails || Boolean(run.key);
  text('p-diag', live ? `${run.relay ? 'Par relais' : 'En direct'} · son reçu ${run.heard} dB · lecture ${run.mode === 'web' ? 'A' : 'B'} · ${run.sounds.ctx.state}` : `Repère ${run.signal?.mark ?? '…'} · ${run.signal?.services ?? 'ehm'} · offres ${d.offers} · échecs ${d.fails} · ${d.mine}/${d.theirs} · box ${d.box} · ${d.ice}`);

  if (run.log[0] !== logTop) {
    logTop = run.log[0];
    $('p-log').replaceChildren(...run.log.map((x) => {
      const li = document.createElement('li');
      const t = document.createElement('time');
      t.textContent = hour(x.at);
      li.append(t, x.text);
      return li;
    }));
  }
}

// --- Ouverture de la page ---
if (window.top !== window.self) {
  document.body.textContent = "Ouvre cette appli directement, pas à l'intérieur d'un autre site.";
} else {
  if (!readLink()) { if (role && code) ready(); else home(); }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
