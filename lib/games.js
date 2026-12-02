'use strict';
/**
 * Moteur des mini-jeux (Black'ART, Undercover, À prendre ou à laisser).
 * Toute la logique (rôles, mots, votes, banquier, chronos, gains) tourne CÔTÉ SERVEUR :
 * le navigateur n'envoie que des intentions (« je vote pour X », « j'ouvre la boîte 4 »).
 */
const crypto = require('crypto');
const words = require('./words');

const rnd = (n) => crypto.randomInt(n);
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const NAMES = { art: "Black'ART", undercover: 'Undercover', deal: 'À prendre ou à laisser' };
const ART_T = { INTRO: 5e3, DRAW: 80e3, COLLECT: 5e3, VOTE: 30e3, REVEAL: 9e3 };
const UC_T = { REVEAL: 12e3, CLUE: 40e3, VOTE: 60e3, ELIM: 8e3, MRWHITE: 40e3 };
const UC_SIZES = [3, 4, 5, 8];
const DEAL_MULT = [0, 0.0005, 0.001, 0.0025, 0.005, 0.01, 0.02, 0.04, 0.06, 0.08, 0.1, 0.15, 0.2, 0.3, 0.5, 1];
const DEAL_ROUNDS = [5, 3, 3, 2, 1];
const DEAL_FACTORS = [0.3, 0.45, 0.6, 0.75, 0.9];
const DEAL_T = { PICK: 60e3, OPEN: 45e3, OFFER: 60e3, FINAL: 60e3 };
const LOBBY_OFFLINE_KICK = 90e3;
const ENDED_TTL = 15 * 60e3;
const MAX_IMG = 450 * 1024;

module.exports = function createGames(ctx) {
  const { db, save, addCoins, log, bad, now, notifyWin, onChange } = ctx;
  const games = new Map();
  const online = new Map();   // email -> nb de connexions temps réel
  const lastSeen = new Map(); // email -> date de dernière présence
  let seq = 1;

  /* ───────── utilitaires ───────── */
  let scheduled = false;
  function bump(g) {
    if (g) g.v = (g.v || 0) + 1;
    if (scheduled) return; scheduled = true;
    setImmediate(() => { scheduled = false; try { onChange(); } catch (e) { console.error(e); } });
  }
  const isOnline = (email) => (online.get(email) || 0) > 0 || now() - (lastSeen.get(email) || 0) < 15e3;
  function setPresence(email, delta) {
    if (!email) return;
    online.set(email, Math.max(0, (online.get(email) || 0) + delta));
    lastSeen.set(email, now());
    bump();
  }
  const get = (id) => games.get(String(id)) || bad('Partie introuvable.', 404);
  const player = (g, email) => g.players.find((p) => p.email === email);
  const active = (g) => g.players.filter((p) => !p.left);
  const isActive = (g) => g.status === 'lobby' || g.status === 'running';
  function feed(g, msg) { g.feed.push({ at: now(), msg }); if (g.feed.length > 40) g.feed.shift(); }
  function setPhase(g, phase, ms) { g.phase = phase; g.deadline = ms ? now() + ms : null; bump(g); }
  function playerGame(email) {
    for (const g of games.values()) if (isActive(g) && g.players.some((p) => p.email === email && !p.left)) return g;
    return null;
  }

  /* ───────── création / lobby ───────── */
  function create(type, o, staff) {
    if (!NAMES[type]) bad('Type de jeu inconnu.');
    if ([...games.values()].filter(isActive).length >= 6) bad('Trop de parties en cours : termine-en une avant.');
    const int = (v, min, max, name) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) bad(`${name} invalide (${min} à ${max}).`); return n; };
    const g = {
      id: String(seq++) + crypto.randomBytes(2).toString('hex'), type, title: NAMES[type], status: 'lobby', phase: 'lobby', deadline: null,
      players: [], createdAt: now(), createdBy: staff.email, requireDiscord: !!o.requireDiscord, feed: [], results: null, rewarded: false, v: 0
    };
    if (type === 'art') {
      const theme = words.getTheme(String(o.theme || 'classique')); if (!theme) bad('Thème inconnu.');
      g.maxPlayers = int(o.maxPlayers ?? 12, 2, 16, 'Joueurs max');
      g.art = { rounds: int(o.rounds, 2, 4, 'Nombre de manches'), theme: theme.key, themeLabel: theme.label, round: 0, word: null, used: [], drawings: {}, votes: {}, scores: {}, history: [] };
      g.rewards = [1, 2, 3].map((i) => int(o['reward' + i] ?? 0, 0, 1000000, 'Récompense ' + i));
    } else if (type === 'undercover') {
      const theme = words.getTheme(String(o.theme || 'classique')); if (!theme) bad('Thème inconnu.');
      const size = int(o.size, 3, 8, 'Nombre de joueurs'); if (!UC_SIZES.includes(size)) bad('Choisis 3, 4, 5 ou 8 joueurs.');
      g.maxPlayers = size;
      g.uc = { theme: theme.key, themeLabel: theme.label, autoStart: o.autoStart !== false, round: 0, roles: {}, words: {}, alive: [], order: [], turn: 0, clues: [], votes: {}, last: null, winner: null, mw: null };
      g.reward = int(o.reward ?? 0, 0, 1000000, 'Récompense');
    } else {
      g.maxPlayers = int(o.maxPlayers ?? 2, 1, 2, 'Joueurs max');
      g.deal = { jackpot: int(o.jackpot, 100, 1000000, 'Gros lot'), boards: {} };
    }
    games.set(g.id, g);
    log(staff.email, 'mini-jeu créé', `${g.title} (#${g.id})`);
    save(); bump(g);
    return g;
  }
  function join(id, u) {
    const g = get(id);
    if (g.status !== 'lobby') bad('La partie a déjà commencé.');
    if (player(g, u.email)) bad('Tu es déjà dans cette partie.');
    const other = playerGame(u.email); if (other) bad(`Tu es déjà dans une partie (${other.title}). Quitte-la d’abord.`);
    if (g.requireDiscord && !(u.discord && u.discord.id)) bad('Lie ton compte Discord (onglet Mon profil) pour rejoindre cette partie.');
    if (g.players.length >= g.maxPlayers) bad('La partie est complète.');
    g.players.push({ email: u.email, pseudo: u.pseudo, discordId: (u.discord && u.discord.id) || null, left: false, joinedAt: now() });
    lastSeen.set(u.email, now());
    feed(g, `${u.pseudo} a rejoint la partie.`);
    bump(g);
    if (g.type === 'undercover' && g.uc.autoStart && g.players.length === g.maxPlayers) start(g.id, null);
    return g;
  }
  function leave(id, u, reason) {
    const g = get(id);
    const p = player(g, u.email); if (!p || p.left) bad('Tu ne participes pas à cette partie.');
    if (g.status === 'lobby') { g.players = g.players.filter((x) => x !== p); feed(g, `${p.pseudo} a quitté le salon.`); bump(g); return; }
    if (g.status !== 'running') bad('La partie est terminée.');
    p.left = true; feed(g, `${p.pseudo} ${reason || 'a quitté la partie'}.`);
    if (g.type === 'art') artLeave(g, p);
    else if (g.type === 'undercover') ucLeave(g, p);
    else dealLeave(g, p);
    bump(g);
  }
  function start(id, staff) {
    const g = get(id);
    if (g.status !== 'lobby') bad('La partie a déjà commencé.');
    const n = g.players.length;
    if (g.type === 'art' && n < 2) bad('Il faut au moins 2 joueurs.');
    if (g.type === 'undercover' && n < 3) bad('Il faut au moins 3 joueurs.');
    if (g.type === 'deal' && n < 1) bad('Il faut au moins 1 joueur.');
    g.status = 'running'; g.startedAt = now();
    feed(g, 'La partie commence !');
    if (g.type === 'art') artNextRound(g);
    else if (g.type === 'undercover') ucStart(g);
    else dealStart(g);
    if (staff) log(staff.email, 'mini-jeu lancé', `${g.title} (#${g.id})`);
    bump(g);
  }

  /* ───────── fin de partie & gains ───────── */
  function finish(g, winners, summary) {
    if (g.rewarded) return;
    g.rewarded = true; g.status = 'ended'; g.phase = 'end'; g.deadline = null; g.endedAt = now();
    const paid = [];
    for (const w of winners) {
      const u = db.users[w.email]; if (!u) continue;
      const amount = Math.max(0, Math.floor(w.amount || 0));
      if (amount > 0) addCoins(u, amount, 'mini-jeu', `${g.title} #${g.id}${w.label ? ' — ' + w.label : ''}`);
      u.gamesWon = (u.gamesWon || 0) + 1;
      paid.push({ email: u.email, pseudo: u.pseudo, amount, label: w.label || '', discordId: (u.discord && u.discord.id) || null });
    }
    for (const p of g.players) { const u = db.users[p.email]; if (u) u.gamesPlayed = (u.gamesPlayed || 0) + 1; }
    g.results = { winners: paid.map(({ email, discordId, ...r }) => ({ ...r, discord: !!discordId })), summary: summary || '' };
    db.gameHistory.push({ id: g.id, type: g.type, title: g.title, startedAt: g.startedAt || null, endedAt: g.endedAt, players: g.players.map((p) => ({ pseudo: p.pseudo, left: p.left })), winners: paid.map(({ email, discordId, ...r }) => ({ ...r, discord: !!discordId })), summary: summary || '' });
    if (db.gameHistory.length > 300) db.gameHistory.splice(0, db.gameHistory.length - 300);
    log('système', 'mini-jeu terminé', `${g.title} #${g.id} — ${paid.length ? paid.map((w) => `${w.pseudo} +${w.amount}`).join(', ') : 'aucun gagnant'}`);
    save();
    feed(g, summary || 'Partie terminée.');
    for (const w of paid) if (w.amount > 0) notifyWin({ discordId: w.discordId, pseudo: w.pseudo, amount: w.amount, game: g.title });
    bump(g);
  }
  function abort(id, staff) {
    const g = get(id);
    if (!isActive(g)) bad('La partie est déjà terminée.');
    g.rewarded = true; g.status = 'aborted'; g.phase = 'end'; g.deadline = null; g.endedAt = now();
    g.results = { winners: [], summary: 'Partie annulée par le staff (aucun gain distribué).' };
    feed(g, 'Partie annulée par le staff.');
    log(staff.email, 'mini-jeu annulé', `${g.title} #${g.id}`); save(); bump(g);
  }

  /* ═════════════ BLACK'ART ═════════════ */
  function pickWord(g) {
    const t = words.getTheme(g.art.theme);
    let pool = t.art.filter((w) => !g.art.used.includes(w)); if (!pool.length) pool = t.art.slice();
    const w = pool[rnd(pool.length)]; g.art.used.push(w); return w;
  }
  function artNextRound(g) {
    const a = g.art;
    a.round++; a.word = pickWord(g); a.drawings[a.round] = {}; a.votes = {};
    feed(g, `Manche ${a.round}/${a.rounds} : à vos crayons !`);
    setPhase(g, 'intro', ART_T.INTRO);
  }
  const artCanVote = (g) => Object.keys(g.art.drawings[g.art.round] || {}).filter((e) => !player(g, e).left).length >= 2;
  function artAfterDraw(g) {
    if (artCanVote(g)) setPhase(g, 'vote', ART_T.VOTE);
    else { artTally(g); }
  }
  function artTally(g) {
    const a = g.art; const d = a.drawings[a.round] || {};
    const count = {};
    for (const [voter, target] of Object.entries(a.votes)) { if (d[target] && !player(g, target).left && !player(g, voter).left) count[target] = (count[target] || 0) + 1; }
    const entries = Object.keys(d).filter((e) => !player(g, e).left).map((e) => ({ email: e, pseudo: player(g, e).pseudo, votes: count[e] || 0 }));
    entries.forEach((x) => { a.scores[x.email] = (a.scores[x.email] || 0) + x.votes; });
    entries.sort((x, y) => y.votes - x.votes);
    a.history.push({ round: a.round, word: a.word, entries });
    if (entries.length && entries[0].votes > 0) feed(g, `Manche ${a.round} : ${entries.filter((x) => x.votes === entries[0].votes).map((x) => x.pseudo).join(', ')} remporte la manche (« ${a.word} »).`);
    else feed(g, `Manche ${a.round} : pas assez de dessins ou de votes.`);
    setPhase(g, 'reveal', ART_T.REVEAL);
  }
  function artRanking(g) {
    const list = g.players.filter((p) => !p.left).map((p) => ({ email: p.email, pseudo: p.pseudo, score: g.art.scores[p.email] || 0 }));
    list.sort((x, y) => y.score - x.score);
    list.forEach((x, i) => { x.place = i && list[i - 1].score === x.score ? list[i - 1].place : i + 1; });
    return list;
  }
  function artFinish(g) {
    const rank = artRanking(g);
    const winners = rank.filter((x) => x.score > 0 && x.place <= 3).map((x) => ({ email: x.email, amount: g.rewards[x.place - 1] || 0, label: `${x.place === 1 ? '1re' : x.place + 'e'} place (${x.score} vote${x.score > 1 ? 's' : ''})` }));
    const top = rank.filter((x) => x.place === 1 && x.score > 0);
    finish(g, winners, top.length ? `Victoire de ${top.map((x) => x.pseudo).join(' & ')} avec ${top[0].score} vote${top[0].score > 1 ? 's' : ''} !` : 'Aucun vote : pas de gagnant.');
  }
  function artTimeout(g) {
    const a = g.art;
    if (g.phase === 'intro') setPhase(g, 'draw', ART_T.DRAW);
    else if (g.phase === 'draw') setPhase(g, 'collect', ART_T.COLLECT);
    else if (g.phase === 'collect') artAfterDraw(g);
    else if (g.phase === 'vote') artTally(g);
    else if (g.phase === 'reveal') { if (a.round >= a.rounds) artFinish(g); else artNextRound(g); }
  }
  function artAction(g, u, act, body) {
    const a = g.art; const p = player(g, u.email);
    if (!p || p.left) bad('Tu ne participes pas à cette partie.');
    if (act === 'draw') {
      if (g.phase !== 'draw' && g.phase !== 'collect') bad('Le temps de dessin est écoulé.');
      const m = String(body.image || '').match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
      if (!m) bad('Image invalide.');
      const buf = Buffer.from(m[2], 'base64');
      if (!buf.length || buf.length > MAX_IMG) bad('Dessin trop lourd.');
      const magic = { png: [0x89, 0x50], jpeg: [0xff, 0xd8], webp: [0x52, 0x49] }[m[1]];
      if (buf[0] !== magic[0] || buf[1] !== magic[1]) bad('Image invalide.');
      a.drawings[a.round][u.email] = { buf, mime: 'image/' + m[1], at: now() };
      const all = active(g).every((x) => a.drawings[a.round][x.email]);
      if (g.phase === 'collect' && all) artAfterDraw(g);
      else bump(g);
      return;
    }
    if (act === 'done') {
      if (g.phase !== 'draw') bad('Ce n’est pas le moment.');
      if (!a.drawings[a.round][u.email]) bad('Envoie d’abord ton dessin.');
      p.done = a.round;
      if (active(g).every((x) => x.done === a.round && a.drawings[a.round][x.email])) setPhase(g, 'collect', 1500);
      else bump(g);
      return;
    }
    if (act === 'vote') {
      if (g.phase !== 'vote') bad('Le vote n’est pas ouvert.');
      const t = g.players[Number(body.target)];
      const target = t ? t.email : '';
      if (target === u.email) bad('Tu ne peux pas voter pour ton propre dessin.');
      if (!t || t.left || !a.drawings[a.round][target]) bad('Dessin introuvable.');
      a.votes[u.email] = target;
      const voters = active(g);
      if (voters.every((x) => a.votes[x.email] || (Object.keys(a.drawings[a.round]).filter((e) => e !== x.email && !player(g, e).left).length === 0))) artTally(g);
      else bump(g);
      return;
    }
    bad('Action inconnue.');
  }
  function artLeave(g) {
    // Moins de 2 joueurs : on clôture proprement avec les scores déjà acquis.
    if (active(g).length < 2) { if (g.phase === 'vote') artTally(g); artFinish(g); return; }
    const a = g.art; const d = a.drawings[a.round] || {};
    if (g.phase === 'vote') {
      if (!artCanVote(g)) { artTally(g); return; }
      if (active(g).every((x) => a.votes[x.email] || !Object.keys(d).some((e) => e !== x.email && !player(g, e).left))) artTally(g);
    } else if (g.phase === 'collect' && active(g).every((x) => d[x.email])) artAfterDraw(g);
  }
  function artDrawing(g, round, idx, u, staff) {
    const a = g.art; const r = Number(round); const i = Number(idx);
    const p = g.players[i]; if (!p) bad('Dessin introuvable.', 404);
    const isPlayer = u && player(g, u.email);
    if (!staff && !isPlayer) bad('Accès refusé.', 403);
    const hidden = r === a.round && (g.phase === 'intro' || g.phase === 'draw' || g.phase === 'collect') && !(u && u.email === p.email);
    if (hidden && g.status === 'running') bad('Pas encore visible.', 403);
    const d = a.drawings[r] && a.drawings[r][p.email]; if (!d) bad('Dessin introuvable.', 404);
    return d;
  }
  function artView(g, me, staffSees) {
    const a = g.art; const r = a.round;
    const d = a.drawings[r] || {};
    const showGallery = g.phase === 'vote' || g.phase === 'reveal' || g.phase === 'end';
    const idxOf = (email) => g.players.findIndex((p) => p.email === email);
    const last = a.history[a.history.length - 1];
    const gallery = showGallery && r ? Object.keys(d).filter((e) => !player(g, e).left).map((e) => {
      const ent = g.phase !== 'vote' && last && last.round === r ? last.entries.find((x) => x.email === e) : null;
      return { idx: idxOf(e), pseudo: player(g, e).pseudo, mine: !!(me && me.email === e), url: `/api/games/${g.id}/drawing/${r}/${idxOf(e)}?v=${d[e].at}`, votes: ent ? ent.votes : null };
    }) : [];
    if (g.phase !== 'vote') gallery.sort((x, y) => (y.votes || 0) - (x.votes || 0));
    else shuffleStable(gallery, g.id + ':' + r);
    return {
      rounds: a.rounds, round: r, theme: a.themeLabel, word: (g.status === 'lobby') ? null : a.word,
      submitted: !!(me && d[me.email]), submittedCount: Object.keys(d).length, done: !!(me && player(g, me.email) && player(g, me.email).done === r),
      gallery, myVote: me && a.votes[me.email] ? idxOf(a.votes[me.email]) : null, votedCount: Object.keys(a.votes).length,
      ranking: artRanking(g).map(({ email, ...x }) => ({ ...x, me: !!(me && me.email === email) })),
      history: a.history.map((h) => ({ round: h.round, word: h.word, top: h.entries.filter((x) => x.votes && x.votes === h.entries[0].votes).map((x) => x.pseudo) })),
      rewards: g.rewards
    };
  }
  function shuffleStable(arr, seed) {
    const h = (s) => crypto.createHash('md5').update(seed + s).digest('hex');
    arr.sort((x, y) => (h(x.idx) < h(y.idx) ? -1 : 1));
  }

  /* ═════════════ UNDERCOVER ═════════════ */
  function ucStart(g) {
    const u = g.uc; const t = words.getTheme(u.theme);
    const pair = t.uc[rnd(t.uc.length)].slice(); if (rnd(2)) pair.reverse();
    u.words = { civil: pair[0], undercover: pair[1] };
    const n = g.players.length;
    const nUc = n >= 8 ? 2 : 1; const nMw = n >= 6 ? 1 : 0;
    const roles = shuffle([...Array(nUc).fill('undercover'), ...Array(nMw).fill('mrwhite'), ...Array(n - nUc - nMw).fill('civil')]);
    g.players.forEach((p, i) => { u.roles[p.email] = roles[i]; });
    u.alive = g.players.map((p) => p.email);
    u.counts = { civil: n - nUc - nMw, undercover: nUc, mrwhite: nMw };
    feed(g, `Rôles distribués : ${n - nUc - nMw} civil(s), ${nUc} undercover${nMw ? ' et 1 Mr. White' : ''}.`);
    setPhase(g, 'reveal', UC_T.REVEAL);
  }
  function ucNewRound(g) {
    const u = g.uc; u.round++; u.votes = {}; u.turn = 0;
    const order = shuffle(u.alive.slice());
    // Mr. White ne parle jamais en premier.
    if (order.length > 1 && u.roles[order[0]] === 'mrwhite') order.push(order.shift());
    u.order = order;
    feed(g, `Tour ${u.round} : chacun donne un indice.`);
    setPhase(g, 'clues', UC_T.CLUE);
  }
  function ucAdvanceTurn(g) {
    const u = g.uc;
    u.turn++;
    while (u.turn < u.order.length && !u.alive.includes(u.order[u.turn])) u.turn++;
    if (u.turn >= u.order.length) { feed(g, 'Place au vote !'); setPhase(g, 'vote', UC_T.VOTE); }
    else setPhase(g, 'clues', UC_T.CLUE);
  }
  function ucWinner(g) {
    const u = g.uc;
    const aliveImp = u.alive.filter((e) => u.roles[e] !== 'civil').length;
    const aliveCiv = u.alive.filter((e) => u.roles[e] === 'civil').length;
    if (aliveImp === 0) return 'civils';
    if (aliveCiv <= 1) return 'undercover';
    return null;
  }
  function ucEnd(g, winner) {
    const u = g.uc; u.winner = winner;
    let winners = [];
    if (winner === 'civils') winners = g.players.filter((p) => u.roles[p.email] === 'civil' && !p.left);
    else if (winner === 'mrwhite') winners = g.players.filter((p) => u.roles[p.email] === 'mrwhite');
    else winners = g.players.filter((p) => u.roles[p.email] !== 'civil' && !p.left);
    const label = { civils: 'victoire des Civils', undercover: 'victoire des Undercovers', mrwhite: 'victoire de Mr. White' }[winner];
    finish(g, winners.map((p) => ({ email: p.email, amount: g.reward, label })), `${label[0].toUpperCase() + label.slice(1)} ! Mot des civils : « ${u.words.civil} », mot undercover : « ${u.words.undercover} ».`);
  }
  function ucCheck(g) {
    const w = ucWinner(g);
    if (w) { ucEnd(g, w); return true; }
    return false;
  }
  function ucResolveVote(g) {
    const u = g.uc; const count = {};
    for (const [v, t] of Object.entries(u.votes)) if (u.alive.includes(v) && u.alive.includes(t)) count[t] = (count[t] || 0) + 1;
    const tally = Object.entries(count).map(([e, n]) => ({ pseudo: player(g, e).pseudo, votes: n, email: e })).sort((a, b) => b.votes - a.votes);
    const top = tally.length ? tally[0].votes : 0;
    const tied = tally.filter((x) => x.votes === top);
    if (!top || tied.length > 1) {
      u.last = { tie: true, tally: tally.map(({ email, ...x }) => x) };
      feed(g, 'Égalité : personne n’est éliminé.');
      setPhase(g, 'elim', UC_T.ELIM);
      return;
    }
    const e = tied[0].email; const role = u.roles[e];
    u.alive = u.alive.filter((x) => x !== e);
    u.last = { pseudo: player(g, e).pseudo, role, tally: tally.map(({ email, ...x }) => x), word: role === 'mrwhite' ? null : u.words[role === 'civil' ? 'civil' : 'undercover'] };
    feed(g, `${player(g, e).pseudo} est éliminé(e) : ${{ civil: 'Civil', undercover: 'Undercover', mrwhite: 'Mr. White' }[role]}.`);
    if (role === 'mrwhite') { u.mw = { email: e, guess: null }; setPhase(g, 'mrwhite', UC_T.MRWHITE); }
    else setPhase(g, 'elim', UC_T.ELIM);
  }
  function ucTimeout(g) {
    const u = g.uc;
    if (g.phase === 'reveal') ucNewRound(g);
    else if (g.phase === 'clues') {
      const e = u.order[u.turn];
      if (e && u.alive.includes(e)) { u.clues.push({ round: u.round, pseudo: player(g, e).pseudo, text: null }); feed(g, `${player(g, e).pseudo} n’a pas donné d’indice à temps.`); }
      ucAdvanceTurn(g);
    } else if (g.phase === 'vote') ucResolveVote(g);
    else if (g.phase === 'mrwhite') { feed(g, 'Mr. White n’a rien proposé.'); u.mw.guess = ''; setPhase(g, 'elim', UC_T.ELIM); }
    else if (g.phase === 'elim') { if (!ucCheck(g)) ucNewRound(g); }
  }
  function ucAction(g, us, act, body) {
    const u = g.uc; const p = player(g, us.email);
    if (!p || p.left) bad('Tu ne participes pas à cette partie.');
    if (act === 'clue') {
      if (g.phase !== 'clues' || u.order[u.turn] !== us.email) bad('Ce n’est pas ton tour.');
      const text = String(body.text || '').trim().replace(/\s+/g, ' ');
      if (text.length < 1 || text.length > 40) bad('Indice : 1 à 40 caractères.');
      const role = u.roles[us.email];
      if (role !== 'mrwhite' && norm(text) === norm(u.words[role === 'civil' ? 'civil' : 'undercover'])) bad('Tu ne peux pas donner ton mot !');
      u.clues.push({ round: u.round, pseudo: p.pseudo, text });
      ucAdvanceTurn(g); return;
    }
    if (act === 'vote') {
      if (g.phase !== 'vote') bad('Le vote n’est pas ouvert.');
      if (!u.alive.includes(us.email)) bad('Tu es éliminé(e).');
      const tp = g.players[Number(body.target)];
      const t = tp ? tp.email : '';
      if (t === us.email) bad('Tu ne peux pas voter contre toi.');
      if (!u.alive.includes(t)) bad('Ce joueur n’est plus en jeu.');
      u.votes[us.email] = t;
      if (u.alive.every((e) => u.votes[e])) ucResolveVote(g); else bump(g);
      return;
    }
    if (act === 'guess') {
      if (g.phase !== 'mrwhite' || !u.mw || u.mw.email !== us.email) bad('Ce n’est pas le moment.');
      const guess = String(body.text || '').trim().slice(0, 40);
      if (!guess) bad('Propose un mot.');
      u.mw.guess = guess;
      if (norm(guess) === norm(u.words.civil)) { feed(g, `Mr. White a trouvé le mot « ${u.words.civil} » !`); ucEnd(g, 'mrwhite'); return; }
      feed(g, `Mr. White propose « ${guess} »… raté !`);
      setPhase(g, 'elim', UC_T.ELIM); return;
    }
    bad('Action inconnue.');
  }
  function ucLeave(g, p) {
    const u = g.uc;
    const wasAlive = u.alive.includes(p.email);
    u.alive = u.alive.filter((e) => e !== p.email);
    delete u.votes[p.email];
    for (const [v, t] of Object.entries(u.votes)) if (t === p.email) delete u.votes[v];
    if (g.phase === 'mrwhite' && u.mw && u.mw.email === p.email) { setPhase(g, 'elim', UC_T.ELIM); return; }
    if (!wasAlive) return;
    feed(g, `Son rôle était : ${{ civil: 'Civil', undercover: 'Undercover', mrwhite: 'Mr. White' }[u.roles[p.email]]}.`);
    if (ucCheck(g)) return;
    if (g.phase === 'clues' && u.order[u.turn] === p.email) { ucAdvanceTurn(g); return; }
    if (g.phase === 'vote' && u.alive.every((e) => u.votes[e])) ucResolveVote(g);
  }
  function ucView(g, me, staffSees) {
    const u = g.uc; const ended = g.status !== 'running' && g.status !== 'lobby';
    const myRole = me ? u.roles[me.email] : null;
    const reveal = ended || staffSees;
    return {
      theme: u.themeLabel, round: u.round, counts: u.counts || null,
      me: myRole ? { mrwhite: myRole === 'mrwhite', word: myRole === 'mrwhite' ? null : u.words[myRole === 'civil' ? 'civil' : 'undercover'], alive: u.alive.includes(me.email), role: ended ? myRole : (myRole === 'mrwhite' ? 'mrwhite' : null) } : null,
      players: g.players.map((p) => {
        const alive = u.alive.includes(p.email);
        const out = g.status !== 'lobby' && !alive;
        return { pseudo: p.pseudo, me: !!(me && me.email === p.email), alive: g.status === 'lobby' || alive, left: p.left, online: isOnline(p.email), voted: g.phase === 'vote' && !!u.votes[p.email], speaking: g.phase === 'clues' && u.order[u.turn] === p.email, idx: g.players.indexOf(p),
          role: (reveal || out) && u.roles[p.email] ? u.roles[p.email] : null };
      }),
      order: u.order.map((e) => player(g, e).pseudo), turn: u.turn,
      myTurn: !!(me && g.phase === 'clues' && u.order[u.turn] === me.email),
      clues: u.clues.map((c) => ({ round: c.round, pseudo: c.pseudo, text: c.text })),
      myVote: me && u.votes[me.email] ? player(g, u.votes[me.email]).pseudo : null,
      votedCount: Object.keys(u.votes).length, aliveCount: u.alive.length,
      last: u.last, mwTurn: !!(me && g.phase === 'mrwhite' && u.mw && u.mw.email === me.email), mwGuess: u.mw ? u.mw.guess : null,
      words: reveal ? u.words : null, winner: u.winner, reward: g.reward, autoStart: u.autoStart
    };
  }

  /* ═════════════ À PRENDRE OU À LAISSER ═════════════ */
  function dealValues(j) {
    const vals = DEAL_MULT.map((m) => (m === 0 ? 0 : Math.max(1, Math.round(j * m))));
    for (let i = 1; i < vals.length; i++) if (vals[i] <= vals[i - 1] && vals[i] !== 0) vals[i] = vals[i - 1] + 1;
    return vals;
  }
  function dealStart(g) {
    const vals = dealValues(g.deal.jackpot);
    for (const p of g.players) {
      g.deal.boards[p.email] = { values: shuffle(vals.slice()), own: null, opened: [], round: 0, toOpen: DEAL_ROUNDS[0], phase: 'pick', offer: null, offers: [], gain: null, outcome: null, deadline: now() + DEAL_T.PICK };
    }
    g.phase = 'play'; g.deadline = null;
    feed(g, 'Chaque candidat choisit sa boîte.');
  }
  function dealOffer(g, b) {
    const remaining = b.values.filter((_, i) => !b.opened.includes(i));
    const ev = remaining.reduce((s, v) => s + v, 0) / remaining.length;
    return Math.max(1, Math.round(ev * DEAL_FACTORS[b.round]));
  }
  function dealDone(g, b, p, gain, outcome) {
    b.gain = gain; b.outcome = outcome; b.phase = 'done'; b.deadline = null;
    feed(g, `${p.pseudo} repart avec ${gain.toLocaleString('fr-FR')} coins (${outcome}).`);
    if (Object.values(g.deal.boards).every((x) => x.phase === 'done')) {
      const winners = g.players.map((pl) => ({ email: pl.email, amount: g.deal.boards[pl.email].gain || 0, label: g.deal.boards[pl.email].outcome })).filter((w) => w.amount > 0 && !player(g, w.email).left);
      finish(g, winners, g.players.map((pl) => `${pl.pseudo} : ${(g.deal.boards[pl.email].gain || 0).toLocaleString('fr-FR')} coins`).join(' · '));
    }
  }
  function dealOpen(g, b, p, box) {
    b.opened.push(box); b.toOpen--;
    if (b.toOpen > 0) { b.deadline = now() + DEAL_T.OPEN; return; }
    b.offer = dealOffer(g, b); b.offers.push(b.offer); b.phase = 'offer'; b.deadline = now() + DEAL_T.OFFER;
    feed(g, `Le banquier propose ${b.offer.toLocaleString('fr-FR')} coins à ${p.pseudo}.`);
  }
  function dealRefuse(g, b, p, auto) {
    feed(g, `${p.pseudo} : « À laisser ! »${auto ? ' (temps écoulé)' : ''}`);
    b.round++;
    if (b.round < DEAL_ROUNDS.length) { b.toOpen = DEAL_ROUNDS[b.round]; b.phase = 'open'; b.deadline = now() + DEAL_T.OPEN; }
    else { b.phase = 'final'; b.deadline = now() + DEAL_T.FINAL; }
  }
  const dealOther = (b) => b.values.findIndex((_, i) => i !== b.own && !b.opened.includes(i));
  function dealFinal(g, b, p, swap) {
    const other = dealOther(b);
    const box = swap ? other : b.own;
    if (swap) { const o = b.own; b.own = other; b.swappedFrom = o; }
    dealDone(g, b, p, b.values[box], swap ? 'échange final' : 'garde sa boîte');
  }
  function dealTick(g) {
    for (const p of g.players) {
      const b = g.deal.boards[p.email];
      if (!b || b.phase === 'done' || !b.deadline || b.deadline > now()) continue;
      if (b.phase === 'pick') { b.own = rnd(16); b.phase = 'open'; b.deadline = now() + DEAL_T.OPEN; feed(g, `Boîte n°${b.own + 1} attribuée d’office à ${p.pseudo}.`); }
      else if (b.phase === 'open') { const closed = b.values.map((_, i) => i).filter((i) => i !== b.own && !b.opened.includes(i)); dealOpen(g, b, p, closed[rnd(closed.length)]); }
      else if (b.phase === 'offer') dealRefuse(g, b, p, true);
      else if (b.phase === 'final') dealFinal(g, b, p, false);
      bump(g);
      if (g.status !== 'running') return;
    }
  }
  function dealAction(g, u, act, body) {
    const p = player(g, u.email); if (!p || p.left) bad('Tu ne participes pas à cette partie.');
    const b = g.deal.boards[u.email]; if (!b || b.phase === 'done') bad('Ta partie est terminée.');
    const box = Number(body.box);
    if (act === 'pick') {
      if (b.phase !== 'pick') bad('Tu as déjà ta boîte.');
      if (!Number.isInteger(box) || box < 0 || box > 15) bad('Boîte invalide.');
      b.own = box; b.phase = 'open'; b.deadline = now() + DEAL_T.OPEN;
      feed(g, `${p.pseudo} garde la boîte n°${box + 1}.`);
    } else if (act === 'open') {
      if (b.phase !== 'open') bad('Ce n’est pas le moment d’ouvrir une boîte.');
      if (!Number.isInteger(box) || box < 0 || box > 15 || box === b.own || b.opened.includes(box)) bad('Boîte invalide.');
      dealOpen(g, b, p, box);
    } else if (act === 'answer') {
      if (b.phase !== 'offer') bad('Aucune proposition en cours.');
      if (body.accept === true) dealDone(g, b, p, b.offer, 'a accepté le banquier');
      else dealRefuse(g, b, p, false);
    } else if (act === 'final') {
      if (b.phase !== 'final') bad('Ce n’est pas le moment.');
      dealFinal(g, b, p, body.swap === true);
    } else bad('Action inconnue.');
    bump(g);
  }
  function dealLeave(g, p) {
    const b = g.deal.boards[p.email];
    if (b && b.phase !== 'done') dealDone(g, b, p, 0, 'abandon');
  }
  function dealView(g, me) {
    const sorted = dealValues(g.deal.jackpot);
    return {
      jackpot: g.deal.jackpot, rounds: DEAL_ROUNDS.length,
      boards: g.players.map((p) => {
        const b = g.deal.boards[p.email];
        if (!b) return { pseudo: p.pseudo, me: !!(me && me.email === p.email), phase: 'wait', online: isOnline(p.email) };
        const done = b.phase === 'done';
        const outVals = b.opened.map((i) => b.values[i]);
        const outCount = {}; outVals.forEach((v) => { outCount[v] = (outCount[v] || 0) + 1; });
        return {
          pseudo: p.pseudo, me: !!(me && me.email === p.email), online: isOnline(p.email), left: p.left,
          phase: b.phase, round: b.round, toOpen: b.toOpen, offer: b.offer, offers: b.offers, gain: b.gain, outcome: b.outcome, deadline: b.deadline,
          own: b.own, ownValue: done && b.own !== null ? b.values[b.own] : null, other: b.phase === 'final' ? dealOther(b) : null,
          boxes: b.values.map((v, i) => ({ n: i + 1, own: i === b.own, opened: b.opened.includes(i), value: b.opened.includes(i) || (done && (i === b.own || i === b.swappedFrom)) ? v : null })),
          board: sorted.map((v) => { const out = outCount[v] > 0; if (out) outCount[v]--; return { v, out }; })
        };
      })
    };
  }

  /* ───────── chronos ───────── */
  setInterval(() => {
    const t = now();
    for (const g of games.values()) {
      try {
        if (g.status === 'lobby') {
          const before = g.players.length;
          g.players = g.players.filter((p) => (online.get(p.email) || 0) > 0 || t - Math.max(lastSeen.get(p.email) || 0, p.joinedAt) < LOBBY_OFFLINE_KICK);
          if (g.players.length !== before) { feed(g, 'Un joueur déconnecté a été retiré du salon.'); bump(g); }
        } else if (g.status === 'running') {
          if (g.type === 'deal') dealTick(g);
          else if (g.deadline && g.deadline <= t) { if (g.type === 'art') artTimeout(g); else ucTimeout(g); }
        } else if (g.endedAt && t - g.endedAt > ENDED_TTL) { games.delete(g.id); bump(); }
      } catch (e) { console.error('Erreur mini-jeu', g.id, e); }
    }
  }, 250).unref();

  /* ───────── API publique du module ───────── */
  function action(id, u, act, body) {
    const g = get(id);
    if (g.status !== 'running') bad('La partie n’est pas en cours.');
    if (g.type === 'art') artAction(g, u, act, body);
    else if (g.type === 'undercover') ucAction(g, u, act, body);
    else dealAction(g, u, act, body);
  }
  function staffAction(id, staff, act, body) {
    const g = get(id);
    if (act === 'start') return start(id, staff);
    if (act === 'abort') return abort(id, staff);
    if (act === 'close') { if (isActive(g)) bad('Termine ou annule la partie avant de la fermer.'); games.delete(g.id); bump(); return; }
    if (act === 'kick') {
      const p = player(g, String(body.email || '')) || bad('Joueur introuvable.', 404);
      log(staff.email, 'joueur retiré', `${p.pseudo} de ${g.title} #${g.id}`);
      return leave(id, { email: p.email }, 'a été retiré(e) par le staff');
    }
    if (g.status !== 'running') bad('La partie n’est pas en cours.');
    if (act === 'skip') {
      if (g.type === 'deal') bad('Non disponible pour ce jeu.');
      g.deadline = now(); return;
    }
    if (act === 'extend') {
      if (g.type === 'deal') { for (const b of Object.values(g.deal.boards)) if (b.deadline) b.deadline += 20e3; bump(g); return; }
      if (!g.deadline) bad('Aucun chrono en cours.');
      g.deadline += 20e3; bump(g); return;
    }
    if (act === 'newword') {
      if (g.type !== 'art' || (g.phase !== 'intro' && g.phase !== 'draw')) bad('Possible seulement pendant le dessin.');
      g.art.word = pickWord(g); g.art.drawings[g.art.round] = {}; g.players.forEach((p) => { p.done = 0; });
      feed(g, 'Le staff a changé le mot !');
      setPhase(g, 'intro', ART_T.INTRO); return;
    }
    if (act === 'finish') {
      if (g.type === 'art') { if (g.phase === 'vote') artTally(g); return artFinish(g); }
      if (g.type === 'undercover') { const w = ucWinner(g); if (!w) bad('Aucune équipe n’a encore gagné : continue ou annule la partie.'); return ucEnd(g, w); }
      bad('Non disponible pour ce jeu.');
    }
    bad('Action inconnue.');
  }

  function view(g, me, isStaff) {
    const mePlayer = me ? player(g, me.email) : null;
    const staffSees = isStaff && !mePlayer;
    const base = {
      id: g.id, type: g.type, title: g.title, status: g.status, phase: g.phase, deadline: g.deadline, v: g.v,
      maxPlayers: g.maxPlayers, requireDiscord: g.requireDiscord, createdAt: g.createdAt,
      players: g.players.map((p) => ({ pseudo: p.pseudo, left: p.left, online: isOnline(p.email), discord: !!p.discordId, me: !!(me && me.email === p.email), ...(isStaff ? { email: p.email } : {}) })),
      joined: !!(mePlayer && !mePlayer.left), wasIn: !!mePlayer, feed: g.feed.slice(-12), results: g.results
    };
    if (g.type === 'art') base.art = artView(g, me, staffSees);
    else if (g.type === 'undercover') base.uc = ucView(g, me, staffSees);
    else base.deal = dealView(g, me);
    if (g.type === 'art') { base.rounds = g.art.rounds; base.theme = g.art.themeLabel; }
    if (g.type === 'undercover') base.theme = g.uc.themeLabel;
    if (g.type === 'deal') base.jackpot = g.deal.jackpot;
    return base;
  }
  function stateFor(me, isStaff) {
    const list = [...games.values()].sort((a, b) => b.createdAt - a.createdAt);
    const mine = me ? list.find((g) => isActive(g) && g.players.some((p) => p.email === me.email && !p.left)) : null;
    return { serverNow: now(), myGameId: mine ? mine.id : null, games: list.map((g) => view(g, me, isStaff)) };
  }

  return {
    create, join, leave, start, action, staffAction, stateFor, setPresence,
    touch(email) { if (email) lastSeen.set(email, now()); },
    drawing: (id, round, idx, u, isStaff) => { const g = get(id); if (g.type !== 'art') bad('Introuvable.', 404); return artDrawing(g, round, idx, u, isStaff); },
    themes: words.themes, ucSizes: UC_SIZES, names: NAMES,
    leaveAll(email) { for (const g of games.values()) if (isActive(g) && g.players.some((p) => p.email === email && !p.left)) leave(g.id, { email }); }
  };
};
