'use strict';
/**
 * Discord :
 * - OAuth2 (scopes « identify » + « guilds.join ») pour lier un compte Discord à un compte Black Life
 *   et l'ajouter automatiquement à ton serveur (via le bot).
 * - Webhook de salon pour annoncer les gagnants avec une vraie mention <@ID>.
 * L'URL du webhook et le token du bot restent UNIQUEMENT côté serveur (jamais renvoyés au navigateur).
 */
const API = 'https://discord.com/api/v10';
const WEBHOOK_RE = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/(\d{17,21})\/([\w-]{40,100})\/?$/;

module.exports = function createDiscord({ db, save, log }) {
  const CLIENT_ID = (process.env.DISCORD_CLIENT_ID || '').trim();
  const CLIENT_SECRET = (process.env.DISCORD_CLIENT_SECRET || '').trim();
  const REDIRECT_URI = (process.env.DISCORD_REDIRECT_URI || '').trim();
  const oauthEnabled = !!(CLIENT_ID && CLIENT_SECRET && REDIRECT_URI);
  // Ajout automatique au serveur (optionnel : sans ces variables, rien ne change)
  const BOT_TOKEN = (process.env.DISCORD_BOT_TOKEN || '').trim();
  const GUILD_ID = (process.env.DISCORD_GUILD_ID || '').trim();
  const JOIN_ROLE_ID = (process.env.DISCORD_JOIN_ROLE_ID || '').trim();

  /* ───────── OAuth2 ───────── */
  function authorizeUrl(state) {
    const q = new URLSearchParams({ response_type: 'code', client_id: CLIENT_ID, scope: 'identify guilds.join', state, redirect_uri: REDIRECT_URI, prompt: 'none' });
    return 'https://discord.com/oauth2/authorize?' + q.toString();
  }
  // Ajoute le joueur au serveur Discord avec le bot (201 = ajouté, 204 = déjà membre).
  async function joinGuild(userId, accessToken) {
    if (!BOT_TOKEN || !GUILD_ID) return false;
    const body = { access_token: accessToken };
    if (/^\d{17,21}$/.test(JOIN_ROLE_ID)) body.roles = [JOIN_ROLE_ID];
    const r = await fetch(`${API}/guilds/${GUILD_ID}/members/${userId}`, {
      method: 'PUT',
      headers: { Authorization: 'Bot ' + BOT_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000)
    });
    if (!r.ok) console.error('Join serveur Discord :', r.status, (await r.text()).slice(0, 200));
    return r.ok;
  }
  async function exchange(code) {
    const r = await fetch(API + '/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI }),
      signal: AbortSignal.timeout(10000)
    });
    if (!r.ok) throw new Error('token ' + r.status);
    const tok = await r.json();
    const me = await fetch(API + '/users/@me', { headers: { Authorization: 'Bearer ' + tok.access_token }, signal: AbortSignal.timeout(10000) });
    if (!me.ok) throw new Error('users/@me ' + me.status);
    const u = await me.json();
    if (!/^\d{17,21}$/.test(String(u.id))) throw new Error('id Discord invalide');
    // Ajout automatique au serveur, avant de révoquer le jeton (une erreur ici ne bloque jamais la connexion).
    try { await joinGuild(String(u.id), tok.access_token); } catch (e) { console.error('Join serveur Discord :', e.message); }
    // Le jeton n'est pas conservé : seul l'identifiant (et le nom affiché) nous intéresse.
    fetch(API + '/oauth2/token/revoke', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, token: tok.access_token }), signal: AbortSignal.timeout(10000)
    }).catch(() => {});
    return { id: String(u.id), username: String(u.username || ''), globalName: u.global_name ? String(u.global_name) : null, avatar: u.avatar ? String(u.avatar) : null };
  }

  /* ───────── Webhook ───────── */
  const hook = () => (db.settings && db.settings.webhook) || null;
  function publicWebhook() {
    const h = hook();
    return h ? { configured: true, name: h.name || 'Webhook', channelId: h.channelId || null, id: h.id, updatedAt: h.updatedAt } : { configured: false };
  }
  async function setWebhook(url) {
    url = String(url || '').trim();
    const m = url.match(WEBHOOK_RE);
    if (!m) throw Object.assign(new Error('URL de webhook Discord invalide (https://discord.com/api/webhooks/…).'), { status: 400 });
    let info;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (r.status === 404 || r.status === 401) throw Object.assign(new Error('Ce webhook n’existe pas (supprimé ou mauvaise URL).'), { status: 400 });
      if (!r.ok) throw Object.assign(new Error('Discord a refusé la vérification du webhook (' + r.status + ').'), { status: 502 });
      info = await r.json();
    } catch (e) {
      if (e.status) throw e;
      throw Object.assign(new Error('Impossible de joindre Discord pour vérifier le webhook.'), { status: 502 });
    }
    db.settings.webhook = { url: url.replace(/\/$/, ''), id: m[1], name: info.name || 'Webhook', channelId: info.channel_id || null, updatedAt: Date.now() };
    save();
    return publicWebhook();
  }
  function clearWebhook() { delete db.settings.webhook; save(); }

  // File d'attente : un message à la fois, gestion du rate-limit (429) et des erreurs.
  const queue = [];
  let running = false;
  async function pump() {
    if (running) return; running = true;
    while (queue.length) {
      const job = queue.shift();
      const h = hook();
      if (!h) { job.resolve(false); continue; }
      let ok = false;
      for (let attempt = 0; attempt < 4 && !ok; attempt++) {
        try {
          const r = await fetch(h.url + '?wait=true', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(job.payload), signal: AbortSignal.timeout(10000)
          });
          if (r.ok) { ok = true; break; }
          if (r.status === 429) {
            let wait = 2000; try { const j = await r.json(); wait = Math.ceil((j.retry_after || 2) * 1000); } catch { /* */ }
            await new Promise((res) => setTimeout(res, Math.min(wait, 30000)));
            continue;
          }
          if (r.status === 404 || r.status === 401) { log('système', 'webhook Discord', 'Webhook introuvable (404) : vérifie les paramètres staff'); break; }
          await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
        } catch (e) {
          await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
        }
      }
      if (!ok) { console.error('Webhook Discord : envoi impossible'); log('système', 'webhook Discord', 'Échec d’envoi d’une annonce'); save(); }
      job.resolve(ok);
      await new Promise((res) => setTimeout(res, 400));
    }
    running = false;
  }
  function post(payload) {
    return new Promise((resolve) => { queue.push({ payload, resolve }); pump(); });
  }
  const md = (s) => String(s).replace(/([\\*_~`|>#\[\]()@])/g, '\\$1');
  const nb = (n) => Number(n || 0).toLocaleString('fr-FR').replace(/[\u00a0\u202f]/g, '\u00a0');

  /** Annonce de victoire avec mention réelle si le compte Discord est lié. */
  function notifyWin({ discordId, pseudo, amount, game }) {
    if (!hook()) return Promise.resolve(false);
    const mention = discordId && /^\d{17,21}$/.test(discordId) ? `<@${discordId}> (**${md(pseudo)}**)` : `**${md(pseudo)}** *(compte Discord non lié)*`;
    const content = `🏆 ${mention} Félicitations ! Vous avez remporté **${nb(amount)} Coins** sur **${md(game)}** !`;
    return post({
      username: 'Black Life',
      content,
      // Seul le gagnant peut être notifié : jamais @everyone / @here / rôles.
      allowed_mentions: { parse: [], users: discordId ? [discordId] : [] }
    });
  }
  function testWebhook(staffUser) {
    const id = staffUser && staffUser.discord && staffUser.discord.id;
    return post({
      username: 'Black Life',
      content: `✅ Webhook Black Life opérationnel.${id ? ` Test de mention : <@${id}>` : ''}`,
      allowed_mentions: { parse: [], users: id ? [id] : [] }
    });
  }

  return { oauthEnabled, redirectUri: REDIRECT_URI, authorizeUrl, exchange, publicWebhook, setWebhook, clearWebhook, notifyWin, testWebhook };
};
