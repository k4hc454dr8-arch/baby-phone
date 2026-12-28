// Notifications de l'appli : elles arrivent même si Baby Phone est fermé ou derrière une autre appli.
import { VAPID_PUB, tell } from './alert.js';

const BOX = 'etat-test';
const mark = () => new URL('alarme-marque', location.href.split('#')[0]).href;

export const pushOk = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const refused = () => 'Notification' in window && Notification.permission === 'denied';

function worker() {
  const late = new Promise((_, no) => { setTimeout(() => no(new Error('réessaie dans un instant')), 8000); });
  return Promise.race([navigator.serviceWorker.ready, late]);
}
const enroll = async (key, s) => { if (!(await tell(key, 'sub', { e: s.endpoint })).ok) throw new Error('inscription refusée'); };

// Déjà activées ici ? On redonne l'adresse au serveur : elle peut avoir changé, le compte aussi.
export async function refresh(key) {
  if (!pushOk() || Notification.permission !== 'granted' || !key) return false;
  const s = await (await worker()).pushManager.getSubscription();
  if (!s) return false;
  await enroll(key, s);
  return true;
}
// À appeler depuis un appui sur un bouton.
export async function enable(key) {
  if (await Notification.requestPermission() !== 'granted') return false;
  const raw = Uint8Array.from(atob(VAPID_PUB.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  await enroll(key, await (await worker()).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }));
  return true;
}
export async function disable() {
  await (await (await worker()).pushManager.getSubscription())?.unsubscribe(); // le serveur l'oublie au prochain envoi
}

// Quand une alarme arrive, le téléphone la note : l'appli sait alors pourquoi on l'ouvre.
export async function lastAlarm() {
  try { return Number(await (await (await caches.open(BOX)).match(mark()))?.text()) || 0; } catch { return 0; }
}
export async function clearAlarm() {
  try {
    await (await caches.open(BOX)).delete(mark());
    for (const n of await (await navigator.serviceWorker.getRegistration())?.getNotifications?.() ?? []) n.close();
  } catch { /* rien à effacer */ }
}
