# Baby Phone

Appli web : un téléphone dans la chambre envoie le son, un autre l'écoute.

- Le son passe directement d'un téléphone à l'autre (WebRTC chiffré), sur le même Wi-Fi. Si le Wi-Fi l'empêche, il passe chiffré par un relais public (Open Relay). Aucun enregistrement.
- La mise en relation passe par des services publics gratuits (`js/config.js`), avec des messages chiffrés par le code de liaison.
- Alarme si la liaison, le micro ou le son s'arrête. Alerte en cas de bruit fort et durable.
- Les deux écrans doivent rester allumés.

Aide à l'écoute seulement : ce n'est pas un appareil médical, et il ne remplace pas un adulte à proximité.

`vendor/qrcode.mjs` : qrcode-generator, Kazuhiko Arase, licence MIT.
