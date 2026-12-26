// Réglages généraux. Aucun secret ici : ce fichier est public.
// Points de rendez-vous : ils servent seulement à ce que les deux téléphones se trouvent.
// Ils ne voient passer que des messages chiffrés, jamais le son.
export const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];

// Aide les téléphones à connaître leur adresse. Le son n'y passe pas.
export const STUN = ['stun:stun.cloudflare.com:3478'];

// Relais de secours (Open Relay, public et gratuit) : utilisé seulement si le Wi-Fi bloque la liaison directe.
// Il transporte le son chiffré de bout en bout et ne peut pas l'écouter. Cette clé est publiée par le service pour tous.
export const RELAY = {
  urls: [
    'turn:staticauth.openrelay.metered.ca:80',
    'turn:staticauth.openrelay.metered.ca:443?transport=tcp',
    'turns:staticauth.openrelay.metered.ca:443?transport=tcp',
  ],
  secret: 'openrelayprojectsecret',
};
export const RELAY2 = {
  urls: ['turn:openrelay.metered.ca:80', 'turn:openrelay.metered.ca:443?transport=tcp'],
  username: 'openrelayproject',
  credential: 'openrelayproject',
};
export const ICE_POLICY = 'all';

export const T = {
  beat: 500,          // la chambre donne signe de vie toutes les 0,5 s
  lostAfter: 5000,    // sans signe de vie pendant 5 s : connexion perdue
  alarmAfter: 5000,   // puis 5 s pour se reconnecter avant de sonner
  audioDead: 8000,    // plus aucun son reçu pendant 8 s : panne
  callEvery: 2500,
  attemptMax: 20000,
  gather: 5000,       // temps laissé pour trouver les chemins possibles
  pending: 30000,
  peerSilent: 15000,
  snooze: 120000,     // après « J'ai compris », ça resonne si rien n'a changé
};

// Niveau sonore (dB) à partir duquel on prévient, du moins au plus sensible.
export const SENS = [-24, -31, -38, -45, -52];
