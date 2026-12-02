'use strict';
/**
 * Thèmes des mini-jeux.
 * - ART : mots à dessiner pour Black'ART (le thème « Univers Naruto » a été retiré volontairement).
 * - UC  : paires de mots pour Undercover [mot A, mot B] (au lancement, l'un des deux est tiré au sort pour les civils).
 */
const THEMES = [
  {
    key: 'mangas', label: 'Mangas & animés',
    art: ['Pokéball', 'Chapeau de paille', 'Dragon Ball', 'Kamehameha', 'Totoro', 'Pikachu', 'Luffy', 'Goku', 'Death Note', 'Titan', 'Bol de ramen', 'Katana', 'Samouraï', 'Robot géant', 'Onigiri', 'Démon', 'Super Saiyan', 'Fruit du démon', 'Mecha', 'Cosplay', 'Bateau pirate', 'Dragon chinois', 'Lanterne japonaise', 'Masque de renard', 'Fleur de cerisier'],
    uc: [['One Piece', 'Dragon Ball'], ['Pikachu', 'Rondoudou'], ['Manga', 'Webtoon'], ['Shōnen', 'Shōjo'], ['Goku', 'Vegeta'], ['Luffy', 'Zoro'], ['Death Note', 'Code Geass'], ["L'Attaque des Titans", 'Demon Slayer'], ['Ramen', 'Udon'], ['Cosplay', 'Déguisement'], ['Anime', 'Dessin animé'], ['Sabre', 'Katana']]
  },
  {
    key: 'jeux', label: 'Jeux vidéo',
    art: ['Manette', 'Joystick', 'Champignon magique', 'Creeper', 'Pac-Man', 'Tetris', 'Épée', 'Bouclier', 'Potion', 'Coffre au trésor', 'Boss final', 'Casque gaming', 'Console', 'Borne d’arcade', 'Pièce d’or', 'Fantôme', 'Dragon', 'Château', 'Cœur de vie', 'Game Over', 'Zombie', 'Pistolet laser', 'Kart', 'Pioche', 'Clavier'],
    uc: [['Minecraft', 'Roblox'], ['Fortnite', 'Apex Legends'], ['PlayStation', 'Xbox'], ['Mario', 'Luigi'], ['Manette', 'Joystick'], ['GTA', 'Red Dead Redemption'], ['League of Legends', 'Dota'], ['Call of Duty', 'Battlefield'], ['Nintendo Switch', 'Game Boy'], ['Pac-Man', 'Tetris'], ['Boss', 'Mini-boss'], ['Sauvegarde', 'Checkpoint']]
  },
  {
    key: 'twitch', label: 'Twitch & stream',
    art: ['Webcam', 'Micro', 'Casque audio', 'Chat en direct', 'Emote', 'Bouton Live', 'Abonnement', 'Raid', 'Clip', 'Bouton REC', 'Fond vert', 'Donation', 'Streamer', 'Modérateur', 'Bannière', 'Écran', 'Ring light', 'Fauteuil gaming', 'Notification', 'Cloche', 'Cœur violet', 'Trophée', 'Câble', 'Clavier RGB', 'Setup de stream'],
    uc: [['Twitch', 'YouTube'], ['Streamer', 'Youtubeur'], ['Abonné', 'Follower'], ['Raid', 'Host'], ['Clip', 'Highlight'], ['Modérateur', 'VIP'], ['Donation', 'Bits'], ['Micro', 'Casque'], ['Webcam', 'Caméra'], ['Live', 'Rediffusion'], ['Emote', 'Emoji'], ['TikTok', 'Instagram']]
  },
  {
    key: 'animaux', label: 'Animaux',
    art: ['Girafe', 'Éléphant', 'Pingouin', 'Dauphin', 'Chat', 'Chien', 'Lion', 'Serpent', 'Tortue', 'Escargot', 'Hibou', 'Pieuvre', 'Requin', 'Kangourou', 'Papillon', 'Abeille', 'Crocodile', 'Lapin', 'Panda', 'Flamant rose', 'Singe', 'Cheval', 'Grenouille', 'Licorne', 'Baleine'],
    uc: [['Chat', 'Tigre'], ['Chien', 'Loup'], ['Dauphin', 'Requin'], ['Abeille', 'Guêpe'], ['Crocodile', 'Alligator'], ['Lapin', 'Lièvre'], ['Corbeau', 'Pie'], ['Cheval', 'Âne'], ['Grenouille', 'Crapaud'], ['Pingouin', 'Manchot'], ['Papillon', 'Mite'], ['Phoque', 'Otarie']]
  },
  {
    key: 'nourriture', label: 'Nourriture',
    art: ['Pizza', 'Burger', 'Frites', 'Croissant', 'Sushi', 'Banane', 'Pastèque', 'Glace', 'Donut', 'Hot-dog', 'Tacos', 'Fromage', 'Baguette', 'Œuf au plat', 'Gâteau d’anniversaire', 'Carotte', 'Ananas', 'Popcorn', 'Spaghetti', 'Crêpe', 'Cupcake', 'Brocoli', 'Raisin', 'Bonbon', 'Tasse de café'],
    uc: [['Pizza', 'Tarte flambée'], ['Burger', 'Sandwich'], ['Croissant', 'Pain au chocolat'], ['Crêpe', 'Gaufre'], ['Sushi', 'Maki'], ['Ketchup', 'Mayonnaise'], ['Café', 'Thé'], ['Glace', 'Sorbet'], ['Tacos', 'Kebab'], ['Pâtes', 'Riz'], ['Fraise', 'Framboise'], ['Coca', 'Pepsi']]
  },
  {
    key: 'objets', label: 'Objets du quotidien',
    art: ['Parapluie', 'Lunettes', 'Brosse à dents', 'Clé', 'Lampe', 'Téléphone', 'Horloge', 'Ciseaux', 'Chaise', 'Tasse', 'Ampoule', 'Réveil', 'Sac à dos', 'Bougie', 'Télécommande', 'Cadenas', 'Fourchette', 'Miroir', 'Valise', 'Oreiller', 'Peigne', 'Casquette', 'Chaussette', 'Montre', 'Balai'],
    uc: [['Fourchette', 'Cuillère'], ['Stylo', 'Crayon'], ['Oreiller', 'Coussin'], ['Chaise', 'Tabouret'], ['Tasse', 'Verre'], ['Clé', 'Badge'], ['Montre', 'Réveil'], ['Brosse à dents', 'Dentifrice'], ['Lampe', 'Bougie'], ['Savon', 'Gel douche'], ['Sac à dos', 'Valise'], ['Téléphone', 'Tablette']]
  },
  {
    key: 'lieux', label: 'Lieux & nature',
    art: ['Volcan', 'Montagne', 'Plage', 'Île déserte', 'Arc-en-ciel', 'Cascade', 'Forêt', 'Désert', 'Cactus', 'Palmier', 'Phare', 'Château fort', 'Tour Eiffel', 'Pyramide', 'Igloo', 'Tornade', 'Lune', 'Soleil', 'Nuage', 'Éclair', 'Fleur', 'Champignon', 'Grotte', 'Pont', 'Tente de camping'],
    uc: [['Plage', 'Piscine'], ['Montagne', 'Colline'], ['Forêt', 'Jungle'], ['Lac', 'Étang'], ['Désert', 'Savane'], ['Volcan', 'Geyser'], ['Paris', 'Londres'], ['Neige', 'Grêle'], ['Mer', 'Océan'], ['Rivière', 'Fleuve'], ['Château', 'Palais'], ['Soleil', 'Lune']]
  },
  {
    key: 'sports', label: 'Sports & loisirs',
    art: ['Ballon de foot', 'Panier de basket', 'Raquette', 'Vélo', 'Skateboard', 'Planche de surf', 'Skis', 'Haltère', 'Trophée', 'Médaille', 'Piscine', 'Bowling', 'Échiquier', 'Fléchettes', 'Golf', 'Gants de boxe', 'Karaté', 'Canoë', 'Trampoline', 'Patins à glace', 'Cerf-volant', 'Canne à pêche', 'Guitare', 'Puzzle', 'Dés'],
    uc: [['Football', 'Rugby'], ['Tennis', 'Badminton'], ['Basket', 'Handball'], ['Ski', 'Snowboard'], ['Vélo', 'Trottinette'], ['Boxe', 'MMA'], ['Natation', 'Plongée'], ['Échecs', 'Dames'], ['Bowling', 'Pétanque'], ['Roller', 'Skate'], ['Surf', 'Paddle'], ['Golf', 'Mini-golf']]
  }
];

const CLASSIC = {
  key: 'classique', label: 'Classique (mélange)',
  art: THEMES.flatMap((t) => t.art),
  uc: THEMES.flatMap((t) => t.uc)
};
const ALL = [CLASSIC, ...THEMES];
const byKey = Object.fromEntries(ALL.map((t) => [t.key, t]));

module.exports = {
  themes: ALL.map((t) => ({ key: t.key, label: t.label })),
  getTheme: (key) => byKey[key] || null
};
