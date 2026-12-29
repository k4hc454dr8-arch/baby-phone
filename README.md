# Baby Phone

Appli web : un téléphone dans la chambre envoie le son, un autre l'écoute.

- Le son passe directement d'un téléphone à l'autre (WebRTC chiffré), sur le même Wi-Fi. Aucun enregistrement.
- La mise en relation passe par des services publics gratuits (`js/config.js`), avec des messages chiffrés par le code de liaison.
- Alarme si la liaison, le micro ou le son s'arrête. Alerte en cas de bruit fort et durable.
- Les deux écrans doivent rester allumés.

Aide à l'écoute seulement : ce n'est pas un appareil médical, et il ne remplace pas un adulte à proximité.

`vendor/qrcode.mjs` : qrcode-generator, Kazuhiko Arase, licence MIT.

`vendor/jsqr.mjs` : jsQR, Cosmo Wolfe, licence Apache 2.0. `fonts/gabarito.woff2` : Gabarito, licence OFL.

`essais/` : essais automatiques du serveur et de l'appli (deux téléphones imités), lancés par GitHub à chaque modification. Tout doit être OK avant une mise en ligne.
`test/` : ancienne copie de test. `alerte.html` : ancienne icône « Alerte bébé », remplacée par les alertes de l'appli.

Relais : Cloudflare Realtime (clé `baby-phone`), donné par le serveur aux téléphones connectés à un compte, valable 48 h. Rien à coller. Un relais collé à la main ne sert que de secours.
