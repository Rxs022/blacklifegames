(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString('fr-FR');
  const fdate = (iso) => iso ? new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const fshort = (ms) => new Date(ms).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const STATUS = { live: 'En direct', planned: 'À venir', ended: 'Terminé' };
  const MEDAL = ['🥇', '🥈', '🥉'];
  const ic = (d) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    events: ic('<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>'),
    games: ic('<rect x="2" y="6" width="20" height="12" rx="5"/><path d="M6 12h4M8 10v4M15 13h.01M18 11h.01"/>'),
    rank: ic('<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>'),
    shop: ic('<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v9H5v-9M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5"/>'),
    profile: ic('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
    staff: ic('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>')
  };
  const DISCORD_SVG = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20.3 4.4A19.8 19.8 0 0 0 15.4 3l-.6 1.3a18.3 18.3 0 0 0-5.5 0L8.7 3a19.7 19.7 0 0 0-4.9 1.5C.7 9.1-.2 13.6.3 18a19.9 19.9 0 0 0 6 3l1.3-2a12.9 12.9 0 0 1-2-1l.5-.4a14.2 14.2 0 0 0 12 0l.5.4c-.6.4-1.3.7-2 1l1.3 2a19.8 19.8 0 0 0 6-3c.5-5.1-.8-9.6-3.6-13.6zM8 15.3c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4zm8 0c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4z"/></svg>';

  function toast(msg, type) {
    const el = document.createElement('div'); el.className = 'toast ' + (type || 'ok'); el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, 3800);
  }
  async function api(url, method, body) {
    const opt = { method: method || 'GET', credentials: 'same-origin' };
    if (opt.method !== 'GET') { opt.headers = { 'Content-Type': 'application/json' }; opt.body = JSON.stringify(body || {}); }
    let r;
    try { r = await fetch(url, opt); } catch { throw new Error('Connexion au serveur impossible.'); }
    let j = {}; try { j = await r.json(); } catch { /* */ }
    if (!r.ok) throw new Error(j.error || 'Erreur ' + r.status);
    return j;
  }

  const S = { data: null, me: null, staff: null, games: null, skew: 0, tab: 'events', sTab: 'events', modal: null, email: '', step: 1, sig: '', gsig: '', watch: null, ucShow: false, viewKey: '' };

  /* ───────── chargement ───────── */
  async function refresh(force) {
    try {
      const d = await api('/api/state');
      const was = S.me && S.me.email;
      S.data = d; S.me = d.me;
      if (!es || (S.me && S.me.email) !== was) connectStream();
      if (S.tab === 'staff' && S.me && S.me.staff) S.staff = await api('/api/staff/state');
      if (!S.sseOk) { try { onGames(await api('/api/games'), true); } catch { /* */ } }
      const sig = JSON.stringify([d, S.staff]);
      if (force || sig !== S.sig) { S.sig = sig; render(); }
    } catch (e) { /* hors ligne : on garde l'affichage */ }
  }
  setInterval(() => {
    const a = document.activeElement;
    if (document.visibilityState !== 'visible' || S.modal) return;
    if (a && $('#main').contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
    refresh(false);
  }, 6000);

  /* ───────── temps réel (mini-jeux) ───────── */
  let es = null;
  function connectStream() {
    if (es) es.close();
    S.sseOk = false;
    es = new EventSource('/api/games/stream');
    es.addEventListener('games', (ev) => { S.sseOk = true; try { onGames(JSON.parse(ev.data)); } catch { /* */ } });
    es.onerror = () => { S.sseOk = false; };
  }
  function onGames(G, quiet) {
    S.skew = G.serverNow - Date.now();
    const prev = S.games && S.games.myGameId;
    if (prev && !G.myGameId && G.games.some((g) => g.id === prev)) { S.watch = prev; setTimeout(() => refresh(true), 300); } // garder l'écran de résultats + solde à jour
    if (G.myGameId && G.myGameId !== prev) { S.watch = null; if (prev === null || prev === undefined) { S.tab = 'games'; } }
    S.games = G;
    autoSubmitDrawing();
    const sig = JSON.stringify(G.games.map((g) => [g.id, g.v, g.players.map((p) => p.online)]).concat([G.myGameId]));
    if (sig === S.gsig && !quiet) return;
    S.gsig = sig;
    if (S.tab === 'games' || (S.tab === 'staff' && S.sTab === 'games')) render(); else renderChrome();
  }
  const myGame = () => S.games && S.games.myGameId ? S.games.games.find((g) => g.id === S.games.myGameId) : null;

  /* ───────── chronos ───────── */
  setInterval(() => {
    const t = Date.now() + S.skew;
    document.querySelectorAll('[data-deadline]').forEach((el) => {
      const d = Number(el.dataset.deadline); if (!d) return;
      const left = Math.max(0, d - t);
      const s = Math.ceil(left / 1000);
      if (el.classList.contains('bar')) { const tot = Number(el.dataset.total) || 1; el.style.setProperty('--p', Math.min(1, left / tot)); }
      else { el.textContent = s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : s + 's'; el.classList.toggle('hurry', s <= 10); }
    });
  }, 200);
  const timer = (d) => d ? `<span class="timer" data-deadline="${d}">…</span>` : '';
  const bar = (d, total) => d ? `<div class="tbar bar" data-deadline="${d}" data-total="${total}"></div>` : '';

  /* ───────── rendu général ───────── */
  function tabsList() {
    const me = S.me;
    return [['events', 'Events'], ['games', 'Mini-jeux'], ['rank', 'Classement'], ['shop', 'Lots'], ...(me ? [['profile', 'Mon profil']] : []), ...(me && me.staff ? [['staff', 'Staff']] : [])];
  }
  function renderChrome() {
    const me = S.me;
    const tabs = tabsList();
    if (!tabs.some(([k]) => k === S.tab)) S.tab = 'events';
    const pending = S.staff ? S.staff.redemptions.filter((r) => r.status === 'pending').length : 0;
    const lobbies = S.games ? S.games.games.filter((g) => g.status === 'lobby').length : 0;
    $('#tabs').innerHTML = tabs.map(([k, l]) => `<button class="tab ${S.tab === k ? 'on' : ''} ${k === 'staff' ? 'staff' : ''}" data-tab="${k}">${ICONS[k] || ''}<span>${l}</span>${k === 'staff' && pending ? `<span class="badge">${pending}</span>` : ''}${k === 'games' && lobbies ? `<span class="badge live">${lobbies}</span>` : ''}</button>`).join('');
    const av = me && me.discord && me.discord.avatar ? `<img class="av" src="${esc(me.discord.avatar)}" alt="">` : me ? `<span class="av ph">${esc(me.pseudo[0] || '?').toUpperCase()}</span>` : '';
    $('#who').innerHTML = me
      ? `<span class="coins"><i>🪙</i> ${fmt(me.coins)} Coins</span><button class="me-chip" data-tab="profile">${av}<span>${esc(me.pseudo)}</span></button>`
      : `<button class="btn red" data-act="login">Se connecter</button>`;
    const mg = myGame();
    $('#gamebar').innerHTML = mg && S.tab !== 'games' ? `<button class="gamebar" data-tab="games"><span class="dot"></span>Ta partie de <b>${esc(mg.title)}</b> est ${mg.status === 'lobby' ? 'en attente' : 'en cours'} — revenir au jeu →</button>` : '';
  }
  function render() {
    renderChrome();
    const main = $('#main');
    const mg = myGame();
    const viewKey = [S.tab, S.sTab, S.watch, mg && mg.id].join('|');
    const same = viewKey === S.viewKey;
    // Conserver ce que l'utilisateur est en train de taper pendant les mises à jour en direct
    const keep = {};
    if (same) main.querySelectorAll('form[data-form] [name]').forEach((el) => { keep[keyOf(el)] = el.type === 'checkbox' ? { c: el.checked } : { v: el.value }; });
    const a = document.activeElement;
    const focusKey = same && a && a.name && a.form && main.contains(a) ? keyOf(a) : null;
    const sel = focusKey && typeof a.selectionStart === 'number' ? [a.selectionStart, a.selectionEnd] : null;
    const openDet = same ? [...main.querySelectorAll('details[data-k]')].filter((d) => d.open).map((d) => d.dataset.k) : [];
    const views = { events: eventsTab, games: gamesTab, rank: rankTab, shop: shopTab, profile: profileTab, staff: staffTab };
    const scroll = window.scrollY;
    main.innerHTML = `<div class="view ${same ? '' : 'enter'}">${(views[S.tab] || eventsTab)()}</div>`;
    S.viewKey = viewKey;
    if (same) {
      main.querySelectorAll('form[data-form] [name]').forEach((el) => {
        const k = keep[keyOf(el)]; if (!k || el.type === 'hidden') return;
        if ('c' in k) el.checked = k.c; else el.value = k.v;
      });
      openDet.forEach((k) => { const d = main.querySelector(`details[data-k="${k}"]`); if (d) d.open = true; });
      if (focusKey) { const f = [...main.querySelectorAll('form[data-form] [name]')].find((el) => keyOf(el) === focusKey); if (f) { f.focus({ preventScroll: true }); if (sel) try { f.setSelectionRange(sel[0], sel[1]); } catch { /* */ } } }
      window.scrollTo(0, scroll);
    }
    mountArt();
    renderModal();
  }
  function keyOf(el) { const f = el.form; return `${f.dataset.form}:${f.dataset.id || ''}:${el.name}:${el.type === 'radio' ? el.value : ''}`; }

  /* ───────── Events ───────── */
  function eventsTab() {
    const d = S.data; if (!d) return skeleton();
    const live = d.events.filter((e) => e.status === 'live');
    const joinCard = `<div class="card join-card"><div class="card-h"><h2>Rejoindre une party</h2></div><p>Tu as reçu un code d’event ? Entre-le ici pour participer.</p>
      ${S.me ? `<form data-form="join" class="joinbox" style="margin-top:12px"><input name="code" maxlength="12" placeholder="CODE" autocomplete="off" required><button class="btn red" type="submit">Rejoindre</button></form>`
        : `<div class="row"><button class="btn red" data-act="login">Connecte-toi pour participer</button></div>`}</div>`;
    const banner = live.length ? live.map((e) => `<div class="card live-banner"><span class="st live">En direct</span><h2 style="margin-top:8px">${esc(e.title)}</h2>${e.description ? `<p>${esc(e.description)}</p>` : ''}${evMeta(e)}</div>`).join('') : '';
    const others = d.events.filter((e) => e.status !== 'live');
    const lobbies = S.games ? S.games.games.filter((g) => g.status === 'lobby' || g.status === 'running') : [];
    const gamesTeaser = lobbies.length ? `<div class="card teaser" data-tab="games"><div><span class="st live">Mini-jeux</span><h2 style="margin-top:8px">${lobbies.length} partie${lobbies.length > 1 ? 's' : ''} ouverte${lobbies.length > 1 ? 's' : ''}</h2><p>${lobbies.map((g) => esc(g.title)).join(' · ')}</p></div><span class="btn red">Jouer →</span></div>` : '';
    return banner + gamesTeaser + joinCard + `<h3 class="section-t">Programme</h3>` +
      (others.length ? others.map(evCard).join('') : '<div class="card empty">Aucun event pour le moment. Reviens bientôt !</div>');
  }
  function evMeta(e) {
    return `<div class="rewards">${e.rewards.map((r, i) => r ? `<span class="rw">${MEDAL[i]} ${fmt(r)} coins</span>` : '').join('')}<span class="rw">👥 ${e.count} joueur${e.count > 1 ? 's' : ''}</span>${e.startsAt ? `<span class="rw">🗓 ${esc(fdate(e.startsAt))}</span>` : ''}</div>
      ${e.joined ? '<div class="ok">Tu participes à cet event ✔</div>' : ''}`;
  }
  function evCard(e) {
    return `<div class="card"><span class="st ${e.status}">${STATUS[e.status]}</span><h2 style="margin-top:8px">${esc(e.title)}</h2>${e.description ? `<p>${esc(e.description)}</p>` : ''}${evMeta(e)}
      ${e.podium && e.podium.length ? `<div class="rewards">${e.podium.map((p, i) => `<span class="rw">${MEDAL[i]} ${esc(p.pseudo)}${p.coins ? ' · +' + fmt(p.coins) : ''}</span>`).join('')}</div>` : ''}</div>`;
  }
  const skeleton = () => '<div class="card sk"></div><div class="card sk"></div><div class="card sk short"></div>';

  /* ───────── Classement ───────── */
  function rankTab() {
    const d = S.data; if (!d) return skeleton();
    const L = d.leaderboard;
    if (!L.length) return '<div class="card"><h2>Classement</h2><div class="empty">Personne n’a encore gagné de coins. Participe aux events pour ouvrir le bal !</div></div>';
    const top = L.slice(0, 3), rest = L.slice(3);
    return `<div class="card"><h2>Classement</h2><p>Le classement se base sur le total de <b style="color:#fff">coins gagnés</b> (dépenser dans les lots ne te fait pas descendre).</p>
      ${S.me ? `<p style="color:#fff">${d.myRank ? `Tu es <b style="color:var(--red-hi)">#${d.myRank}</b> au classement.` : 'Tu n’as pas encore de coins gagnés.'}</p>` : ''}
      <div class="podium">${top.map((p, i) => `<div class="pod p${i + 1}"><div class="m">${MEDAL[i]}</div><div class="nm">${esc(p.pseudo)}</div><div class="zk">${fmt(p.earned)} coins</div></div>`).join('')}</div>
      ${rest.length ? `<div class="scroll"><table class="t"><tr><th>#</th><th>Joueur</th><th style="text-align:right">Coins gagnés</th></tr>${rest.map((p) => `<tr class="${p.me ? 'me' : ''}"><td>${p.rank}</td><td><b>${esc(p.pseudo)}</b></td><td class="num">${fmt(p.earned)}</td></tr>`).join('')}</table></div>` : ''}</div>`;
  }

  /* ───────── Lots ───────── */
  function shopTab() {
    const d = S.data; if (!d) return skeleton();
    return `<div class="card"><h2>Lots à gagner</h2><p>Échange tes coins contre des récompenses. Le staff te contactera pour te les remettre.</p>${S.me ? `<p style="color:#fff">Ton solde : <b style="color:var(--red-hi)">${fmt(S.me.coins)} coins</b></p>` : `<div class="row"><button class="btn red" data-act="login">Connecte-toi pour échanger</button></div>`}</div>
      ${d.lots.length ? `<div class="lots">${d.lots.map((l) => {
        const out = l.stock === 0; const poor = S.me && S.me.coins < l.cost;
        return `<div class="lot"><div class="nm">${esc(l.name)}</div>${l.description ? `<div class="muted" style="font-size:14px">${esc(l.description)}</div>` : ''}<div class="cost">${fmt(l.cost)} <span style="font-size:16px;font-family:var(--font)">coins</span></div>
          <div class="muted" style="font-size:12px">${l.stock < 0 ? 'Stock illimité' : out ? 'Épuisé' : l.stock + ' restant' + (l.stock > 1 ? 's' : '')}</div>
          <button class="btn red sm push" data-act="redeem" data-id="${esc(l.id)}" ${!S.me || out || poor ? 'disabled' : ''}>${out ? 'Épuisé' : poor ? 'Pas assez de coins' : 'Échanger'}</button></div>`;
      }).join('')}</div>` : '<div class="card empty">Aucun lot disponible pour le moment.</div>'}`;
  }

  /* ───────── Profil ───────── */
  function discordCard() {
    const me = S.me; const d = S.data;
    if (me.discord) {
      return `<div class="card discord-card linked"><div class="dc-h">${DISCORD_SVG}<h2>Discord</h2><span class="pill ok-pill">Lié</span></div>
        <div class="dc-user">${me.discord.avatar ? `<img src="${esc(me.discord.avatar)}" alt="">` : `<span class="av ph big">${esc((me.discord.username || '?')[0]).toUpperCase()}</span>`}
        <div><b>${esc(me.discord.globalName || me.discord.username)}</b><div class="muted">@${esc(me.discord.username)} · ID ${esc(me.discord.id)}</div></div></div>
        <p>Quand tu gagnes un mini-jeu, tu es mentionné(e) directement sur le Discord du serveur.</p>
        <div class="row">${d.discordEnabled ? '<a class="btn sm" href="/api/discord/login">Changer de compte</a>' : ''}<button class="btn sm danger" data-act="discordUnlink">Délier</button></div></div>`;
    }
    return `<div class="card discord-card"><div class="dc-h">${DISCORD_SVG}<h2>Discord</h2><span class="pill">Non lié</span></div>
      <p>Lie ton compte Discord pour être <b style="color:#fff">mentionné quand tu gagnes</b> et te connecter en un clic. Aucun bot : on récupère seulement ton identifiant Discord.</p>
      <div class="row">${d.discordEnabled ? `<a class="btn discord" href="/api/discord/login">${DISCORD_SVG} Lier mon compte Discord</a>` : '<span class="muted">La connexion Discord n’est pas encore configurée par le staff.</span>'}</div></div>`;
  }
  function profileTab() {
    const me = S.me, d = S.data; if (!me) return '';
    const RS = { pending: 'En attente', delivered: 'Livré', refunded: 'Remboursé' };
    return `<div class="card"><h2>${esc(me.pseudo)}</h2><p>${me.guest ? 'Compte invité (sans email)' : esc(me.email)}</p>
      <div class="stats"><div class="stat"><b>${fmt(me.coins)}</b><span>Coins</span></div><div class="stat"><b>${fmt(me.earned)}</b><span>Coins gagnés</span></div><div class="stat"><b>${d.myRank ? '#' + d.myRank : '—'}</b><span>Classement</span></div><div class="stat"><b>${fmt(me.gamesWon)}</b><span>Victoires mini-jeux</span></div></div>
      <form data-form="pseudo" class="row" style="margin-top:16px"><input name="pseudo" value="${esc(me.pseudo)}" maxlength="20" style="flex:1 1 200px;width:auto" required><button class="btn" type="submit">Changer de pseudo</button></form>
      <div class="row"><button class="btn danger" data-act="logout">Se déconnecter</button></div></div>
      ${discordCard()}
      <div class="card"><h2 style="font-size:26px">Mes échanges</h2>${d.myRedemptions.length ? `<div class="scroll"><table class="t"><tr><th>Date</th><th>Lot</th><th>Prix</th><th>Statut</th></tr>${d.myRedemptions.map((r) => `<tr><td>${fshort(r.createdAt)}</td><td>${esc(r.lotName)}</td><td>${fmt(r.cost)}</td><td>${RS[r.status] || r.status}</td></tr>`).join('')}</table></div>` : '<p>Aucun échange pour le moment.</p>'}</div>`;
  }

  /* ═════════════ MINI-JEUX (joueurs) ═════════════ */
  const GAME_ICON = { art: '🎨', undercover: '🕵️', deal: '💰' };
  const GAME_DESC = {
    art: 'Un mot, 80 secondes, ton plus beau coup de crayon. Les joueurs votent pour le meilleur dessin.',
    undercover: 'Civils contre Undercovers (et Mr. White). Donne un indice, démasque les imposteurs.',
    deal: 'Une somme en jeu, deux joueurs, un choix secret : voler ou partager ?'
  };
  const PHASES = {
    art: { lobby: 'Salon d’attente', intro: 'Nouvelle manche', draw: 'À vos crayons !', collect: 'Ramassage des dessins', vote: 'Vote', reveal: 'Résultats de la manche', end: 'Terminé' },
    undercover: { lobby: 'Salon d’attente', reveal: 'Découvre ton mot', clues: 'Tour des indices', vote: 'Vote', elim: 'Élimination', mrwhite: 'Mr. White tente sa chance', end: 'Terminé' },
    deal: { lobby: 'Salon d’attente', play: 'Fais ton choix', end: 'Terminé' }
  };
  const ROLE = { civil: 'Civil', undercover: 'Undercover', mrwhite: 'Mr. White' };

  function gamesTab() {
    const G = S.games; if (!G || !S.data) return skeleton();
    const me = S.me;
    const nudge = me && !me.discord && S.data.discordEnabled ? `<div class="card nudge">${DISCORD_SVG}<div><b>Lie ton compte Discord</b><p>Pour être mentionné(e) sur le Discord quand tu gagnes.</p></div><a class="btn discord sm" href="/api/discord/login">Lier Discord</a></div>` : '';
    const mine = myGame();
    if (mine) return nudge + gameScreen(mine);
    const watched = S.watch && G.games.find((g) => g.id === S.watch);
    if (watched) return `<div class="row" style="margin:0 0 12px"><button class="btn sm" data-act="unwatch">← Toutes les parties</button></div>` + gameScreen(watched);
    const lobby = G.games.filter((g) => g.status === 'lobby');
    const running = G.games.filter((g) => g.status === 'running');
    const ended = G.games.filter((g) => g.status === 'ended' || g.status === 'aborted');
    const recent = S.data.recentWins || [];
    return nudge + `<div class="hero-games"><h2>Mini-jeux</h2><p>Rejoins une partie lancée par le staff et remporte des <b>Coins</b>.</p></div>
      <h3 class="section-t">Salons ouverts</h3>
      ${lobby.length ? `<div class="gcards">${lobby.map(gameCard).join('')}</div>` : `<div class="card empty">Aucune partie ouverte pour le moment. Le staff lance les mini-jeux pendant les events.</div>`}
      ${running.length ? `<h3 class="section-t">En cours</h3><div class="gcards">${running.map(gameCard).join('')}</div>` : ''}
      ${ended.length ? `<h3 class="section-t">Terminées récemment</h3><div class="gcards">${ended.map(gameCard).join('')}</div>` : ''}
      ${recent.length ? `<h3 class="section-t">Derniers gagnants</h3><div class="card"><div class="wins">${recent.map((h) => `<div class="win"><span class="muted">${fshort(h.endedAt)}</span><b>${esc(h.title)}</b><span>${h.winners.length ? h.winners.map((w) => `${esc(w.pseudo)} <i>+${fmt(w.amount)}</i>`).join(', ') : '<span class="muted">aucun gagnant</span>'}</span></div>`).join('')}</div></div>` : ''}`;
  }
  function gameConfigLine(g) {
    if (g.type === 'art') return `${g.rounds} manches · ${esc(g.theme)}`;
    if (g.type === 'undercover') return `${g.maxPlayers} joueurs · ${esc(g.theme)}`;
    return `${fmt(g.jackpot)} coins en jeu`;
  }
  function gameCard(g) {
    const n = g.players.filter((p) => !p.left).length;
    const can = S.me && g.status === 'lobby' && n < g.maxPlayers;
    return `<div class="gcard t-${g.type}"><div class="gc-ico">${GAME_ICON[g.type]}</div><div class="gc-b">
      <div class="gc-top"><b>${esc(g.title)}</b><span class="st ${g.status === 'running' ? 'live' : g.status === 'lobby' ? 'planned' : 'ended'}">${g.status === 'lobby' ? 'Salon' : g.status === 'running' ? 'En jeu' : g.status === 'aborted' ? 'Annulée' : 'Terminée'}</span></div>
      <div class="muted small">${gameConfigLine(g)}${g.requireDiscord ? ' · Discord requis' : ''}</div>
      <div class="gc-players">${g.players.filter((p) => !p.left).map((p) => `<span class="chip ${p.online ? 'on' : ''}">${esc(p.pseudo)}</span>`).join('') || '<span class="muted small">Aucun joueur</span>'}</div>
      <div class="row">${g.status === 'lobby' ? (S.me ? `<button class="btn red sm" data-act="gJoin" data-id="${g.id}" ${can ? '' : 'disabled'}>${n >= g.maxPlayers ? 'Complet' : `Rejoindre (${n}/${g.maxPlayers})`}</button>` : '<button class="btn red sm" data-act="login">Se connecter pour jouer</button>') : ''}
      ${g.status !== 'lobby' ? `<button class="btn sm" data-act="watch" data-id="${g.id}">${g.status === 'running' ? 'Regarder' : 'Voir les résultats'}</button>` : ''}</div></div></div>`;
  }
  function gameHeader(g) {
    const ph = (PHASES[g.type] || {})[g.phase] || g.phase;
    const n = g.players.filter((p) => !p.left).length;
    return `<div class="g-head t-${g.type}"><div class="gh-l"><span class="gh-ico">${GAME_ICON[g.type]}</span><div><h2>${esc(g.title)}</h2><div class="muted small">${gameConfigLine(g)} · ${n}/${g.maxPlayers} joueurs</div></div></div>
      <div class="gh-r"><span class="phase">${esc(g.status === 'aborted' ? 'Annulée' : ph)}</span>${timer(g.deadline)}
      ${g.joined && (g.status === 'lobby' || g.status === 'running') ? `<button class="btn sm danger" data-act="gLeave" data-id="${g.id}">${g.status === 'lobby' ? 'Quitter le salon' : 'Abandonner'}</button>` : ''}</div></div>`;
  }
  function feedBox(g) {
    return g.feed.length ? `<div class="feed">${g.feed.slice().reverse().map((f) => `<div><span>${new Date(f.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>${esc(f.msg)}</div>`).join('')}</div>` : '';
  }
  function lobbyScreen(g) {
    const n = g.players.length;
    const hint = g.type === 'undercover' ? (n < g.maxPlayers ? `La partie démarre ${g.uc && g.uc.autoStart ? 'automatiquement ' : ''}quand ${g.maxPlayers} joueurs sont présents (ou quand le staff la lance).` : 'Lancement…')
      : g.type === 'art' ? 'Le staff lance la partie dès que tout le monde est là (2 joueurs minimum).' : 'Le staff lance la partie dès que les 2 joueurs sont là.';
    return `<div class="card lobby"><div class="lobby-players">${Array.from({ length: g.maxPlayers }, (_, i) => { const p = g.players[i]; return p ? `<div class="seat on ${p.me ? 'me' : ''}"><span class="av ph">${esc(p.pseudo[0].toUpperCase())}</span><b>${esc(p.pseudo)}</b><small>${p.online ? 'en ligne' : 'hors ligne'}${p.discord ? ' · Discord ✔' : ''}</small></div>` : '<div class="seat"><span class="av ph">?</span><small>Place libre</small></div>'; }).join('')}</div>
      <p class="center muted" style="margin-top:14px"><span class="spinner"></span> ${hint}</p>
      ${g.type === 'art' && g.art ? `<div class="rewards center-row">${g.art.rewards.map((r, i) => r ? `<span class="rw">${MEDAL[i]} ${fmt(r)} coins</span>` : '').join('')}</div>` : ''}
      ${g.type === 'undercover' && g.uc ? `<div class="rewards center-row"><span class="rw">🏆 ${fmt(g.uc.reward)} coins par gagnant</span></div>` : ''}
      ${g.type === 'deal' ? `<div class="rewards center-row"><span class="rw">💰 ${fmt(g.jackpot)} coins en jeu</span></div>` : ''}</div>`;
  }
  function resultsBox(g) {
    if (!g.results) return '';
    const w = g.results.winners;
    return `<div class="card results ${g.status === 'aborted' ? 'aborted' : ''}"><h2>${g.status === 'aborted' ? 'Partie annulée' : 'Fin de partie'}</h2><p>${esc(g.results.summary)}</p>
      ${w.length ? `<div class="winners">${w.map((x) => `<div class="winner"><span class="trophy">🏆</span><b>${esc(x.pseudo)}</b><span class="gain">+${fmt(x.amount)} coins</span><small>${esc(x.label)}${x.discord ? ' · mentionné sur Discord' : ''}</small></div>`).join('')}</div>` : ''}</div>`;
  }
  function gameScreen(g) {
    let body = '';
    if (g.status === 'lobby') body = lobbyScreen(g);
    else if (g.type === 'art') body = artScreen(g);
    else if (g.type === 'undercover') body = ucScreen(g);
    else body = dealScreen(g);
    return `<div class="game">${gameHeader(g)}${g.status !== 'lobby' && g.status !== 'running' ? resultsBox(g) : ''}${body}${feedBox(g)}</div>`;
  }

  /* ───── Black'ART ───── */
  function artScreen(g) {
    const a = g.art; const ph = g.phase;
    const strip = `<div class="art-strip"><span>Manche <b>${a.round}/${a.rounds}</b></span><span>Thème : <b>${esc(a.theme)}</b></span>${ph !== 'end' ? `<span class="word">Mot : <b>${esc(a.word)}</b></span>` : ''}</div>`;
    let main = '';
    if (ph === 'intro') main = `<div class="card art-intro"><small>Manche ${a.round} sur ${a.rounds} · ${esc(a.theme)}</small><div class="big-word">${esc(a.word)}</div><p>Prépare-toi à dessiner… ${timer(g.deadline)}</p></div>`;
    else if (ph === 'draw' || ph === 'collect') {
      main = g.joined
        ? `${bar(g.deadline, ph === 'draw' ? 80000 : 5000)}<div id="artSlot"></div><div class="row center-row">${ph === 'draw' ? (a.done ? '<span class="ok inline">Dessin envoyé ✔ En attente des autres…</span>' : '<button class="btn red" data-act="artDone">J’ai terminé</button>') : '<span class="muted"><span class="spinner"></span> Envoi des dessins…</span>'}</div>`
        : `<div class="card center"><div class="big-word sm">${esc(a.word)}</div><p>Les joueurs dessinent… <b>${a.submittedCount}</b> dessin(s) reçu(s).</p>${bar(g.deadline, 80000)}</div>`;
    } else if (ph === 'vote' || ph === 'reveal' || ph === 'end') {
      const voting = ph === 'vote';
      main = `<div class="card"><h3 class="m0">${voting ? (g.joined ? 'Vote pour ton dessin préféré' : 'Vote en cours…') : `Résultats — « ${esc(a.word)} »`}</h3>
        ${voting ? `<p>${a.votedCount} vote(s) · tu ne peux pas voter pour toi.</p>` : ''}
        ${a.gallery.length ? `<div class="gallery">${a.gallery.map((d) => `<figure class="draw ${voting && g.joined && !d.mine ? 'votable' : ''} ${a.myVote === d.idx ? 'picked' : ''} ${d.mine ? 'mine' : ''}" ${voting && g.joined && !d.mine ? `data-act="artVote" data-idx="${d.idx}"` : ''}>
          <img src="${esc(d.url)}" alt="Dessin de ${esc(d.pseudo)}" loading="lazy"><figcaption><b>${esc(d.pseudo)}${d.mine ? ' (toi)' : ''}</b>${d.votes !== null ? `<span class="votes">${d.votes} vote${d.votes > 1 ? 's' : ''}</span>` : a.myVote === d.idx ? '<span class="votes">Ton vote ✔</span>' : ''}</figcaption></figure>`).join('')}</div>` : '<p class="muted">Aucun dessin pour cette manche.</p>'}</div>`;
    }
    const side = `<div class="card side"><h3 class="m0">Scores</h3><ol class="ranking">${a.ranking.map((r) => `<li class="${r.me ? 'me' : ''}"><span class="pl">${r.place}</span><b>${esc(r.pseudo)}</b><span class="sc">${r.score} pt${r.score > 1 ? 's' : ''}</span></li>`).join('')}</ol>
      ${a.history.length ? `<h3>Manches</h3><ul class="hist">${a.history.map((h) => `<li><span>${h.round}.</span> ${esc(h.word)} ${h.top.length ? `— <b>${h.top.map(esc).join(', ')}</b>` : ''}</li>`).join('')}</ul>` : ''}
      <h3>Récompenses</h3><div class="rewards">${a.rewards.map((r, i) => r ? `<span class="rw">${MEDAL[i]} ${fmt(r)}</span>` : '').join('')}</div></div>`;
    return strip + `<div class="g-grid"><div>${main}</div>${side}</div>`;
  }

  /* Planche à dessin (élément conservé entre deux rendus) */
  const Art = (() => {
    const W = 800, H = 600;
    const COLORS = ['#111111', '#ffffff', '#7a7a85', '#e11d2e', '#ff7a1a', '#ffd21a', '#2ecc71', '#0f8a5f', '#1ec8ff', '#2463eb', '#7b3fe4', '#ff5fb0', '#8b5a2b', '#f2c6a0'];
    const SIZES = [4, 8, 16, 32];
    const el = document.createElement('div'); el.className = 'art-board';
    el.innerHTML = `<div class="art-tools">
      <div class="tg">${COLORS.map((c, i) => `<button type="button" class="sw ${i ? '' : 'on'}" data-color="${c}" style="--c:${c}" aria-label="Couleur ${c}"></button>`).join('')}</div>
      <div class="tg">${SIZES.map((s, i) => `<button type="button" class="sz ${i === 1 ? 'on' : ''}" data-size="${s}" aria-label="Taille ${s}"><i style="width:${Math.min(22, s / 1.4 + 3)}px;height:${Math.min(22, s / 1.4 + 3)}px"></i></button>`).join('')}</div>
      <div class="tg"><button type="button" class="tl on" data-tool="pen" title="Crayon">✏️</button><button type="button" class="tl" data-tool="eraser" title="Gomme">🧽</button><button type="button" class="tl" data-tool="fill" title="Pot de peinture">🪣</button>
      <button type="button" class="tl" data-cmd="undo" title="Annuler (Ctrl+Z)">↶</button><button type="button" class="tl" data-cmd="clear" title="Tout effacer">🗑</button></div></div>
      <div class="art-canvas"><canvas width="${W}" height="${H}"></canvas><div class="art-lock">Dessin envoyé ✔</div></div>`;
    const cv = el.querySelector('canvas'); const cx = cv.getContext('2d', { willReadFrequently: true });
    let color = COLORS[0], size = 8, tool = 'pen', down = false, last = null, undo = [], key = null, dirty = false, locked = false, sent = null;
    function reset(k) { key = k; cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, H); undo = []; dirty = false; sent = null; }
    reset(null);
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height]; };
    const snap = () => { undo.push(cx.getImageData(0, 0, W, H)); if (undo.length > 25) undo.shift(); };
    function line(a, b) {
      cx.strokeStyle = tool === 'eraser' ? '#ffffff' : color; cx.lineWidth = tool === 'eraser' ? size * 2 : size; cx.lineCap = 'round'; cx.lineJoin = 'round';
      cx.beginPath(); cx.moveTo(a[0], a[1]); cx.lineTo(b[0] + 0.01, b[1]); cx.stroke();
    }
    function fill(x, y) {
      x = Math.floor(x); y = Math.floor(y); if (x < 0 || y < 0 || x >= W || y >= H) return;
      const img = cx.getImageData(0, 0, W, H); const d = new Uint32Array(img.data.buffer);
      const target = d[y * W + x];
      const c = color.match(/\w\w/g).map((h) => parseInt(h, 16)); const rep = (255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0];
      if (target === rep) return;
      const near = (v) => { const dr = (v & 255) - (target & 255), dg = ((v >> 8) & 255) - ((target >> 8) & 255), db = ((v >> 16) & 255) - ((target >> 16) & 255); return dr * dr + dg * dg + db * db < 2400; };
      const st = [[x, y]];
      while (st.length) {
        let [px, py] = st.pop(); let i = py * W + px;
        while (px >= 0 && near(d[i])) { px--; i--; }
        px++; i++; let up = false, dn = false;
        while (px < W && near(d[i])) {
          d[i] = rep;
          if (py > 0) { if (near(d[i - W])) { if (!up) { st.push([px, py - 1]); up = true; } } else up = false; }
          if (py < H - 1) { if (near(d[i + W])) { if (!dn) { st.push([px, py + 1]); dn = true; } } else dn = false; }
          px++; i++;
        }
      }
      cx.putImageData(img, 0, 0);
    }
    cv.addEventListener('pointerdown', (e) => {
      if (locked || e.button > 0) return;
      e.preventDefault(); snap(); dirty = true;
      const p = pos(e);
      if (tool === 'fill') { fill(p[0], p[1]); return; }
      down = true; last = p; cv.setPointerCapture(e.pointerId); line(p, p);
    });
    cv.addEventListener('pointermove', (e) => {
      if (!down) return;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of evs) { const p = pos(ev); line(last, p); last = p; }
    });
    const up = () => { down = false; };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('lostpointercapture', up);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b || locked) return;
      if (b.dataset.color) { color = b.dataset.color; if (tool === 'eraser') tool = 'pen'; el.querySelectorAll('.sw').forEach((x) => x.classList.toggle('on', x === b)); el.querySelectorAll('.tl[data-tool]').forEach((x) => x.classList.toggle('on', x.dataset.tool === tool)); }
      if (b.dataset.size) { size = Number(b.dataset.size); el.querySelectorAll('.sz').forEach((x) => x.classList.toggle('on', x === b)); }
      if (b.dataset.tool) { tool = b.dataset.tool; el.querySelectorAll('.tl[data-tool]').forEach((x) => x.classList.toggle('on', x === b)); }
      if (b.dataset.cmd === 'undo' && undo.length) cx.putImageData(undo.pop(), 0, 0);
      if (b.dataset.cmd === 'clear' && confirm('Effacer tout le dessin ?')) { snap(); cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, H); }
    });
    document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'z' && el.isConnected && !locked && undo.length) { e.preventDefault(); cx.putImageData(undo.pop(), 0, 0); } });
    return {
      el,
      get sent() { return sent; }, set sent(v) { sent = v; },
      ensure(k) { if (k !== key) reset(k); },
      lock(b) { locked = b; el.classList.toggle('locked', b); },
      key: () => key, dirty: () => dirty,
      data: () => cv.toDataURL('image/jpeg', 0.78)
    };
  })();
  function mountArt() {
    const slot = $('#artSlot'); if (!slot) return;
    const g = myGame(); if (!g || g.type !== 'art') return;
    Art.ensure(`${g.id}:${g.art.round}:${g.art.word}`);
    Art.lock(g.phase !== 'draw' || g.art.done);
    slot.replaceWith(Art.el);
  }
  async function sendDrawing(g) {
    const k = Art.key();
    if (Art.sent === k) return true;
    Art.sent = k;
    try { await api(`/api/games/${g.id}/action`, 'POST', { act: 'draw', image: Art.data() }); return true; }
    catch (x) { Art.sent = null; toast(x.message, 'error'); return false; }
  }
  function autoSubmitDrawing() {
    const g = myGame();
    if (!g || g.type !== 'art' || g.phase !== 'collect' || g.art.submitted) return;
    if (Art.key() !== `${g.id}:${g.art.round}:${g.art.word}` || !Art.dirty()) return;
    sendDrawing(g);
  }

  /* ───── Undercover ───── */
  function ucScreen(g) {
    const u = g.uc; const ph = g.phase; const meP = u.me;
    const secret = meP ? `<div class="uc-secret ${S.ucShow ? 'show' : ''}" data-act="ucToggle" role="button" tabindex="0">
        <div class="face back"><span>🔒</span><b>Ton mot secret</b><small>Touche pour l’afficher (cache ton écran !)</small></div>
        <div class="face front">${meP.mrwhite ? '<small>Tu es</small><b>Mr. White</b><small>Tu n’as pas de mot : écoute et bluffe !</small>' : `<small>Ton mot</small><b>${esc(meP.word)}</b><small>${meP.role ? 'Rôle : ' + ROLE[meP.role] : 'Civil ou Undercover ? À toi de deviner…'}</small>`}</div>
      </div>${!meP.alive && g.status === 'running' ? '<div class="notice">Tu as été éliminé(e) : tu peux suivre la partie mais plus voter.</div>' : ''}` : '';
    const voting = ph === 'vote' && meP && meP.alive;
    const players = `<div class="uc-players">${u.players.map((p) => `<div class="ucp ${p.alive ? '' : 'dead'} ${p.speaking ? 'speaking' : ''} ${p.me ? 'me' : ''} ${u.myVote === p.pseudo ? 'picked' : ''}">
      <span class="av ph">${esc(p.pseudo[0].toUpperCase())}</span><b>${esc(p.pseudo)}${p.me ? ' (toi)' : ''}</b>
      <small>${p.left ? 'a quitté' : p.role ? ROLE[p.role] : p.alive ? (p.online ? 'en ligne' : 'hors ligne') : 'éliminé'}</small>
      ${p.voted ? '<i class="voted">✔ a voté</i>' : ''}
      ${voting && p.alive && !p.me ? `<button class="btn sm ${u.myVote === p.pseudo ? 'red' : ''}" data-act="ucVote" data-idx="${p.idx}">${u.myVote === p.pseudo ? 'Ton vote' : 'Voter'}</button>` : ''}</div>`).join('')}</div>`;
    let panel = '';
    if (ph === 'reveal') panel = `<div class="card center"><h3 class="m0">Mémorise ton mot</h3><p>Le tour des indices commence dans ${timer(g.deadline)}.</p>${u.counts ? `<div class="rewards center-row"><span class="rw">👥 ${u.counts.civil} civil(s)</span><span class="rw">🕵️ ${u.counts.undercover} undercover</span>${u.counts.mrwhite ? '<span class="rw">❔ 1 Mr. White</span>' : ''}</div>` : ''}</div>`;
    else if (ph === 'clues') {
      const cur = u.order[u.turn];
      panel = `<div class="card"><div class="turnbar">${u.order.map((n, i) => `<span class="${i === u.turn ? 'cur' : i < u.turn ? 'past' : ''}">${esc(n)}</span>`).join('')}</div>
        ${u.myTurn ? `<form data-form="ucClue" data-id="${g.id}" class="joinbox clue"><input name="text" maxlength="40" placeholder="Ton indice (un mot ou une courte phrase)" autocomplete="off" required autofocus><button class="btn red" type="submit">Envoyer</button></form><p class="muted small">À toi ! ${timer(g.deadline)} — ne donne pas ton mot.</p>`
          : `<p>Au tour de <b style="color:#fff">${esc(cur || '…')}</b> ${timer(g.deadline)}</p>`}${bar(g.deadline, 40000)}</div>`;
    } else if (ph === 'vote') panel = `<div class="card"><h3 class="m0">Qui est l’imposteur ?</h3><p>${u.votedCount}/${u.aliveCount} votes · ${timer(g.deadline)} ${meP && meP.alive ? '— clique sur « Voter » sous un joueur.' : ''}</p>${bar(g.deadline, 60000)}</div>`;
    else if ((ph === 'elim' || ph === 'mrwhite') && u.last) {
      const L = u.last;
      panel = `<div class="card elim ${L.tie ? '' : 'r-' + L.role}">${L.tie ? '<h3 class="m0">Égalité !</h3><p>Personne n’est éliminé ce tour-ci.</p>'
        : `<h3 class="m0">${esc(L.pseudo)} est éliminé(e)</h3><div class="role-reveal">${ROLE[L.role]}</div>${L.word ? `<p>Son mot : <b style="color:#fff">${esc(L.word)}</b></p>` : ''}`}
        ${L.tally && L.tally.length ? `<div class="rewards">${L.tally.map((t) => `<span class="rw">${esc(t.pseudo)} · ${t.votes} vote${t.votes > 1 ? 's' : ''}</span>`).join('')}</div>` : ''}
        ${ph === 'mrwhite' ? (u.mwTurn ? `<form data-form="ucGuess" data-id="${g.id}" class="joinbox clue" style="margin-top:12px"><input name="text" maxlength="40" placeholder="Devine le mot des civils" autocomplete="off" required autofocus><button class="btn red" type="submit">Deviner</button></form><p class="muted small">Dernière chance ! ${timer(g.deadline)}</p>` : `<p>Mr. White tente de deviner le mot des civils… ${timer(g.deadline)}</p>`)
          : u.mwGuess !== null && L.role === 'mrwhite' ? `<p>Mr. White a proposé : <b>${esc(u.mwGuess || '—')}</b> (raté)</p>` : ''}</div>`;
    } else if (ph === 'end' && u.words) {
      panel = `<div class="card center"><h3 class="m0">${{ civils: 'Les Civils gagnent !', undercover: 'Les Undercovers gagnent !', mrwhite: 'Mr. White gagne !' }[u.winner] || 'Fin de partie'}</h3>
        <div class="rewards center-row"><span class="rw">Mot civil : <b>${esc(u.words.civil)}</b></span><span class="rw">Mot undercover : <b>${esc(u.words.undercover)}</b></span></div></div>`;
    }
    if (u.words && g.status === 'running') panel += `<div class="notice">Vue staff : civils « ${esc(u.words.civil)} » · undercover « ${esc(u.words.undercover)} »</div>`;
    const byRound = {};
    u.clues.forEach((c) => { (byRound[c.round] = byRound[c.round] || []).push(c); });
    const clues = Object.keys(byRound).length ? `<div class="card side"><h3 class="m0">Indices</h3>${Object.keys(byRound).sort((a, b) => b - a).map((r) => `<div class="clue-round"><small>Tour ${r}</small>${byRound[r].map((c) => `<div class="cl"><b>${esc(c.pseudo)}</b><span>${c.text === null ? '<i class="muted">pas d’indice</i>' : esc(c.text)}</span></div>`).join('')}</div>`).join('')}</div>` : `<div class="card side"><h3 class="m0">Indices</h3><p class="muted">Les indices apparaîtront ici.</p></div>`;
    return `${secret}<div class="g-grid"><div>${panel}${players}</div>${clues}</div>`;
  }

  /* ───── Voler ou partager ───── */
  (function stealStyle() {
    const st = document.createElement('style');
    st.textContent = `
.ss{max-width:680px;margin:0 auto;text-align:center}
.ss-vs{display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap;margin-bottom:6px}
.ss-p{padding:8px 18px;border-radius:999px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);font-weight:800;font-size:15px;display:inline-flex;align-items:center;gap:8px}
.ss-p.me{border-color:var(--red-hi,#ff4d4d);box-shadow:0 0 0 3px rgba(255,77,77,.12)}
.ss-p .dot{width:9px;height:9px;border-radius:50%;background:#6b6b75}
.ss-p.ok .dot{background:#2ecc71;box-shadow:0 0 8px #2ecc71}
.ss-p.think .dot{background:#f5a623;animation:ssPulse 1s infinite}
.ss-x{font-weight:900;color:#8a8a95;letter-spacing:.1em}
.ss-pot{margin:18px 0 4px}
.ss-pot small{display:block;letter-spacing:.28em;text-transform:uppercase;color:#9a9aa5;font-size:12px}
.ss-pot b{display:block;font-size:clamp(46px,13vw,92px);line-height:1.05;font-weight:900;margin:6px 0;background:linear-gradient(180deg,#fff2b0,#f5a623 70%,#c77d0a);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 4px 18px rgba(245,166,35,.35))}
.ss-pot span{color:#c9c9d2;font-weight:700}
.ss-choices{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:22px 0 10px}
@media(max-width:540px){.ss-choices{grid-template-columns:1fr}}
.ss-btn{cursor:pointer;border:2px solid;border-radius:20px;padding:24px 12px;color:#fff;font:inherit;transition:transform .15s,box-shadow .2s,filter .2s;position:relative;overflow:hidden}
.ss-btn:hover{transform:translateY(-4px) scale(1.02);filter:brightness(1.12)}
.ss-btn:active{transform:scale(.98)}
.ss-btn .ic{font-size:50px;display:block;line-height:1}
.ss-btn b{display:block;font-size:24px;text-transform:uppercase;letter-spacing:.08em;margin-top:8px}
.ss-btn small{display:block;opacity:.85;margin-top:5px;font-size:13px}
.ss-share{background:linear-gradient(160deg,rgba(46,204,113,.3),rgba(46,204,113,.07));border-color:rgba(46,204,113,.75)}
.ss-share:hover{box-shadow:0 8px 30px rgba(46,204,113,.28)}
.ss-steal{background:linear-gradient(160deg,rgba(230,40,40,.4),rgba(230,40,40,.08));border-color:rgba(255,77,77,.85)}
.ss-steal:hover{box-shadow:0 8px 30px rgba(255,60,60,.32)}
.ss-lock{margin:22px auto 8px;padding:20px;border-radius:18px;border:2px solid rgba(255,255,255,.18);background:rgba(255,255,255,.05);max-width:420px}
.ss-lock .ic{font-size:44px;display:block}
.ss-lock b{display:block;font-size:20px;text-transform:uppercase;letter-spacing:.08em;margin:4px 0}
.ss-lock p{margin:6px 0 0;color:#c9c9d2}
.ss-time{margin:6px 0 0;color:#9a9aa5;font-size:13px}
.ss-rules{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:20px;text-align:center}
@media(max-width:540px){.ss-rules{grid-template-columns:1fr}}
.ss-rules div{padding:12px 8px;border-radius:14px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);font-size:13px;color:#c9c9d2}
.ss-rules div b{display:block;font-size:20px;margin-bottom:4px;color:#fff}
.ss-head{font-size:clamp(24px,6vw,36px);font-weight:900;text-transform:uppercase;letter-spacing:.05em;margin:8px 0 18px;animation:ssIn .5s both}
.ss-res{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:10px 0}
@media(max-width:540px){.ss-res{grid-template-columns:1fr}}
.ss-card{padding:22px 12px;border-radius:20px;border:2px solid rgba(255,255,255,.14);background:rgba(255,255,255,.05);animation:ssIn .6s both}
.ss-card:nth-child(2){animation-delay:.25s}
.ss-card .ic{font-size:48px;display:block}
.ss-card .nm{font-weight:900;font-size:18px;margin-top:6px}
.ss-card .ch{margin:6px 0;text-transform:uppercase;letter-spacing:.08em;font-weight:800;font-size:14px}
.ss-card .gn{font-size:28px;font-weight:900;margin-top:8px}
.ss-card.win{border-color:#f5a623;background:linear-gradient(160deg,rgba(245,166,35,.22),rgba(245,166,35,.04));box-shadow:0 0 30px rgba(245,166,35,.25)}
.ss-card.win .gn{color:#ffd45e}
.ss-card.lose{opacity:.78}
.ss-card.lose .gn{color:#ff6b6b}
@keyframes ssIn{from{opacity:0;transform:scale(.7) translateY(14px)}to{opacity:1;transform:none}}
@keyframes ssPulse{0%,100%{opacity:1}50%{opacity:.35}}
`;
    document.head.appendChild(st);
  })();
  function dealScreen(g) {
    const D = g.deal;
    const rules = '<div class="ss-rules"><div><b>🤝 + 🤝</b>Chacun repart avec 50 %</div><div><b>🗡️ + 🤝</b>Le voleur prend tout</div><div><b>🗡️ + 🗡️</b>Personne ne gagne rien</div></div>';
    const pot = `<div class="ss-pot"><small>Somme en jeu</small><b>💰 ${fmt(D.jackpot)}</b><span>coins</span></div>`;
    if (D.result) {
      const head = { both_steal: '💥 Double trahison', both_share: '🤝 Partage équitable', steal: '🗡️ Trahison !' }[D.result.outcome] || 'Résultat';
      const me = D.result.players.find((p) => p.me);
      const sub = me ? (me.gain > 0 ? `<p class="ss-time" style="font-size:16px;color:#ffd45e">Tu remportes ${fmt(me.gain)} coins !</p>` : '<p class="ss-time" style="font-size:16px">Tu repars les mains vides.</p>') : '';
      return `<div class="card ss"><div class="ss-head">${head}</div>${sub}
        <div class="ss-res">${D.result.players.map((p) => `<div class="ss-card ${p.gain > 0 ? 'win' : 'lose'}"><span class="ic">${p.choice === 'steal' ? '🗡️' : '🤝'}</span><div class="nm">${esc(p.pseudo)}${p.me ? ' (toi)' : ''}</div><div class="ch">${p.choice === 'steal' ? 'A volé' : 'A partagé'}</div><div class="gn">${p.gain > 0 ? '+' + fmt(p.gain) : '0'}</div></div>`).join('')}</div></div>`;
    }
    const pill = (p) => `<span class="ss-p ${p.me ? 'me' : ''} ${p.chosen ? 'ok' : 'think'}"><i class="dot"></i>${esc(p.pseudo)}${p.me ? ' (toi)' : ''}</span>`;
    const vs = `<div class="ss-vs">${D.players.map(pill).join('<span class="ss-x">VS</span>')}</div>`;
    const meP = D.players.find((p) => p.me);
    if (!meP) {
      return `<div class="card ss">${vs}${pot}<p class="ss-time">Chaque joueur choisit en secret… ${timer(g.deadline)}</p>${rules}</div>`;
    }
    const mine = D.me && D.me.choice;
    const other = D.players.find((p) => !p.me);
    const body = mine
      ? `<div class="ss-lock"><span class="ic">${mine === 'steal' ? '🗡️' : '🤝'}</span><b>${mine === 'steal' ? 'Tu as choisi de voler' : 'Tu as choisi de partager'}</b><p><span class="spinner"></span> ${other ? esc(other.pseudo) + (other.chosen ? ' a choisi : révélation…' : ' réfléchit encore…') : ''}</p></div>`
      : `<div class="ss-choices"><button class="ss-btn ss-share" data-act="dealChoose" data-id="${g.id}" data-choice="share"><span class="ic">🤝</span><b>Partager</b><small>50 % chacun si l’autre partage aussi</small></button>
        <button class="ss-btn ss-steal" data-act="dealChoose" data-id="${g.id}" data-choice="steal"><span class="ic">🗡️</span><b>Voler</b><small>Tout pour toi… ou rien si l’autre vole aussi</small></button></div>
        <p class="ss-time">Choix secret et définitif · ${timer(g.deadline)} (sans réponse : « partager »)</p>`;
    return `<div class="card ss">${vs}${pot}${body}${rules}</div>`;
  }

  /* ═════════════ STAFF ═════════════ */
  const STABS = [['events', 'Events'], ['games', 'Mini-jeux'], ['codes', 'Codes de party'], ['lots', 'Lots'], ['coins', 'Coins'], ['orders', 'Commandes'], ['logs', 'Journal'], ['settings', 'Paramètres']];
  function staffTab() {
    if (!S.staff) return '<div class="empty">Chargement du panneau staff…</div>';
    const pending = S.staff.redemptions.filter((r) => r.status === 'pending').length;
    const live = S.games ? S.games.games.filter((g) => g.status === 'lobby' || g.status === 'running').length : 0;
    const nav = `<div class="subtabs">${STABS.map(([k, l]) => `<button class="btn sm ${S.sTab === k ? 'red' : ''}" data-stab="${k}">${l}${k === 'orders' && pending ? ` (${pending})` : ''}${k === 'games' && live ? ` (${live})` : ''}</button>`).join('')}</div>`;
    return nav + ({ events: sEvents, games: sGames, codes: sCodes, lots: sLots, coins: sCoins, orders: sOrders, logs: sLogs, settings: sSettings })[S.sTab]();
  }
  function sEvents() {
    const st = S.staff;
    return `<div class="card"><h2>Créer un event</h2><form data-form="createEvent">
      <label class="f">Titre</label><input name="title" maxlength="80" required placeholder="Ex. Undercover du samedi">
      <label class="f">Description</label><textarea name="description" maxlength="600"></textarea>
      <div class="grid2"><div><label class="f">Date et heure (optionnel)</label><input type="datetime-local" name="startsAt"></div><div></div></div>
      <div class="grid3"><div><label class="f">🥇 1er (coins)</label><input type="number" name="reward1" min="0" value="500"></div><div><label class="f">🥈 2e (coins)</label><input type="number" name="reward2" min="0" value="250"></div><div><label class="f">🥉 3e (coins)</label><input type="number" name="reward3" min="0" value="100"></div></div>
      <div class="row"><button class="btn red" type="submit">Créer l’event</button></div></form></div>
      ${st.events.length ? st.events.map(sEventCard).join('') : '<div class="card empty">Aucun event créé.</div>'}`;
  }
  function sEventCard(e) {
    const opts = (i) => `<select name="p${i}"><option value="">— ${MEDAL[i]} ${i + 1}${i ? 'e' : 'er'} —</option>${e.participants.map((p) => `<option value="${esc(p.email)}">${esc(p.pseudo)}</option>`).join('')}</select>`;
    return `<div class="card"><span class="st ${e.status}">${STATUS[e.status]}</span><h2 style="margin-top:8px">${esc(e.title)}</h2>
      <p>${e.startsAt ? '🗓 ' + esc(fdate(e.startsAt)) + ' · ' : ''}👥 ${e.count} joueur${e.count > 1 ? 's' : ''} · Récompenses : ${e.rewards.map((r, i) => `${MEDAL[i]} ${fmt(r)}`).join(' · ')}</p>
      <div class="row">
        ${e.status === 'planned' ? `<button class="btn red sm" data-act="evStart" data-id="${e.id}">▶ Lancer l’event</button>` : ''}
        ${e.status === 'live' ? `<button class="btn danger sm" data-act="evStop" data-id="${e.id}">■ Arrêter l’event</button>` : ''}
        ${e.status !== 'ended' ? `<button class="btn sm" data-act="mkCode" data-id="${e.id}">+ Code de party</button>` : ''}
        <button class="btn danger sm" data-act="evDel" data-id="${e.id}">Supprimer</button></div>
      ${e.participants.length ? `<details data-k="ev${e.id}" style="margin-top:12px"><summary class="muted" style="cursor:pointer">Joueurs inscrits (${e.count})</summary><div class="scroll"><table class="t"><tr><th>Pseudo</th><th>Email</th><th>Code utilisé</th></tr>${e.participants.map((p) => `<tr><td><b>${esc(p.pseudo)}</b></td><td>${esc(p.email)}</td><td><span class="codechip">${esc(p.code)}</span></td></tr>`).join('')}</table></div></details>` : ''}
      ${e.status !== 'planned' && !e.podiumDone && e.participants.length ? `<form data-form="podium" data-id="${e.id}" style="margin-top:12px"><h3>Valider le podium (distribue les coins et termine l’event)</h3><div class="grid3">${opts(0)}${opts(1)}${opts(2)}</div><div class="row"><button class="btn red sm" type="submit">Valider le podium</button></div></form>` : ''}
      ${e.podiumDone && e.podium ? `<div class="ok">Podium validé : ${e.podium.map((p, i) => `${MEDAL[i]} ${esc(p.pseudo)} (+${fmt(p.coins)})`).join(' · ')}</div>` : ''}</div>`;
  }

  /* ───── Staff : mini-jeux ───── */
  function sGames() {
    const st = S.staff; const G = S.games;
    const themes = (sel) => st.themes.map((t) => `<option value="${t.key}" ${t.key === sel ? 'selected' : ''}>${esc(t.label)}</option>`).join('');
    const discordOpt = `<label class="chk"><input type="checkbox" name="requireDiscord" ${st.settings.discordOAuth ? 'checked' : 'disabled'}> Discord lié obligatoire${st.settings.discordOAuth ? '' : ' (OAuth non configuré)'}</label>`;
    const create = `<div class="gcreate">
      <form class="card gform t-art" data-form="gCreate" data-id="art"><div class="gf-h"><span>🎨</span><h2>Black'ART</h2></div><p class="small">80 s de dessin par manche, les joueurs votent pour le meilleur dessin.</p>
        <div class="grid2"><div><label class="f">Manches</label><select name="rounds"><option value="2">2 manches</option><option value="3" selected>3 manches</option><option value="4">4 manches</option></select></div>
        <div><label class="f">Joueurs max</label><input type="number" name="maxPlayers" min="2" max="16" value="12"></div></div>
        <label class="f">Thème</label><select name="theme">${themes('classique')}</select>
        <div class="grid3"><div><label class="f">🥇 1er</label><input type="number" name="reward1" min="0" value="2000"></div><div><label class="f">🥈 2e</label><input type="number" name="reward2" min="0" value="1000"></div><div><label class="f">🥉 3e</label><input type="number" name="reward3" min="0" value="500"></div></div>
        ${discordOpt}<div class="row"><button class="btn red" type="submit">Ouvrir le salon</button></div></form>
      <form class="card gform t-undercover" data-form="gCreate" data-id="undercover"><div class="gf-h"><span>🕵️</span><h2>Undercover</h2></div><p class="small">Rôles et mots distribués automatiquement, indices, votes, éliminations.</p>
        <label class="f">Nombre de joueurs</label><select name="size">${st.ucSizes.map((n) => `<option value="${n}" ${n === 4 ? 'selected' : ''}>${n} joueurs${n === 8 ? ' (2 undercovers + Mr. White)' : ''}</option>`).join('')}</select>
        <label class="f">Thème</label><select name="theme">${themes('classique')}</select>
        <label class="f">Coins par gagnant</label><input type="number" name="reward" min="0" value="1000">
        <label class="chk"><input type="checkbox" name="autoStart" checked> Lancer automatiquement quand le salon est complet</label>
        ${discordOpt}<div class="row"><button class="btn red" type="submit">Ouvrir le salon</button></div></form>
      <form class="card gform t-deal" data-form="gCreate" data-id="deal"><div class="gf-h"><span>💰</span><h2>Voler ou partager</h2></div><p class="small">2 joueurs, un choix secret chacun. Deux voleurs : tout perdu. Deux partageurs : 50 % chacun. Un seul voleur : il prend tout.</p>
        <div><label class="f">Somme en jeu (coins)</label><input type="number" name="jackpot" min="2" max="1000000" value="1000" required></div>
        ${discordOpt}<div class="row"><button class="btn red" type="submit">Ouvrir le salon</button></div></form></div>`;
    const list = G ? G.games : [];
    const ctrl = list.length ? list.map(sGameCard).join('') : '<div class="card empty">Aucune partie. Ouvre un salon ci-dessus : il apparaît instantanément dans l’onglet Mini-jeux des joueurs.</div>';
    const hist = st.gameHistory.length ? `<div class="card"><h2 style="font-size:26px">Historique des parties</h2><div class="scroll"><table class="t"><tr><th>Fin</th><th>Jeu</th><th>Joueurs</th><th>Gagnants</th></tr>${st.gameHistory.map((h) => `<tr><td>${fshort(h.endedAt)}</td><td><b>${esc(h.title)}</b></td><td class="muted">${h.players.map((p) => esc(p.pseudo) + (p.left ? ' (parti)' : '')).join(', ')}</td><td>${h.winners.length ? h.winners.map((w) => `${esc(w.pseudo)} <b class="num-i">+${fmt(w.amount)}</b>${w.discord ? ' <span title="Mentionné sur Discord">🔔</span>' : ''}`).join('<br>') : '<span class="muted">—</span>'}</td></tr>`).join('')}</table></div></div>` : '';
    const wh = st.settings.webhook.configured ? '' : '<div class="notice">Aucun webhook Discord configuré : les gagnants ne seront pas annoncés. <a href="#" data-stab="settings">Configurer →</a></div>';
    return wh + create + `<h3 class="section-t">Parties</h3>` + ctrl + hist;
  }
  function sGameCard(g) {
    const ph = (PHASES[g.type] || {})[g.phase] || g.phase;
    const running = g.status === 'running', lobby = g.status === 'lobby';
    return `<div class="card sgame t-${g.type}"><div class="sg-h"><span class="gh-ico">${GAME_ICON[g.type]}</span><div><b>${esc(g.title)}</b> <span class="muted small">#${g.id} · ${gameConfigLine(g)}</span><div class="small"><span class="st ${running ? 'live' : lobby ? 'planned' : 'ended'}">${lobby ? 'Salon' : running ? 'En jeu' : g.status === 'aborted' ? 'Annulée' : 'Terminée'}</span> ${running ? esc(ph) : ''} ${timer(g.deadline)}</div></div></div>
      <div class="sg-players">${g.players.map((p) => `<span class="chip ${p.online ? 'on' : ''} ${p.left ? 'left' : ''}">${esc(p.pseudo)}${p.discord ? ' 🔔' : ''}${(lobby || running) && !p.left ? ` <button class="x" data-act="gKick" data-id="${g.id}" data-email="${esc(p.email)}" title="Retirer">×</button>` : ''}</span>`).join('') || '<span class="muted small">En attente de joueurs…</span>'}</div>
      <div class="row">
        ${lobby ? `<button class="btn red sm" data-act="gStaff" data-op="start" data-id="${g.id}">▶ Lancer la partie</button>` : ''}
        ${running && g.type !== 'deal' ? `<button class="btn sm" data-act="gStaff" data-op="skip" data-id="${g.id}">⏭ Passer l’étape</button>` : ''}
        ${running ? `<button class="btn sm" data-act="gStaff" data-op="extend" data-id="${g.id}">+20 s</button>` : ''}
        ${running && g.type === 'art' && (g.phase === 'intro' || g.phase === 'draw') ? `<button class="btn sm" data-act="gStaff" data-op="newword" data-id="${g.id}">🔄 Autre mot</button>` : ''}
        ${running && g.type !== 'deal' ? `<button class="btn sm" data-act="gStaff" data-op="finish" data-id="${g.id}">🏁 Terminer et distribuer</button>` : ''}
        <button class="btn sm" data-act="watch" data-id="${g.id}">👁 Écran de jeu</button>
        ${lobby || running ? `<button class="btn danger sm" data-act="gStaff" data-op="abort" data-id="${g.id}">Annuler</button>` : `<button class="btn sm" data-act="gStaff" data-op="close" data-id="${g.id}">Fermer</button>`}
      </div>${g.results ? `<div class="ok">${esc(g.results.summary)}${g.results.winners.length ? '<br>' + g.results.winners.map((w) => `🏆 ${esc(w.pseudo)} +${fmt(w.amount)}`).join(' · ') : ''}</div>` : ''}</div>`;
  }
  function sSettings() {
    const s = S.staff.settings; const w = s.webhook;
    return `<div class="card"><div class="dc-h">${DISCORD_SVG}<h2>Webhook Discord</h2>${w.configured ? '<span class="pill ok-pill">Actif</span>' : '<span class="pill">Non configuré</span>'}</div>
      <p>À la fin de chaque mini-jeu (et à la validation d’un podium), un message annonce les gagnants dans ton salon avec une <b style="color:#fff">vraie mention</b> <code>&lt;@ID&gt;</code> quand leur Discord est lié.</p>
      ${w.configured ? `<div class="ok">Webhook « ${esc(w.name)} »${w.channelId ? ` · salon ${esc(w.channelId)}` : ''} · modifié le ${fshort(w.updatedAt)}<br><span class="small">Par sécurité, l’URL n’est jamais réaffichée.</span></div>` : ''}
      <form data-form="webhook"><label class="f">${w.configured ? 'Remplacer par une nouvelle URL' : 'URL du webhook'}</label><input name="url" type="password" autocomplete="off" placeholder="https://discord.com/api/webhooks/…" required>
      <p class="small muted">Discord → Paramètres du salon → Intégrations → Webhooks → Nouveau webhook → Copier l’URL.</p>
      <div class="row"><button class="btn red" type="submit">Enregistrer</button>${w.configured ? '<button class="btn" type="button" data-act="whTest">Envoyer un test</button><button class="btn danger" type="button" data-act="whDel">Supprimer</button>' : ''}</div></form></div>
      <div class="card"><div class="dc-h">${DISCORD_SVG}<h2>Connexion Discord (OAuth2)</h2>${s.discordOAuth ? '<span class="pill ok-pill">Active</span>' : '<span class="pill">Désactivée</span>'}</div>
      ${s.discordOAuth ? `<p>Les joueurs peuvent lier leur compte depuis « Mon profil ». URL de redirection : <code>${esc(s.redirectUri)}</code></p>`
        : `<p>Pas de bot nécessaire. Crée une application sur <b>discord.com/developers/applications</b>, onglet OAuth2 : ajoute l’URL de redirection <code>${esc(location.origin)}/api/discord/callback</code>, puis renseigne dans le fichier <code>.env</code> du serveur :</p><pre>DISCORD_CLIENT_ID=…\nDISCORD_CLIENT_SECRET=…\nDISCORD_REDIRECT_URI=${esc(location.origin)}/api/discord/callback</pre><p>Redémarre ensuite le serveur.</p>`}</div>`;
  }
  function sCodes() {
    const st = S.staff; const open = st.events.filter((e) => e.status !== 'ended');
    return `<div class="card"><h2>Créer un code de party</h2>${open.length ? `<form data-form="createCode"><div class="grid3">
      <div><label class="f">Event</label><select name="eventId" required>${open.map((e) => `<option value="${e.id}">${esc(e.title)}</option>`).join('')}</select></div>
      <div><label class="f">Utilisations max (0 = illimité)</label><input type="number" name="maxUses" min="0" value="0"></div>
      <div><label class="f">Code perso (optionnel)</label><input name="code" maxlength="12" placeholder="Auto" style="text-transform:uppercase"></div></div>
      <div class="row"><button class="btn red" type="submit">Générer le code</button></div></form>` : '<p>Crée d’abord un event.</p>'}</div>
      <div class="card"><h2 style="font-size:26px">Codes</h2>${st.codes.length ? `<div class="scroll"><table class="t"><tr><th>Code</th><th>Event</th><th>Utilisations</th><th>État</th><th></th></tr>${st.codes.map((c) => `<tr><td><span class="codechip">${esc(c.code)}</span></td><td>${esc(c.eventTitle)}</td><td>${c.uses}${c.maxUses ? ' / ' + c.maxUses : ' / ∞'}</td><td>${c.active ? 'Actif' : 'Révoqué'}</td><td style="text-align:right"><button class="btn sm" data-act="copy" data-code="${esc(c.code)}">Copier</button> <button class="btn sm ${c.active ? 'danger' : ''}" data-act="toggleCode" data-code="${esc(c.code)}">${c.active ? 'Révoquer' : 'Réactiver'}</button></td></tr>`).join('')}</table></div>` : '<p>Aucun code.</p>'}</div>`;
  }
  function sLots() {
    const st = S.staff;
    return `<div class="card"><h2>Ajouter un lot</h2><form data-form="createLot">
      <div class="grid3"><div><label class="f">Nom</label><input name="name" maxlength="60" required></div><div><label class="f">Prix (coins)</label><input type="number" name="cost" min="0" value="500" required></div><div><label class="f">Stock (-1 = illimité)</label><input type="number" name="stock" min="-1" value="-1" required></div></div>
      <label class="f">Description</label><input name="description" maxlength="300">
      <div class="row"><button class="btn red" type="submit">Ajouter</button></div></form></div>
      <div class="card"><h2 style="font-size:26px">Lots</h2>${st.lots.length ? st.lots.map((l) => `<form class="lotedit" data-form="saveLot" data-id="${l.id}">
        <div><label class="f">Nom</label><input name="name" value="${esc(l.name)}" maxlength="60" required></div>
        <div><label class="f">Prix</label><input type="number" name="cost" min="0" value="${l.cost}" required></div>
        <div><label class="f">Stock</label><input type="number" name="stock" min="-1" value="${l.stock}" required></div>
        <label class="chk"><input type="checkbox" name="active" ${l.active ? 'checked' : ''}> Visible</label>
        <div class="row nowrap" style="margin:0"><button class="btn sm red" type="submit">Enregistrer</button><button class="btn sm danger" type="button" data-act="delLot" data-id="${l.id}">✕</button></div>
        <input type="hidden" name="description" value="${esc(l.description)}"></form>`).join('') : '<p>Aucun lot.</p>'}</div>`;
  }
  function sCoins() {
    const st = S.staff;
    return `<div class="card"><h2>Donner / retirer des coins</h2><form data-form="giveCoins"><div class="grid3">
      <div><label class="f">Joueur (pseudo ou email)</label><input name="user" list="ulist" required autocomplete="off"><datalist id="ulist">${st.users.map((u) => `<option value="${esc(u.pseudo)}"></option>`).join('')}</datalist></div>
      <div><label class="f">Montant (négatif pour retirer)</label><input type="number" name="amount" required value="100"></div>
      <div><label class="f">Raison</label><input name="reason" maxlength="120" value="Bonus staff" required></div></div>
      <div class="row"><button class="btn red" type="submit">Appliquer</button></div></form></div>
      <div class="card"><h2 style="font-size:26px">Réinitialiser les coins</h2><p>Remet le solde de <b>tous les joueurs</b> à 0. Action définitive.</p>
      <form data-form="resetCoins"><label class="f"><input type="checkbox" name="ranking" style="width:auto;margin-right:8px">Remettre aussi le classement à zéro (coins gagnés)</label>
      <label class="f">Tape <b>RESET</b> pour confirmer</label><input name="confirm" autocomplete="off" required placeholder="RESET">
      <div class="row"><button class="btn danger" type="submit">Tout remettre à zéro</button></div></form></div>
      <div class="card"><h2 style="font-size:26px">Joueurs (${st.users.length})</h2>${st.users.length ? `<div class="scroll"><table class="t"><tr><th>Pseudo</th><th>Email</th><th>Discord</th><th style="text-align:right">Coins</th><th style="text-align:right">Gagnés</th></tr>${st.users.map((u) => `<tr><td><b>${esc(u.pseudo)}</b></td><td>${esc(u.email)}</td><td>${u.discord ? '@' + esc(u.discord) : '<span class="muted">—</span>'}</td><td class="num">${fmt(u.coins)}</td><td class="num">${fmt(u.earned)}</td></tr>`).join('')}</table></div>` : '<p>Aucun joueur inscrit.</p>'}</div>`;
  }
  function sOrders() {
    const RS = { pending: 'En attente', delivered: 'Livré', refunded: 'Remboursé' };
    const L = S.staff.redemptions;
    return `<div class="card"><h2>Commandes de lots</h2>${L.length ? `<div class="scroll"><table class="t"><tr><th>Date</th><th>Joueur</th><th>Lot</th><th>Prix</th><th>Statut</th><th></th></tr>${L.map((r) => `<tr><td>${fshort(r.createdAt)}</td><td><b>${esc(r.pseudo)}</b><br><span class="muted" style="font-size:12px">${esc(r.email)}</span></td><td>${esc(r.lotName)}</td><td>${fmt(r.cost)}</td><td>${RS[r.status] || r.status}</td><td style="text-align:right">${r.status === 'pending' ? `<button class="btn sm red" data-act="deliver" data-id="${r.id}">Livré</button> <button class="btn sm danger" data-act="refund" data-id="${r.id}">Rembourser</button>` : ''}</td></tr>`).join('')}</table></div>` : '<p>Aucune commande.</p>'}</div>`;
  }
  function sLogs() {
    return `<div class="card"><h2>Journal</h2><div class="scroll"><table class="t"><tr><th>Date</th><th>Action</th><th>Détail</th></tr>${S.staff.logs.map((l) => `<tr><td>${fshort(l.at)}</td><td>${esc(l.action)}</td><td class="muted">${esc(l.detail)}</td></tr>`).join('')}</table></div></div>`;
  }

  /* ───────── modale de connexion ───────── */
  function renderModal() {
    const m = $('#modal');
    if (!S.modal) { m.innerHTML = ''; return; }
    const discordBtn = S.data && S.data.discordEnabled ? `<div class="or"><span>ou</span></div><a class="btn discord wide" href="/api/discord/login">${DISCORD_SVG} Se connecter avec Discord</a><p class="small muted center">Fonctionne si ton compte Discord est déjà lié à ton profil.</p>` : '';
    m.innerHTML = `<div class="bg" data-act="closeModal"><div class="box card" role="dialog" aria-modal="true">
      <h2>Connexion</h2>
      ${S.step === 1 ? `<p>Entre ton email : on t’envoie un code à 6 chiffres.</p>
        <form data-form="loginReq"><label class="f">Email</label><input type="email" name="email" value="${esc(S.email)}" required autofocus autocomplete="email">
        <div class="row"><button class="btn red" type="submit">Recevoir le code</button><button class="btn" type="button" data-act="closeModal">Annuler</button></div></form>
        <div class="or"><span>ou</span></div>
        <form data-form="guest"><label class="f">Jouer juste avec un pseudo</label><input name="pseudo" maxlength="20" placeholder="3 à 20 caractères" required autocomplete="nickname">
        <div class="row"><button class="btn" type="submit">Continuer avec un pseudo</button></div>
        <p class="small muted">Sans email, ton compte reste lié à cet appareil : si tu vides tes cookies ou changes d’appareil, tu le perds.</p></form>${discordBtn}`
      : `<p>Code envoyé à <b style="color:#fff">${esc(S.email)}</b>. Vérifie aussi tes spams.</p>
        <form data-form="loginVer"><label class="f">Code à 6 chiffres</label><input name="code" inputmode="numeric" maxlength="6" required autofocus autocomplete="one-time-code" style="letter-spacing:.4em;text-align:center;font-size:20px;font-weight:800">
        <label class="f">Pseudo (seulement à ta première connexion)</label><input name="pseudo" maxlength="20" placeholder="3 à 20 caractères">
        <div class="row"><button class="btn red" type="submit">Se connecter</button><button class="btn" type="button" data-act="backEmail">Changer d’email</button></div></form>`}
    </div></div>`;
  }

  /* ───────── actions ───────── */
  async function reloadStaffGames() { try { onGames(await api('/api/games'), true); } catch { /* */ } }
  const FORMS = {
    async loginReq(f) {
      S.email = String(f.email).trim().toLowerCase();
      const r = await api('/api/auth/request', 'POST', { email: S.email });
      S.step = 2; renderModal(); toast(r.devCode ? 'Mode dev — code : ' + r.devCode : 'Code envoyé par email', 'ok');
    },
    async guest(f) {
      await api('/api/auth/guest', 'POST', { pseudo: f.pseudo });
      S.modal = false; S.step = 1; toast('Connecté !', 'ok'); await refresh(true);
    },
    async loginVer(f) {
      await api('/api/auth/verify', 'POST', { email: S.email, code: f.code, pseudo: f.pseudo });
      S.modal = false; S.step = 1; toast('Connecté !', 'ok'); await refresh(true);
    },
    async join(f) { const r = await api('/api/party/join', 'POST', { code: f.code }); toast('Tu as rejoint « ' + r.event.title + ' »', 'ok'); await refresh(true); },
    async pseudo(f) { await api('/api/me/pseudo', 'POST', { pseudo: f.pseudo }); toast('Pseudo mis à jour', 'ok'); await refresh(true); },
    async createEvent(f, el) {
      await api('/api/staff/events', 'POST', { title: f.title, description: f.description, startsAt: f.startsAt ? new Date(f.startsAt).toISOString() : null, reward1: f.reward1, reward2: f.reward2, reward3: f.reward3 });
      toast('Event créé', 'ok'); el.reset(); await refresh(true);
    },
    async podium(f, el) {
      const emails = [f.p0, f.p1, f.p2].filter(Boolean);
      await api('/api/staff/events/' + el.dataset.id + '/podium', 'POST', { emails });
      toast('Podium validé, coins distribués', 'ok'); await refresh(true);
    },
    async createCode(f) { const r = await api('/api/staff/codes', 'POST', { eventId: f.eventId, maxUses: f.maxUses, code: f.code }); toast('Code créé : ' + r.code, 'ok'); await refresh(true); },
    async createLot(f, el) { await api('/api/staff/lots', 'POST', f); toast('Lot ajouté', 'ok'); el.reset(); await refresh(true); },
    async saveLot(f, el) { await api('/api/staff/lots/' + el.dataset.id + '/update', 'POST', { ...f, active: f.active === 'on' }); toast('Lot enregistré', 'ok'); await refresh(true); },
    async resetCoins(f) {
      if (!confirm('Remettre les coins de TOUS les joueurs à 0 ?')) return;
      const r = await api('/api/staff/coins/reset', 'POST', { confirm: f.confirm, ranking: f.ranking === 'on' });
      toast(r.count + ' joueur(s) remis à 0', 'ok'); await refresh(true);
    },
    async giveCoins(f) { const r = await api('/api/staff/coins', 'POST', f); toast((r.delta >= 0 ? '+' : '') + r.delta + ' coins', 'ok'); await refresh(true); },
    // mini-jeux
    async gCreate(f, el) {
      const type = el.dataset.id;
      const body = { type, ...f, requireDiscord: f.requireDiscord === 'on', autoStart: f.autoStart === 'on' };
      ['rounds', 'maxPlayers', 'reward1', 'reward2', 'reward3', 'reward', 'size', 'jackpot'].forEach((k) => { if (k in body) body[k] = Number(body[k]); });
      await api('/api/staff/games', 'POST', body);
      toast('Salon ouvert : les joueurs peuvent rejoindre', 'ok'); await reloadStaffGames(); render();
    },
    async ucClue(f, el) { await api(`/api/games/${el.dataset.id}/action`, 'POST', { act: 'clue', text: f.text }); el.reset(); },
    async ucGuess(f, el) { await api(`/api/games/${el.dataset.id}/action`, 'POST', { act: 'guess', text: f.text }); el.reset(); },
    async webhook(f, el) {
      await api('/api/staff/settings/webhook', 'POST', { url: f.url });
      el.reset(); toast('Webhook vérifié et enregistré ✔', 'ok');
      S.staff = await api('/api/staff/state'); render();
    }
  };
  document.addEventListener('submit', async (e) => {
    const el = e.target.closest('form[data-form]'); if (!el) return;
    e.preventDefault();
    const btn = el.querySelector('button[type=submit]'); if (btn) btn.disabled = true;
    try {
      const fd = {}; new FormData(el).forEach((v, k) => { fd[k] = v; });
      await FORMS[el.dataset.form](fd, el);
    } catch (x) { toast(x.message, 'error'); }
    finally { if (btn) btn.disabled = false; }
  });

  const gAct = (id, act, extra) => api(`/api/games/${id}/action`, 'POST', { act, ...extra });
  const ACT = {
    login() { S.modal = true; S.step = 1; renderModal(); },
    closeModal(el, e) { if (e.target === el || el.tagName === 'BUTTON') { S.modal = false; renderModal(); } },
    backEmail() { S.step = 1; renderModal(); },
    async logout() { await api('/api/auth/logout', 'POST'); S.me = null; S.staff = null; S.tab = 'events'; toast('Déconnecté', 'ok'); await refresh(true); },
    async redeem(el) { if (!confirm('Échanger ce lot ?')) return; await api('/api/lots/redeem', 'POST', { lotId: el.dataset.id }); toast('Lot réservé ! Le staff te contactera.', 'ok'); await refresh(true); },
    async evStart(el) { await api('/api/staff/events/' + el.dataset.id + '/start', 'POST'); toast('Event lancé 🔴', 'ok'); await refresh(true); },
    async evStop(el) { if (!confirm('Arrêter cet event ?')) return; await api('/api/staff/events/' + el.dataset.id + '/stop', 'POST'); toast('Event arrêté', 'ok'); await refresh(true); },
    async evDel(el) { if (!confirm('Supprimer cet event et ses codes ?')) return; await api('/api/staff/events/' + el.dataset.id + '/delete', 'POST'); toast('Event supprimé', 'ok'); await refresh(true); },
    async mkCode(el) { const r = await api('/api/staff/codes', 'POST', { eventId: el.dataset.id, maxUses: 0 }); toast('Code créé : ' + r.code, 'ok'); await refresh(true); },
    async toggleCode(el) { await api('/api/staff/codes/' + el.dataset.code + '/toggle', 'POST'); await refresh(true); },
    async copy(el) { try { await navigator.clipboard.writeText(el.dataset.code); toast('Code copié', 'ok'); } catch { toast(el.dataset.code, 'ok'); } },
    async delLot(el) { if (!confirm('Supprimer ce lot ?')) return; await api('/api/staff/lots/' + el.dataset.id + '/delete', 'POST'); await refresh(true); },
    async deliver(el) { await api('/api/staff/redemptions/' + el.dataset.id + '/deliver', 'POST'); toast('Marqué comme livré', 'ok'); await refresh(true); },
    async refund(el) { if (!confirm('Rembourser le joueur ?')) return; await api('/api/staff/redemptions/' + el.dataset.id + '/refund', 'POST'); toast('Joueur remboursé', 'ok'); await refresh(true); },
    // Discord
    async discordUnlink() { if (!confirm('Délier ton compte Discord ? Tu ne seras plus mentionné(e) quand tu gagnes.')) return; await api('/api/discord/unlink', 'POST'); toast('Compte Discord délié', 'ok'); await refresh(true); },
    async whTest() { await api('/api/staff/settings/webhook/test', 'POST'); toast('Message de test envoyé sur Discord', 'ok'); },
    async whDel() { if (!confirm('Supprimer le webhook ? Plus aucune annonce ne sera envoyée.')) return; await api('/api/staff/settings/webhook', 'POST', { url: '' }); toast('Webhook supprimé', 'ok'); S.staff = await api('/api/staff/state'); render(); },
    // mini-jeux
    async gJoin(el) { await api(`/api/games/${el.dataset.id}/join`, 'POST'); S.watch = null; toast('Tu as rejoint la partie !', 'ok'); onGames(await api('/api/games'), true); },
    async gLeave(el) {
      const g = S.games.games.find((x) => x.id === el.dataset.id);
      if (!confirm(g && g.status === 'running' ? 'Abandonner la partie en cours ? Tu ne pourras pas revenir et tu perds tes gains éventuels.' : 'Quitter le salon ?')) return;
      await api(`/api/games/${el.dataset.id}/leave`, 'POST'); toast('Tu as quitté la partie', 'ok'); onGames(await api('/api/games'), true);
    },
    watch(el) { S.watch = el.dataset.id; S.tab = 'games'; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); },
    unwatch() { S.watch = null; render(); },
    async gStaff(el) {
      const op = el.dataset.op;
      const confirmMsg = { abort: 'Annuler la partie ? Aucun gain ne sera distribué.', finish: 'Terminer la partie maintenant et distribuer les gains selon les scores actuels ?' }[op];
      if (confirmMsg && !confirm(confirmMsg)) return;
      await api(`/api/staff/games/${el.dataset.id}/${op}`, 'POST');
      toast({ start: 'Partie lancée !', abort: 'Partie annulée', finish: 'Partie terminée, gains distribués', skip: 'Étape passée', extend: '+20 secondes', newword: 'Nouveau mot tiré', close: 'Partie fermée' }[op] || 'OK', 'ok');
      await reloadStaffGames(); if (op === 'finish' || op === 'close') { S.staff = await api('/api/staff/state'); render(); }
    },
    async gKick(el) { if (!confirm('Retirer ce joueur de la partie ?')) return; await api(`/api/staff/games/${el.dataset.id}/kick`, 'POST', { email: el.dataset.email }); toast('Joueur retiré', 'ok'); },
    async artDone() { const g = myGame(); if (!g) return; if (await sendDrawing(g)) { await gAct(g.id, 'done'); } },
    async artVote(el) { const g = myGame(); if (!g) return; await gAct(g.id, 'vote', { target: Number(el.dataset.idx) }); toast('Vote enregistré', 'ok'); },
    ucToggle() { S.ucShow = !S.ucShow; const c = $('.uc-secret'); if (c) c.classList.toggle('show', S.ucShow); },
    async ucVote(el) { const g = myGame(); if (!g) return; await gAct(g.id, 'vote', { target: Number(el.dataset.idx) }); },
    async dealChoose(el) {
      const choice = el.dataset.choice;
      if (!confirm(`Valider « ${choice === 'steal' ? 'Voler' : 'Partager'} » ? C’est définitif.`)) return;
      await gAct(el.dataset.id, 'choose', { choice });
    }
  };
  document.addEventListener('click', async (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) {
      e.preventDefault();
      S.tab = tab.dataset.tab;
      if (S.tab === 'staff') { try { S.staff = await api('/api/staff/state'); } catch (x) { toast(x.message, 'error'); S.tab = 'events'; } }
      render(); window.scrollTo({ top: 0, behavior: 'smooth' }); return;
    }
    const st = e.target.closest('[data-stab]'); if (st) { e.preventDefault(); S.sTab = st.dataset.stab; render(); return; }
    const a = e.target.closest('[data-act]'); if (!a || !ACT[a.dataset.act]) return;
    if (a.dataset.act === 'closeModal' && e.target.closest('.box') && !e.target.closest('button')) return;
    if (a.tagName === 'BUTTON') { if (a.dataset.busy) return; a.dataset.busy = '1'; }
    try { await ACT[a.dataset.act](a, e); } catch (x) { toast(x.message, 'error'); a.classList.remove('opening'); }
    finally { delete a.dataset.busy; }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.uc-secret')) { e.preventDefault(); ACT.ucToggle(); }
    if (e.key === 'Escape' && S.modal) { S.modal = false; renderModal(); }
  });

  /* ───────── retour de Discord ───────── */
  const DMSG = {
    linked: ['Compte Discord lié ✔', 'ok'], login: ['Connecté avec Discord ✔', 'ok'],
    nolink: ['Aucun compte Black Life n’est lié à ce Discord. Connecte-toi par email puis lie Discord depuis « Mon profil ».', 'error'],
    taken: ['Ce compte Discord est déjà lié à un autre joueur.', 'error'], state: ['La demande Discord a expiré, réessaie.', 'error'],
    cancel: ['Connexion Discord annulée.', 'error'], error: ['Discord n’a pas répondu correctement, réessaie.', 'error'], disabled: ['La connexion Discord n’est pas configurée.', 'error']
  };
  const qs = new URLSearchParams(location.search);
  if (qs.has('discord')) {
    const m = DMSG[qs.get('discord')]; if (m) setTimeout(() => toast(m[0], m[1]), 300);
    if (qs.get('discord') === 'linked') S.tab = 'profile';
    history.replaceState(null, '', location.pathname);
  }

  refresh(true);
})();
