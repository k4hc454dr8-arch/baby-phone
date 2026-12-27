import { VAPID_PUB, cleanKey, tell } from './alert.js';

const $ = (id) => document.getElementById(id);
const say = (s) => { $('a-state').textContent = s; };
const app = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const read = () => { try { return cleanKey(localStorage.getItem('bb.alert')); } catch { return null; } };
const save = (k) => { try { localStorage.setItem('bb.alert', k); } catch { /* navigation privée */ } };

let key = cleanKey(/^#k=(.+)$/.exec(location.hash)?.[1]) ?? read();
if (key) save(key);
// L'icône a sa propre mémoire : elle ne reçoit la clé que par l'adresse de la page au moment de l'installation.
if (key && !app) history.replaceState(null, '', `#k=${key}`);

function draw(done) {
  $('a-go').hidden = !app && Boolean(key);
  $('a-stop').hidden = !(app && key && done);
  $('a-go').classList.toggle('alt', Boolean(done));
  if (!key) {
    $('a-text').textContent = app
      ? 'Cette icône est incomplète. Supprime-la. Puis, dans Safari, ouvre Baby Phone : Paramètres, Notifications, Installer l\'icône.'
      : 'Pour installer cette icône, passe par Baby Phone : Paramètres, Notifications, Installer l\'icône.';
    $('a-go').hidden = app;
    $('a-go').textContent = 'Ouvrir Baby Phone';
  } else if (!app) {
    $('a-text').textContent = "Appuie maintenant sur Partager, puis sur « Sur l'écran d'accueil ». Ouvre ensuite l'icône « Alerte bébé ».";
  } else if (done) {
    $('a-text').textContent = 'Les notifications sont activées.';
    $('a-go').textContent = "Tester : sonne dans 10 s";
  } else {
    $('a-text').textContent = "Cette appli te prévient si l'écoute s'arrête.";
    $('a-go').textContent = 'Activer les notifications';
  }
}

const reg = 'serviceWorker' in navigator ? navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready) : Promise.reject(new Error('non disponible'));
const OLD = "C'est une ancienne icône. Supprime-la, puis installe la nouvelle : dans Safari, ouvre Baby Phone, Paramètres, Notifications, Installer l'icône.";
const old = (e) => /401/.test(e?.message ?? '');
let ready = false;
reg.then((r) => r.pushManager?.getSubscription()).then(async (s) => {
  if (s && key && app) { await tell(key, 'sub', { e: s.endpoint }); ready = true; draw(true); }
}).catch((e) => { if (old(e)) say(OLD); });

$('a-go').onclick = async () => {
  if (!key) { location.href = './'; return; }
  try {
    if (ready) {
      const r = await tell(key, 'test');
      say(r.ok ? 'Va vite sur une autre appli ou verrouille : ça arrive dans 10 secondes.' : 'Aucun téléphone inscrit. Recharge et active à nouveau.');
      return;
    }
    if (!('Notification' in window) || !('PushManager' in window)) { say("Notifications impossibles ici. Ouvre l'icône depuis l'écran d'accueil."); return; }
    if (await Notification.requestPermission() !== 'granted') { say("Refusé. Autorise-les dans Réglages, Notifications, Alerte bébé."); return; }
    const raw = Uint8Array.from(atob(VAPID_PUB.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const s = await (await reg).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    if (!(await tell(key, 'sub', { e: s.endpoint })).ok) throw new Error('inscription refusée');
    ready = true;
    say('');
    draw(true);
  } catch (e) { say(old(e) ? OLD : `Ça n'a pas marché (${e?.message || e?.name}).`); }
};
$('a-stop').onclick = async () => {
  say('Arrêt…');
  try {
    await tell(key, 'hush');
    (await (await reg).getNotifications?.())?.forEach((n) => n.close());
    say("Alarme arrêtée. Va voir le bébé, puis relance l'écoute dans Safari.");
  } catch (e) { say(`Arrêt impossible (${e?.message || e?.name}). Vérifie ta connexion.`); }
};
draw(false);
