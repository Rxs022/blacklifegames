'use strict';
/**
 * Black Life — serveur événementiel
 * - Connexion par email + code à 6 chiffres envoyé par mail
 * - Seul STAFF_EMAIL (rxsvoltre@gmail.com) a les droits staff, vérifiés CÔTÉ SERVEUR
 * - Events, codes de party, lots (boutique), coins, classement
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

let nodemailer = null;
try { nodemailer = require('nodemailer'); } catch { /* optionnel */ }

const PORT = Number(process.env.PORT || 3000);
const STAFF_EMAIL = (process.env.STAFF_EMAIL || 'rxsvoltre@gmail.com').trim().toLowerCase();
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'db.json');
const PUB = path.join(__dirname, 'public');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';
const DEV_SHOW_CODE = process.env.DEV_SHOW_CODE === '1'; // développement uniquement
const SESSION_DAYS = 30;

/* ───────────── base de données (fichier JSON) ───────────── */
function load() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return { users: {}, events: [], codes: [], lots: [], redemptions: [], sessions: {}, logins: {}, logs: [], seq: 1 }; }
}
const db = load();
// Champs ajoutés par les mini-jeux / Discord (compatibles avec une ancienne base)
db.settings = db.settings || {};
db.gameHistory = db.gameHistory || [];
function save() {
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DATA_FILE);
  } catch (e) { console.error('Sauvegarde fichier impossible :', e.message); }
  pushSoon();
}

/* ───────────── stockage persistant (Upstash Redis, gratuit) ─────────────
 * Sur Render gratuit le disque est effacé à chaque veille / redéploiement : comptes, coins
 * et connexions (sessions) disparaîtraient. Avec UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN,
 * la base est aussi copiée là-bas (compressée) et rechargée au démarrage. */
const REMOTE_URL = (process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, '');
const REMOTE_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const REMOTE_KEY = process.env.UPSTASH_KEY || 'blacklife:db';
const REMOTE_ON = !!(REMOTE_URL && REMOTE_TOKEN);
async function remoteCmd(cmd) {
  const r = await fetch(REMOTE_URL, { method: 'POST', headers: { Authorization: 'Bearer ' + REMOTE_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify(cmd) });
  if (!r.ok) throw new Error('Upstash ' + r.status + ' ' + (await r.text()).slice(0, 150));
  return (await r.json()).result;
}
async function pushRemote() {
  if (!REMOTE_ON) return;
  try {
    const packed = zlib.gzipSync(JSON.stringify(db)).toString('base64');
    if (packed.length > 900e3) console.error('⚠ Base proche de la limite Upstash (' + Math.round(packed.length / 1024) + ' Ko).');
    await remoteCmd(['SET', REMOTE_KEY, packed]);
  } catch (e) { console.error('Sauvegarde distante impossible :', e.message); }
}
let pushTimer = null;
function pushSoon() {
  if (!REMOTE_ON || pushTimer) return;
  pushTimer = setTimeout(() => { pushTimer = null; pushRemote(); }, 1500);
}
async function restoreRemote() {
  if (!REMOTE_ON) return;
  try {
    const packed = await remoteCmd(['GET', REMOTE_KEY]);
    if (!packed) { console.log('Stockage distant : vide, première sauvegarde au premier changement.'); return; }
    const data = JSON.parse(zlib.gunzipSync(Buffer.from(packed, 'base64')).toString('utf8'));
    for (const k of Object.keys(db)) delete db[k];
    Object.assign(db, data);
    db.users = db.users || {}; db.events = db.events || []; db.codes = db.codes || []; db.lots = db.lots || [];
    db.redemptions = db.redemptions || []; db.sessions = db.sessions || {}; db.logins = db.logins || {};
    db.logs = db.logs || []; db.seq = db.seq || 1; db.settings = db.settings || {}; db.gameHistory = db.gameHistory || [];
    console.log('Stockage distant : base restaurée (' + Object.keys(db.users).length + ' joueur(s)).');
  } catch (e) { console.error('Restauration distante impossible :', e.message); }
}
async function flushAndExit() { if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; } await pushRemote(); process.exit(0); }
process.on('SIGTERM', flushAndExit);
process.on('SIGINT', flushAndExit);
const nid = () => String(db.seq++);
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const now = () => Date.now();
function log(by, action, detail) {
  db.logs.push({ at: now(), by, action, detail });
  if (db.logs.length > 500) db.logs.splice(0, db.logs.length - 500);
}

/* ───────────── utilitaires ───────────── */
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (m, s = 400) => { throw new HttpError(s, m); };
const isStaffEmail = (e) => String(e || '').toLowerCase() === STAFF_EMAIL;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const PSEUDO_RE = /^[\p{L}\p{N}_ .-]{3,20}$/u;
const int = (v, min, max, name) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) bad(`${name} invalide (${min} à ${max}).`);
  return n;
};
const text = (v, min, max, name) => {
  const s = String(v ?? '').trim();
  if (s.length < min || s.length > max) bad(`${name} : ${min} à ${max} caractères.`);
  return s;
};
function clientIp(req) {
  if (TRUST_PROXY && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return req.socket.remoteAddress || '?';
}
const hits = new Map();
function rateLimit(key, max, windowMs) {
  const t = now(); const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
  if (arr.length >= max) bad('Trop de tentatives, réessaie plus tard.', 429);
  arr.push(t); hits.set(key, arr);
}
setInterval(() => { const t = now(); for (const [k, a] of hits) if (!a.some((x) => t - x < 3600e3)) hits.delete(k); }, 600e3).unref();

/* ───────────── email ───────────── */
let transporter = null;
if (nodemailer && process.env.SMTP_HOST) {
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === '1',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined
  });
}
async function sendCode(email, code) {
  // Le compte staff : le code est TOUJOURS écrit dans la console (logs Render), quoi qu'il arrive avec l'email.
  if (isStaffEmail(email)) console.log(`[CODE STAFF] Code de connexion pour ${email} : ${code}`);
  // Brevo par API HTTPS (fonctionne sur Render gratuit, où le SMTP est bloqué)
  if (process.env.BREVO_API_KEY && process.env.BREVO_SENDER) {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: process.env.BREVO_SENDER_NAME || 'Black Life', email: process.env.BREVO_SENDER },
        to: [{ email }],
        subject: 'Black Life — ton code de connexion',
        textContent: `Ton code de connexion Black Life : ${code}\nIl expire dans 10 minutes. Si ce n'est pas toi, ignore ce message.`
      })
    });
    if (!r.ok) throw new Error('Brevo ' + r.status + ' ' + (await r.text()).slice(0, 200));
    return;
  }
  if (!transporter) { console.log(`[DEV] Code de connexion pour ${email} : ${code}`); return; }
  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: email,
    subject: 'Black Life — ton code de connexion',
    text: `Ton code de connexion Black Life : ${code}\nIl expire dans 10 minutes. Si ce n'est pas toi, ignore ce message.`
  });
}

/* ───────────── sessions ───────────── */
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('='); if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function sessionUser(req) {
  const tok = parseCookies(req).bl_session; if (!tok) return null;
  const s = db.sessions[sha(tok)];
  if (!s || s.exp < now()) return null;
  return db.users[s.email] || null;
}
function cookieStr(req, name, value, maxAgeSec) {
  const secure = COOKIE_SECURE || req.headers['x-forwarded-proto'] === 'https';
  return `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}
function setSessionCookie(req, res, token, maxAgeSec) {
  res.setHeader('Set-Cookie', cookieStr(req, 'bl_session', token, maxAgeSec));
}
function createSession(req, res, email, extraCookies = []) {
  const token = crypto.randomBytes(32).toString('hex');
  db.sessions[sha(token)] = { email, exp: now() + SESSION_DAYS * 86400e3 };
  // ménage des sessions expirées
  for (const [k, s] of Object.entries(db.sessions)) if (s.exp < now()) delete db.sessions[k];
  save();
  res.setHeader('Set-Cookie', [...extraCookies, cookieStr(req, 'bl_session', token, SESSION_DAYS * 86400)]);
}
function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

/* ───────────── logique métier ───────────── */
const pubDiscord = (d) => d ? { id: d.id, username: d.username, globalName: d.globalName || null, avatar: d.avatar ? `https://cdn.discordapp.com/avatars/${d.id}/${d.avatar}.png?size=64` : null, linkedAt: d.linkedAt } : null;
const pubUser = (u) => u && ({ email: u.email, pseudo: u.pseudo, coins: u.coins, earned: u.earned, staff: isStaffEmail(u.email), guest: !!u.guest, discord: pubDiscord(u.discord), gamesPlayed: u.gamesPlayed || 0, gamesWon: u.gamesWon || 0 });
function addCoins(u, amount, by, reason) {
  const before = u.coins;
  u.coins = Math.max(0, u.coins + amount);
  const delta = u.coins - before;
  if (delta > 0) u.earned += delta;
  log(by, 'coins', `${u.pseudo} (${u.email}) ${delta >= 0 ? '+' : ''}${delta} — ${reason || ''}`);
  return delta;
}
function findUser(q) {
  const s = String(q || '').trim().toLowerCase(); if (!s) return null;
  return db.users[s] || Object.values(db.users).find((u) => u.pseudo.toLowerCase() === s) || null;
}
function getEvent(id) { return db.events.find((e) => e.id === id) || bad('Event introuvable.', 404); }
function pubEvent(e, me) {
  return {
    id: e.id, title: e.title, description: e.description, startsAt: e.startsAt, status: e.status, rewards: e.rewards,
    count: e.participants.length, players: e.participants.slice(0, 50).map((p) => p.pseudo),
    joined: !!(me && e.participants.some((p) => p.email === me.email)), podium: e.podium || null
  };
}
function sortEvents(list) {
  const rank = { live: 0, planned: 1, ended: 2 };
  return list.sort((a, b) => rank[a.status] - rank[b.status] || (a.status === 'ended' ? (b.endedAt || 0) - (a.endedAt || 0) : new Date(a.startsAt || 0) - new Date(b.startsAt || 0)));
}
function state(me) {
  const ranked = Object.values(db.users).filter((u) => u.earned > 0).sort((a, b) => b.earned - a.earned || a.createdAt - b.createdAt);
  const myRank = me ? ranked.findIndex((u) => u.email === me.email) + 1 : 0;
  return {
    me: pubUser(me),
    events: sortEvents(db.events.slice()).filter((e) => e.status !== 'ended' || db.events.filter((x) => x.status === 'ended').sort((a, b) => b.endedAt - a.endedAt).slice(0, 6).includes(e)).map((e) => pubEvent(e, me)),
    leaderboard: ranked.slice(0, 50).map((u, i) => ({ rank: i + 1, pseudo: u.pseudo, earned: u.earned, coins: u.coins, me: !!(me && u.email === me.email) })),
    myRank,
    lots: db.lots.filter((l) => l.active).map((l) => ({ id: l.id, name: l.name, description: l.description, cost: l.cost, stock: l.stock })),
    myRedemptions: me ? db.redemptions.filter((r) => r.email === me.email).slice(-20).reverse().map((r) => ({ id: r.id, lotName: r.lotName, cost: r.cost, status: r.status, createdAt: r.createdAt })) : [],
    discordEnabled: discord.oauthEnabled,
    recentWins: db.gameHistory.slice(-8).reverse().map((h) => ({ title: h.title, endedAt: h.endedAt, winners: h.winners.map((w) => ({ pseudo: w.pseudo, amount: w.amount })) }))
  };
}
function staffState() {
  return {
    events: sortEvents(db.events.slice()).map((e) => ({ ...e, count: e.participants.length })),
    codes: db.codes.slice().reverse().slice(0, 200),
    lots: db.lots,
    redemptions: db.redemptions.slice().reverse().slice(0, 200),
    users: Object.values(db.users).sort((a, b) => b.earned - a.earned).slice(0, 300).map((u) => ({ email: u.email, pseudo: u.pseudo, coins: u.coins, earned: u.earned, discord: u.discord ? u.discord.username : null })),
    logs: db.logs.slice(-80).reverse(),
    // Jamais l'URL du webhook : seulement son état.
    settings: { webhook: discord.publicWebhook(), discordOAuth: discord.oauthEnabled, redirectUri: discord.redirectUri || null },
    gameHistory: db.gameHistory.slice(-60).reverse(),
    themes: games.themes, ucSizes: games.ucSizes
  };
}
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const genCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');

/* ───────────── Discord + mini-jeux ───────────── */
const discord = require('./lib/discord')({ db, save, log });
const streams = new Set(); // connexions temps réel (Server-Sent Events)
function pushGames() {
  for (const c of streams) {
    const u = c.email ? db.users[c.email] : null;
    try { c.res.write(`event: games\ndata: ${JSON.stringify(games.stateFor(u, !!(u && isStaffEmail(u.email))))}\n\n`); } catch { /* fermé */ }
  }
}
const games = require('./lib/games')({ db, save, addCoins, log, bad, now, notifyWin: (w) => discord.notifyWin(w), onChange: pushGames });
const oauthStates = new Map(); // state -> { exp }
setInterval(() => { const t = now(); for (const [k, v] of oauthStates) if (v.exp < t) oauthStates.delete(k); }, 300e3).unref();

/* ───────────── routes ───────────── */
const routes = [];
function route(method, pattern, fn, staff = false, opts = {}) {
  routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn, staff, maxBody: opts.maxBody || 65536 });
}

// — authentification —
route('POST', '/api/auth/request', async ({ req, body }) => {
  const email = String(body.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) bad('Email invalide.');
  rateLimit('ip:' + clientIp(req), 10, 3600e3);
  rateLimit('mail:' + email, 3, 600e3);
  const code = String(crypto.randomInt(100000, 1000000));
  db.logins[email] = { hash: sha(code), exp: now() + 10 * 60e3, tries: 0 };
  save();
  try { await sendCode(email, code); } catch (e) { console.error('Envoi email impossible :', e.message); if (isStaffEmail(email)) return { ok: true }; bad("Impossible d'envoyer l'email pour le moment.", 502); }
  return DEV_SHOW_CODE ? { ok: true, devCode: code } : { ok: true };
});
route('POST', '/api/auth/verify', ({ req, res, body }) => {
  const email = String(body.email || '').trim().toLowerCase();
  const code = String(body.code || '').trim();
  rateLimit('v:' + clientIp(req), 30, 3600e3);
  const l = db.logins[email];
  if (!l || l.exp < now()) bad('Code expiré, demande-en un nouveau.');
  if (l.tries >= 5) { delete db.logins[email]; save(); bad('Trop d’essais, demande un nouveau code.', 429); }
  l.tries++;
  const a = Buffer.from(sha(code)), b = Buffer.from(l.hash);
  if (!crypto.timingSafeEqual(a, b)) { save(); bad('Code incorrect.'); }
  delete db.logins[email];
  let u = db.users[email];
  if (!u) {
    const pseudo = String(body.pseudo || '').trim();
    if (!PSEUDO_RE.test(pseudo)) { save(); bad('Première connexion : choisis un pseudo (3 à 20 caractères).'); }
    if (Object.values(db.users).some((x) => x.pseudo.toLowerCase() === pseudo.toLowerCase())) { save(); bad('Ce pseudo est déjà pris.'); }
    u = db.users[email] = { email, pseudo, coins: 0, earned: 0, createdAt: now() };
    log(email, 'inscription', pseudo);
  }
  createSession(req, res, email);
  return { ok: true, me: pubUser(u) };
});
route('POST', '/api/auth/guest', ({ req, res, body }) => {
  rateLimit('guest:' + clientIp(req), 20, 3600e3);
  const pseudo = String(body.pseudo || '').trim();
  if (!PSEUDO_RE.test(pseudo)) bad('Pseudo invalide (3 à 20 caractères : lettres, chiffres, _ . -).');
  if (Object.values(db.users).some((x) => x.pseudo.toLowerCase() === pseudo.toLowerCase())) bad('Ce pseudo est déjà pris.');
  let email; do { email = `guest-${crypto.randomBytes(6).toString('hex')}@invite.local`; } while (db.users[email]);
  const u = db.users[email] = { email, pseudo, coins: 0, earned: 0, createdAt: now(), guest: true };
  log(email, 'inscription invité', pseudo);
  createSession(req, res, email);
  return { ok: true, me: pubUser(u) };
});
route('POST', '/api/auth/logout', ({ req, res }) => {
  const tok = parseCookies(req).bl_session;
  if (tok) { delete db.sessions[sha(tok)]; save(); }
  setSessionCookie(req, res, '', 0);
  return { ok: true };
});

// — joueurs —
route('GET', '/api/state', ({ user }) => state(user));
route('POST', '/api/me/pseudo', ({ user, body }) => {
  if (!user) bad('Connecte-toi.', 401);
  const pseudo = String(body.pseudo || '').trim();
  if (!PSEUDO_RE.test(pseudo)) bad('Pseudo invalide (3 à 20 caractères).');
  if (Object.values(db.users).some((x) => x.email !== user.email && x.pseudo.toLowerCase() === pseudo.toLowerCase())) bad('Ce pseudo est déjà pris.');
  user.pseudo = pseudo;
  db.events.forEach((e) => e.participants.forEach((p) => { if (p.email === user.email) p.pseudo = pseudo; }));
  save(); return { ok: true, me: pubUser(user) };
});
route('POST', '/api/party/join', ({ user, body }) => {
  if (!user) bad('Connecte-toi pour rejoindre une party.', 401);
  rateLimit('join:' + user.email, 20, 600e3);
  const code = String(body.code || '').trim().toUpperCase();
  const c = db.codes.find((x) => x.code === code);
  if (!c || !c.active) bad('Code invalide.');
  const e = getEvent(c.eventId);
  if (e.status === 'ended') bad('Cet event est terminé.');
  if (e.participants.some((p) => p.email === user.email)) bad('Tu participes déjà à cet event.');
  if (c.maxUses > 0 && c.uses >= c.maxUses) bad('Ce code a atteint sa limite d’utilisations.');
  c.uses++;
  e.participants.push({ email: user.email, pseudo: user.pseudo, joinedAt: now(), code });
  save();
  return { ok: true, event: pubEvent(e, user) };
});
route('POST', '/api/lots/redeem', ({ user, body }) => {
  if (!user) bad('Connecte-toi.', 401);
  const l = db.lots.find((x) => x.id === String(body.lotId)); if (!l || !l.active) bad('Lot introuvable.', 404);
  if (l.stock === 0) bad('Ce lot est épuisé.');
  if (user.coins < l.cost) bad('Pas assez de coins.');
  user.coins -= l.cost;
  if (l.stock > 0) l.stock--;
  const r = { id: nid(), email: user.email, pseudo: user.pseudo, lotId: l.id, lotName: l.name, cost: l.cost, status: 'pending', createdAt: now() };
  db.redemptions.push(r);
  log(user.email, 'échange', `${user.pseudo} a pris « ${l.name} » (-${l.cost})`);
  save(); return { ok: true, me: pubUser(user) };
});

// — staff (vérifié côté serveur : seul STAFF_EMAIL passe) —
route('GET', '/api/staff/state', () => staffState(), true);

route('POST', '/api/staff/events', ({ user, body }) => {
  const title = text(body.title, 3, 80, 'Titre');
  const description = String(body.description || '').trim().slice(0, 600);
  let startsAt = null;
  if (body.startsAt) { const d = new Date(body.startsAt); if (isNaN(d)) bad('Date invalide.'); startsAt = d.toISOString(); }
  const rewards = [1, 2, 3].map((i) => int(body['reward' + i] ?? 0, 0, 1000000, 'Récompense ' + i));
  const e = { id: nid(), title, description, startsAt, status: 'planned', rewards, participants: [], podium: null, podiumDone: false, createdAt: now() };
  db.events.push(e); log(user.email, 'event créé', title); save();
  return { ok: true, id: e.id };
}, true);
route('POST', '/api/staff/events/:id/start', ({ user, params }) => {
  const e = getEvent(params.id); if (e.status !== 'planned') bad('Cet event ne peut pas être lancé.');
  e.status = 'live'; e.startedAt = now(); log(user.email, 'event lancé', e.title); save(); return { ok: true };
}, true);
route('POST', '/api/staff/events/:id/stop', ({ user, params }) => {
  const e = getEvent(params.id); if (e.status !== 'live') bad('Cet event n’est pas en direct.');
  e.status = 'ended'; e.endedAt = now(); log(user.email, 'event arrêté', e.title); save(); return { ok: true };
}, true);
route('POST', '/api/staff/events/:id/podium', ({ user, params, body }) => {
  const e = getEvent(params.id);
  if (e.podiumDone) bad('Le podium a déjà été validé.');
  if (e.status === 'planned') bad('Lance l’event avant de valider le podium.');
  const emails = (Array.isArray(body.emails) ? body.emails : []).map((x) => String(x || '').toLowerCase()).filter(Boolean).slice(0, 3);
  if (!emails.length) bad('Choisis au moins un gagnant.');
  if (new Set(emails).size !== emails.length) bad('Un joueur ne peut pas être à deux places.');
  const winners = emails.map((em) => { if (!e.participants.some((p) => p.email === em)) bad('Un gagnant ne participe pas à cet event.'); return db.users[em]; });
  e.podium = [];
  winners.forEach((u, i) => { const r = e.rewards[i] || 0; if (r > 0) addCoins(u, r, user.email, `podium #${i + 1} — ${e.title}`); e.podium.push({ pseudo: u.pseudo, coins: r }); });
  e.podiumDone = true; if (e.status === 'live') { e.status = 'ended'; e.endedAt = now(); }
  log(user.email, 'podium validé', e.title); save();
  winners.forEach((u, i) => { const r = e.rewards[i] || 0; if (r > 0) discord.notifyWin({ discordId: u.discord && u.discord.id, pseudo: u.pseudo, amount: r, game: e.title }); });
  return { ok: true };
}, true);
route('POST', '/api/staff/events/:id/delete', ({ user, params }) => {
  const e = getEvent(params.id);
  db.events = db.events.filter((x) => x.id !== e.id); db.codes = db.codes.filter((c) => c.eventId !== e.id);
  log(user.email, 'event supprimé', e.title); save(); return { ok: true };
}, true);

route('POST', '/api/staff/codes', ({ user, body }) => {
  const e = getEvent(String(body.eventId));
  if (e.status === 'ended') bad('Cet event est terminé.');
  const maxUses = int(body.maxUses ?? 0, 0, 100000, 'Limite');
  let code = String(body.code || '').trim().toUpperCase();
  if (code) { if (!/^[A-Z0-9]{4,12}$/.test(code)) bad('Code personnalisé : 4 à 12 lettres/chiffres.'); }
  else do { code = genCode(); } while (db.codes.some((c) => c.code === code));
  if (db.codes.some((c) => c.code === code)) bad('Ce code existe déjà.');
  db.codes.push({ code, eventId: e.id, eventTitle: e.title, maxUses, uses: 0, active: true, createdAt: now() });
  log(user.email, 'code créé', `${code} → ${e.title}`); save(); return { ok: true, code };
}, true);
route('POST', '/api/staff/codes/:code/toggle', ({ user, params }) => {
  const c = db.codes.find((x) => x.code === params.code) || bad('Code introuvable.', 404);
  c.active = !c.active; log(user.email, c.active ? 'code réactivé' : 'code révoqué', c.code); save(); return { ok: true };
}, true);

route('POST', '/api/staff/lots', ({ user, body }) => {
  const l = { id: nid(), name: text(body.name, 2, 60, 'Nom'), description: String(body.description || '').trim().slice(0, 300), cost: int(body.cost, 0, 10000000, 'Prix'), stock: int(body.stock ?? -1, -1, 100000, 'Stock'), active: true };
  db.lots.push(l); log(user.email, 'lot créé', l.name); save(); return { ok: true };
}, true);
route('POST', '/api/staff/lots/:id/update', ({ user, params, body }) => {
  const l = db.lots.find((x) => x.id === params.id) || bad('Lot introuvable.', 404);
  l.name = text(body.name, 2, 60, 'Nom'); l.description = String(body.description || '').trim().slice(0, 300);
  l.cost = int(body.cost, 0, 10000000, 'Prix'); l.stock = int(body.stock, -1, 100000, 'Stock'); l.active = body.active === true || body.active === 'on' || body.active === 'true';
  log(user.email, 'lot modifié', l.name); save(); return { ok: true };
}, true);
route('POST', '/api/staff/lots/:id/delete', ({ user, params }) => {
  const l = db.lots.find((x) => x.id === params.id) || bad('Lot introuvable.', 404);
  db.lots = db.lots.filter((x) => x.id !== l.id); log(user.email, 'lot supprimé', l.name); save(); return { ok: true };
}, true);
route('POST', '/api/staff/redemptions/:id/deliver', ({ user, params }) => {
  const r = db.redemptions.find((x) => x.id === params.id) || bad('Commande introuvable.', 404);
  if (r.status !== 'pending') bad('Commande déjà traitée.');
  r.status = 'delivered'; log(user.email, 'lot livré', `${r.lotName} → ${r.pseudo}`); save(); return { ok: true };
}, true);
route('POST', '/api/staff/redemptions/:id/refund', ({ user, params }) => {
  const r = db.redemptions.find((x) => x.id === params.id) || bad('Commande introuvable.', 404);
  if (r.status !== 'pending') bad('Commande déjà traitée.');
  const u = db.users[r.email]; if (u) u.coins += r.cost;
  const l = db.lots.find((x) => x.id === r.lotId); if (l && l.stock >= 0) l.stock++;
  r.status = 'refunded'; log(user.email, 'commande remboursée', `${r.lotName} → ${r.pseudo}`); save(); return { ok: true };
}, true);

route('POST', '/api/staff/coins', ({ user, body }) => {
  const u = findUser(body.user) || bad('Joueur introuvable.', 404);
  const amount = int(body.amount, -10000000, 10000000, 'Montant');
  if (amount === 0) bad('Montant nul.');
  const d = addCoins(u, amount, user.email, text(body.reason || 'ajustement staff', 1, 120, 'Raison'));
  save(); return { ok: true, delta: d };
}, true);

route('POST', '/api/staff/coins/reset', ({ user, body }) => {
  if (String(body.confirm || '').trim().toUpperCase() !== 'RESET') bad('Tape RESET pour confirmer.');
  const all = body.ranking === true || body.ranking === 'on' || body.ranking === '1';
  let n = 0;
  for (const u of Object.values(db.users)) {
    if (u.coins > 0 || (all && u.earned > 0)) n++;
    u.coins = 0;
    if (all) u.earned = 0;
  }
  log(user.email, 'coins réinitialisés', `${n} joueur(s) remis à 0${all ? ' (classement inclus)' : ''}`);
  save(); return { ok: true, count: n, ranking: all };
}, true);

// — Discord OAuth2 : lier un compte / se connecter avec Discord (le compte est créé s'il n'existe pas) —
route('GET', '/api/discord/login', ({ req, res }) => {
  if (!discord.oauthEnabled) return redirect(res, '/?discord=disabled');
  rateLimit('oauth:' + clientIp(req), 20, 600e3);
  const state = crypto.randomBytes(24).toString('hex');
  oauthStates.set(state, { exp: now() + 10 * 60e3 });
  // Le state est aussi posé en cookie : il lie le retour de Discord à CE navigateur (anti-CSRF).
  res.setHeader('Set-Cookie', cookieStr(req, 'bl_oauth', state, 600));
  return redirect(res, discord.authorizeUrl(state));
});
route('GET', '/api/discord/callback', async ({ req, res, user, url }) => {
  const clear = cookieStr(req, 'bl_oauth', '', 0);
  const fail = (code) => { res.setHeader('Set-Cookie', clear); return redirect(res, '/?discord=' + code); };
  if (!discord.oauthEnabled) return fail('disabled');
  const state = String(url.searchParams.get('state') || '');
  const code = String(url.searchParams.get('code') || '');
  const st = oauthStates.get(state);
  if (!state || !st || st.exp < now() || parseCookies(req).bl_oauth !== state) return fail('state');
  oauthStates.delete(state);
  if (!code) return fail('cancel');
  let prof;
  try { prof = await discord.exchange(code); } catch (e) { console.error('OAuth Discord :', e.message); return fail('error'); }
  const owner = Object.values(db.users).find((u) => u.discord && u.discord.id === prof.id);
  if (user) {
    if (owner && owner.email !== user.email) return fail('taken');
    user.discord = { ...prof, linkedAt: (user.discord && user.discord.id === prof.id && user.discord.linkedAt) || now() };
    log(user.email, 'discord lié', `${user.pseudo} ↔ ${prof.username} (${prof.id})`);
    save(); res.setHeader('Set-Cookie', clear); return redirect(res, '/?discord=linked');
  }
  if (!owner) {
    // Aucun compte lié à ce Discord : on en crée un automatiquement à partir du profil Discord.
    let base = String(prof.globalName || prof.username || '').normalize('NFKC').replace(/[^\p{L}\p{N}_ .-]/gu, '').trim().slice(0, 20);
    if (base.length < 3) base = ('Joueur' + base).slice(0, 20);
    let pseudo = base, n = 1;
    while (Object.values(db.users).some((x) => x.pseudo.toLowerCase() === pseudo.toLowerCase())) {
      n++; pseudo = base.slice(0, 20 - String(n).length) + n;
    }
    const email = `discord-${prof.id}@discord.local`;
    db.users[email] = { email, pseudo, coins: 0, earned: 0, createdAt: now(), discord: { ...prof, linkedAt: now() } };
    log(email, 'inscription Discord', `${pseudo} (${prof.id})`);
    createSession(req, res, email, [clear]);
    return redirect(res, '/?discord=login');
  }
  owner.discord = { ...owner.discord, ...prof };
  createSession(req, res, owner.email, [clear]);
  log(owner.email, 'connexion Discord', owner.pseudo); save();
  return redirect(res, '/?discord=login');
});
route('POST', '/api/discord/unlink', ({ user }) => {
  if (!user) bad('Connecte-toi.', 401);
  if (!user.discord) bad('Aucun compte Discord lié.');
  log(user.email, 'discord délié', `${user.pseudo} ↮ ${user.discord.username}`);
  delete user.discord; save();
  return { ok: true, me: pubUser(user) };
});

// — mini-jeux : joueurs —
route('GET', '/api/games', ({ user }) => games.stateFor(user, !!(user && isStaffEmail(user.email))));
route('POST', '/api/games/:id/join', ({ user, params }) => {
  if (!user) bad('Connecte-toi pour jouer.', 401);
  rateLimit('gj:' + user.email, 30, 60e3);
  games.join(params.id, user); return { ok: true };
});
route('POST', '/api/games/:id/leave', ({ user, params }) => {
  if (!user) bad('Connecte-toi.', 401);
  games.leave(params.id, user); return { ok: true };
});
route('POST', '/api/games/:id/action', ({ user, params, body }) => {
  if (!user) bad('Connecte-toi.', 401);
  rateLimit('ga:' + user.email, 240, 60e3);
  games.action(params.id, user, String(body.act || ''), body); return { ok: true };
}, false, { maxBody: 700 * 1024 });
route('GET', '/api/games/:id/drawing/:round/:idx', ({ user, params, res }) => {
  if (!user) bad('Connecte-toi.', 401);
  const d = games.drawing(params.id, params.round, params.idx, user, isStaffEmail(user.email));
  res.writeHead(200, { 'Content-Type': d.mime, 'Cache-Control': 'private, max-age=3600', 'Content-Length': d.buf.length });
  res.end(d.buf);
});

// — mini-jeux : staff —
route('POST', '/api/staff/games', ({ user, body }) => {
  const g = games.create(String(body.type || ''), body, user); return { ok: true, id: g.id };
}, true);
route('POST', '/api/staff/games/:id/:act', ({ user, params, body }) => {
  games.staffAction(params.id, user, params.act, body); return { ok: true };
}, true);

// — paramètres staff : webhook Discord (l'URL n'est jamais renvoyée au client) —
route('POST', '/api/staff/settings/webhook', async ({ user, body }) => {
  const url = String(body.url || '').trim();
  if (!url) { discord.clearWebhook(); log(user.email, 'webhook supprimé', ''); save(); return { ok: true, webhook: discord.publicWebhook() }; }
  let w;
  try { w = await discord.setWebhook(url); } catch (e) { bad(e.message, e.status || 400); }
  log(user.email, 'webhook configuré', `${w.name} (salon ${w.channelId || '?'})`); save();
  return { ok: true, webhook: w };
}, true);
route('POST', '/api/staff/settings/webhook/test', async ({ user }) => {
  if (!discord.publicWebhook().configured) bad('Aucun webhook configuré.');
  rateLimit('wht:' + user.email, 5, 60e3);
  const ok = await discord.testWebhook(user);
  if (!ok) bad('Discord n’a pas accepté le message : vérifie le webhook.', 502);
  return { ok: true };
}, true);

/* ───────────── serveur HTTP ───────────── */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp' };
function secure(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob: https://cdn.discordapp.com; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
}
function send(res, status, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(b);
}
function readBody(req, max = 65536) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > max) { reject(new HttpError(413, 'Requête trop grande.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new HttpError(400, 'JSON invalide.')); } });
    req.on('error', reject);
  });
}
function serveStatic(req, res, pathname) {
  let p = pathname === '/' ? '/index.html' : pathname;
  let file; try { file = path.normalize(path.join(PUB, decodeURIComponent(p))); } catch { res.writeHead(400); return res.end(); }
  if (!file.startsWith(PUB + path.sep) && file !== PUB) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Introuvable'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}
const server = http.createServer(async (req, res) => {
  secure(res);
  try {
    const url = new URL(req.url, 'http://x');
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
      return serveStatic(req, res, url.pathname);
    }
    // Flux temps réel des mini-jeux (Server-Sent Events)
    if (req.method === 'GET' && url.pathname === '/api/games/stream') return openStream(req, res);
    const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
    if (!r) return send(res, 404, { error: 'Introuvable.' });
    let body = {};
    if (req.method === 'POST') {
      // Protection CSRF : une requête venant d'un autre site est refusée.
      const origin = req.headers.origin;
      if (origin) { let h = ''; try { h = new URL(origin).host; } catch { /* */ } if (h !== req.headers.host && h !== req.headers['x-forwarded-host']) bad('Origine refusée.', 403); }
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) bad('Content-Type JSON requis.', 415);
      body = await readBody(req, r.maxBody);
      if (!body || typeof body !== 'object' || Array.isArray(body)) bad('JSON invalide.');
    }
    const user = sessionUser(req);
    if (user) games.touch(user.email);
    if (r.staff) {
      if (!user) bad('Connexion requise.', 401);
      if (!isStaffEmail(user.email)) bad('Accès réservé au staff.', 403);
    }
    const params = url.pathname.match(r.re).groups || {};
    const out = await r.fn({ req, res, body, user, params, url });
    if (res.headersSent || res.writableEnded) return; // redirection ou image déjà envoyée
    send(res, 200, out);
  } catch (e) {
    if (res.headersSent) { try { res.end(); } catch { /* */ } return; }
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    console.error(e); send(res, 500, { error: 'Erreur serveur.' });
  }
});
function openStream(req, res) {
  const user = sessionUser(req);
  if (streams.size > 2000) { res.writeHead(503); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  const c = { res, email: user ? user.email : null };
  streams.add(c);
  if (c.email) games.setPresence(c.email, +1);
  res.write(`event: games\ndata: ${JSON.stringify(games.stateFor(user, !!(user && isStaffEmail(user.email))))}\n\n`);
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* */ } }, 25000);
  req.on('close', () => { clearInterval(ping); streams.delete(c); if (c.email) games.setPresence(c.email, -1); });
}
restoreRemote().then(() => server.listen(PORT, () => {
  console.log(`Black Life : http://localhost:${PORT}`);
  console.log(`Stockage : ${REMOTE_ON ? 'persistant (Upstash)' : 'fichier local (effacé par Render gratuit : comptes et connexions perdus au redémarrage)'}`);
  console.log(`Staff : ${STAFF_EMAIL} | Emails : ${transporter ? 'SMTP configuré' : 'MODE DEV (les codes s’affichent dans cette console)'}`);
  console.log(`Discord OAuth2 : ${discord.oauthEnabled ? 'activé (' + discord.redirectUri + ')' : 'désactivé (DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET / DISCORD_REDIRECT_URI manquants)'} | Webhook : ${discord.publicWebhook().configured ? 'configuré' : 'non configuré'}`);
}));
