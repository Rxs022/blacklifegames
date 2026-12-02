# Black Life — site événementiel

Site pour organiser les events de ton serveur : connexion par email, espace staff, codes de party, lots, **BL Coins** et classement.

## Lancer le site

```bash
npm install
cp .env.example .env     # puis remplis le .env (voir ci-dessous)
npm start
```

Ouvre ensuite http://localhost:3000

## Envoyer les vrais emails (obligatoire pour la connexion)

Sans configuration, le serveur est en **mode dev** : les codes de connexion s'affichent
dans la console du serveur au lieu d'être envoyés par email. Pour un vrai site, renseigne
un compte SMTP dans `.env`.

Exemple avec un compte Gmail (il faut un **mot de passe d'application** :
Compte Google → Sécurité → Validation en 2 étapes → Mots de passe des applications) :

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=ton.adresse@gmail.com
SMTP_PASS=mot-de-passe-d-application
SMTP_FROM="Black Life <ton.adresse@gmail.com>"
```

## Droits staff

- Une seule adresse est staff : **rxsvoltre@gmail.com** (variable `STAFF_EMAIL`).
- La vérification est faite **côté serveur** sur chaque action staff : cacher l'onglet ne suffit pas, un autre compte reçoit une erreur 403 même s'il appelle l'API à la main.
- Pour devenir staff il faut recevoir le code envoyé à cette boîte mail : seul le propriétaire de la boîte peut se connecter en staff.

## Ce que peut faire le staff (onglet « Staff »)

- **Events** : créer, lancer (EN DIRECT), arrêter, supprimer, voir les inscrits, définir les récompenses 1er/2e/3e.
- **Codes de party** : générer (ou choisir) un code lié à un event, limite d'utilisations, révoquer/réactiver.
- **Podium** : choisir les gagnants parmi les inscrits → les coins sont distribués automatiquement (une seule fois) et l'event se termine.
- **Lots** : créer, modifier (prix, stock, visible), supprimer ; voir les commandes, marquer « livré » ou rembourser.
- **Coins** : donner ou retirer des coins à un joueur (par pseudo ou email).
- **Journal** : historique de toutes les actions staff.

- **Mini-jeux** : ouvrir un salon Black'ART, Undercover ou À prendre ou à laisser, le lancer, passer une étape, ajouter 20 s, changer le mot (Black'ART), retirer un joueur, terminer et distribuer, annuler (aucun gain). Historique de toutes les parties.
- **Paramètres** : webhook Discord des annonces de victoire, état de la connexion Discord.

## Mini-jeux

Tout tourne côté serveur (rôles, mots, chronos, votes, banquier, gains) : le navigateur n'envoie que des actions, validées une par une. Les écrans se mettent à jour en temps réel (Server-Sent Events, sans dépendance).

- **Black'ART** — 2 à 4 manches, 80 s de dessin par manche, mot tiré dans le thème choisi (Classique, Mangas & animés, Jeux vidéo, Twitch & stream, Animaux, Nourriture, Objets du quotidien, Lieux & nature, Sports & loisirs). Les dessins sont envoyés automatiquement à la fin du chrono, puis chacun vote (pas pour soi). Points = votes reçus ; récompenses 1er/2e/3e (ex æquo = même place).
- **Undercover** — salons de 3, 4, 5 ou 8 joueurs (8 = 2 undercovers + Mr. White). Mots distribués automatiquement, carte secrète à retourner, tour d'indices chronométré (40 s, interdiction de donner son mot), vote (égalité = personne éliminé), Mr. White éliminé peut deviner le mot des civils. Victoire détectée automatiquement : civils si tous les imposteurs sont éliminés, undercovers s'il reste un seul civil, Mr. White s'il trouve le mot. Le salon peut démarrer tout seul quand il est complet.
- **À prendre ou à laisser** — 1 ou 2 candidats en simultané, 16 boîtes (de 0 au gros lot choisi par le staff), le candidat choisit sa boîte, ouvre 5/3/3/2/1 boîtes, le banquier fait une offre après chaque série (« À prendre » / « À laisser »), puis choix final garder / échanger. Chaque étape a un chrono : sans réponse, une action par défaut est jouée pour que la partie ne bloque jamais.

**Joueur qui part** : dans un salon, il est retiré (bouton, ou automatiquement après 90 s hors ligne). En cours de partie, « Abandonner » le retire : Undercover le compte comme éliminé (son rôle est révélé et la victoire recalculée), Black'ART l'exclut des votes (et clôt la partie s'il reste moins de 2 joueurs), À prendre ou à laisser le fait repartir avec 0. Une simple déconnexion ne fait rien perdre : en rechargeant la page on retrouve la partie.

**Gains** : versés une seule fois à la fin de la partie, enregistrés dans `data/db.json` (solde, total gagné, victoires), le journal et l'historique. Une partie annulée ne verse rien. Les parties en cours sont en mémoire : un redémarrage du serveur les interrompt (sans verser de gains).

## Discord (sans bot)

### Lier les comptes (OAuth2)

1. https://discord.com/developers/applications → **New Application** (aucun bot à créer).
2. Onglet **OAuth2** : copie le *Client ID* et le *Client Secret*, et ajoute la **Redirect** `https://ton-site/api/discord/callback` (en local : `http://localhost:3000/api/discord/callback`).
3. Dans `.env` : `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_REDIRECT_URI` (exactement la même URL), puis redémarre.

Le joueur clique « Lier mon compte Discord » (onglet Mon profil). Seul le scope `identify` est demandé : on garde l'identifiant Discord et le nom, pas le jeton. Une fois lié, il peut aussi se connecter avec Discord. Un compte Discord ne peut être lié qu'à un seul joueur. Le staff peut exiger un Discord lié pour rejoindre une partie.

### Annonces des gagnants (webhook)

Staff → Paramètres → colle l'URL du webhook (Discord : Paramètres du salon → Intégrations → Webhooks). Le serveur vérifie qu'il existe avant de l'enregistrer. À la fin de chaque partie (et à la validation d'un podium d'event), il envoie :

> 🏆 @rxs (**rxs**) Félicitations ! Vous avez remporté **2 000 Coins** sur **Black'ART** !

La mention est une vraie mention `<@ID_DISCORD>` qui notifie le gagnant (`allowed_mentions` limité au gagnant : jamais de @everyone). Sans Discord lié, le pseudo est affiché. L'URL du webhook reste sur le serveur : elle n'est jamais renvoyée au navigateur, même au staff. Les envois passent par une file d'attente qui respecte les limites de Discord (429) et réessaie en cas d'erreur.

## Côté joueurs

Connexion par email + code → rejoindre une party avec un code → gagner des coins aux events → classement (basé sur les coins *gagnés*, dépenser dans les lots ne fait pas descendre) → échanger des coins contre des lots.

## Mise en ligne

- Mets le site derrière **HTTPS** (Caddy, Nginx, ou un hébergeur type Railway/Render/VPS).
- Derrière un proxy HTTPS, mets `TRUST_PROXY=1` et `COOKIE_SECURE=1` dans `.env`.
- Les données sont dans `data/db.json` : **sauvegarde ce fichier régulièrement** (et garde le dossier `data/` sur un disque persistant chez l'hébergeur).
- Ne mets jamais `DEV_SHOW_CODE=1` en production (il affiche le code de connexion dans la réponse).

## Fichiers

- `server.js` — serveur et règles (staff, coins, codes, lots)
- `lib/games.js` — moteur des mini-jeux · `lib/words.js` — thèmes et mots · `lib/discord.js` — OAuth2 et webhook
- `public/` — le site (`index.html`, `style.css`, `app.js`, `logo.png`)
- `data/db.json` — créé automatiquement
