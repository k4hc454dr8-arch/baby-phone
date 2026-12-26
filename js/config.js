// Réglages généraux. Aucun secret ici : ce fichier est public.
// Points de rendez-vous : ils servent seulement à ce que les deux téléphones se trouvent.
// Ils ne voient passer que des messages chiffrés, jamais le son.
export const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];

// Aide les téléphones à connaître leur adresse quand le Wi-Fi cache l'adresse locale. Le son n'y passe pas.
export const ICE = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

export const T = {
  beat: 500,          // la chambre donne signe de vie toutes les 0,5 s
  lostAfter: 5000,    // sans signe de vie pendant 5 s : connexion perdue
  alarmAfter: 5000,   // puis 5 s pour se reconnecter avant de sonner
  audioDead: 8000,    // plus aucun son reçu pendant 8 s : panne
  callEvery: 2500,
  attemptMax: 15000,
  peerSilent: 15000,
  snooze: 120000,     // après « J'ai compris », ça resonne si rien n'a changé
};

// Niveau sonore (dB) à partir duquel on prévient, du moins au plus sensible.
export const SENS = [-24, -31, -38, -45, -52];
