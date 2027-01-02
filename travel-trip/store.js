/* Travel & Trip — stockage local + synchronisation Supabase
   Remplace l'accès « window.claude.use('db') » de la version Claude.
   Les données sont d'abord enregistrées sur l'appareil, puis envoyées
   au compte Supabase dès qu'une connexion est disponible. */
(() => {
const APP_VERSION = '1.8.1';
window.TT_VERSION = APP_VERSION;
const KEY = 'tt-store', CFG = 'tt-cloud', SES = 'tt-session', GRP = 'tt-group', JOIN = 'tt-join';
const clone = v => v == null ? v : JSON.parse(JSON.stringify(v));
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d } catch (e) { return d } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch (e) {} },
  del(k) { try { localStorage.removeItem(k) } catch (e) {} }
};

/* ---------- magasin local ---------- */
let store = ls.get(KEY, null);
const fresh = !store;
if (!store) store = { docs: {} };
const docs = store.docs; // path -> {d: data|null, u: horodatage, x: à envoyer}
const persist = () => ls.set(KEY, store);
const docL = {}, colL = {};
const colOf = p => p.split('/')[0];
function snapDoc(p) { const r = docs[p]; const d = r && r.d != null ? r.d : null; return { id: p.split('/')[1], exists: d != null, data: () => clone(d) } }
function snapCol(c) {
  const list = Object.keys(docs).filter(p => colOf(p) === c && docs[p].d != null)
    .map(p => ({ id: p.slice(c.length + 1), data: () => clone(docs[p].d) }));
  return { docs: list, metadata: { fromCache: false }, size: list.length, empty: !list.length };
}
function emit(paths) {
  const cols = new Set();
  paths.forEach(p => { (docL[p] || new Set()).forEach(f => { try { f(snapDoc(p)) } catch (e) {} }); cols.add(colOf(p)) });
  cols.forEach(c => (colL[c] || new Set()).forEach(f => { try { f(snapCol(c)) } catch (e) {} }));
}
// rôle dans le groupe : seul le créateur crée, met à la corbeille ou supprime un carnet
const isOwner = () => !grp || (!!ses && grp.owner === ses.uid);
window.ttRole = () => ({ group: !!grp, owner: isOwner(), name: grp ? grp.name : '' });
const paysList = () => Object.keys(docs).filter(p => /^pays\//.test(p) && docs[p].d).map(p => Object.assign({ id: p.slice(5) }, docs[p].d)).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'fr'));
const carnetsOf = id => Object.keys(docs).filter(p => /^carnets\//.test(p) && docs[p].d && !docs[p].d._trash && docs[p].d.pays === id).map(p => ({ path: p, title: docs[p].d.title || 'Sans titre' }));
window.ttPays = paysList;
window.ttDetenteOK = id => !grp || isOwner() || !state.access || state.access.includes('detente:' + id);
window.ttReady = () => (!configured() && !cfg.auto) || (!!ses && state.when > 0);   // rangement automatique : seulement après une synchro (ou sans compte du tout)
let lastRole = '';
function roleEvent() { const r = JSON.stringify(window.ttRole()); if (r !== lastRole) { lastRole = r; try { dispatchEvent(new Event('tt-role')) } catch (e) {} } }
function put(p, d) {
  if (/^pays\//.test(p) && !isOwner()) return Promise.reject(new Error('Réservé au créateur du groupe'));
  if (/^carnets\//.test(p) && !isOwner()) {
    const had = docs[p] && docs[p].d != null;
    if (!had || d == null || (d && d._trash)) return Promise.reject(new Error('Réservé au créateur du groupe'));
  }
  // qui a modifié un carnet, et quand (affiché en bas du carnet)
  if (d && typeof d === 'object' && /^carnets\//.test(p) && ses) { d = Object.assign({}, d, { _by: ses.name || (ses.email || '').split('@')[0], _at: Date.now() }) }
  docs[p] = { d: clone(d), u: Date.now(), x: 1 }; persist(); emit([p]); schedulePush() }
const db = {
  doc(p) {
    return {
      set: async d => put(p, d),
      update: async d => put(p, Object.assign({}, docs[p] && docs[p].d || {}, d)),
      delete: async () => put(p, null),
      get: async () => snapDoc(p),
      onSnapshot(f) { (docL[p] = docL[p] || new Set()).add(f); setTimeout(() => f(snapDoc(p)), 0); return () => docL[p].delete(f) }
    };
  },
  collection(c) {
    return {
      get: async () => snapCol(c),
      onSnapshot(f) { (colL[c] = colL[c] || new Set()).add(f); setTimeout(() => f(snapCol(c)), 0); return () => colL[c].delete(f) }
    };
  }
};
window.claude = { use: async n => n === 'db' ? db : null };

/* carnets fournis avec l'application : ajoutés s'ils manquent (un carnet supprimé n'est pas remis) */
const ready = (async () => {
  try {
    const seed = await (await fetch('seed.json', { cache: 'no-cache' })).json();
    const added = [];
    for (const p in seed) if (!docs[p]) { docs[p] = { d: seed[p], u: 0, x: 1 }; added.push(p) }
    if (!added.length) return;
    persist(); emit(added);
  } catch (e) {}
})();

/* ---------- Supabase (synchronisation) ---------- */
let cfg = ls.get(CFG, { url: '', key: '' });
let ses = ls.get(SES, null); // {at, rt, exp, uid, email}
let grp = ls.get(GRP, null);
try { const c = new URLSearchParams(location.search).get('code'); if (c) { ls.set(JOIN, c.replace(/[^0-9a-z]/gi, '').toUpperCase()); history.replaceState(null, '', location.pathname) } } catch (e) {} // groupe de voyage : {id, name, code, owner}
let state = { msg: '', when: 0, busy: false, members: null, note: '', access: null, allAccess: null, invites: null, accOpen: null, newInv: false };
const shared = p => /^(carnets|pays)\//.test(p);      // carnets et destinations sont partagés avec le groupe
/* réglage fourni avec l'application (config.json) : vos proches n'ont rien à saisir */
const cfgReady = (async () => {
  if (cfg.url && cfg.key) return;
  try {
    const r = await fetch('config.json', { cache: 'no-cache' }); if (!r.ok) return;
    const j = await r.json();
    if (/^https:\/\/[^\s/]+/.test(j.url || '') && (j.key || '').length >= 20) { cfg = { url: j.url, key: j.key, auto: 1 }; ls.set(CFG, cfg); render() }
  } catch (e) {}
})();
const base = () => { try { return new URL(cfg.url).origin } catch (e) { return cfg.url.replace(/\/+$/, '') } }; // on ne garde que https://xxxx.supabase.co
const configured = () => !!(cfg.url && cfg.key);
async function api(path, opt = {}, auth = true) {
  const h = Object.assign({ apikey: cfg.key, 'Content-Type': 'application/json' }, opt.headers || {});
  if (auth && ses) h.Authorization = 'Bearer ' + ses.at;
  const r = await fetch(base() + path, Object.assign({}, opt, { headers: h }));
  const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null } catch (e) {}
  if (!r.ok) { const m = j && (j.msg || j.message || j.error_description || j.error) || ('Erreur ' + r.status); const er = new Error(m); er.status = r.status; throw er }
  return j;
}
function keep(j) { const u = j.user || {}; ses = { at: j.access_token, rt: j.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000 - 60000, uid: u.id, email: u.email, name: (u.user_metadata && u.user_metadata.name) || (ses && ses.uid === u.id && ses.name) || '' }; ls.set(SES, ses) }
async function token() {
  if (!ses) return false;
  if (Date.now() < ses.exp) return true;
  try { keep(await api('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: ses.rt }) }, false)); return true }
  catch (e) { if (e.status === 400 || e.status === 401) { ses = null; ls.del(SES) } return false }
}
const frFail = m => /row-level security/i.test(m) ? 'Accès refusé : vous ne faites peut-être plus partie du groupe.' : /invalid login/i.test(m) ? 'Adresse e-mail ou mot de passe incorrect.' : /not confirmed/i.test(m) ? 'Confirmez d\'abord votre adresse avec le lien reçu par e-mail.' : /already registered/i.test(m) ? 'Ce compte existe déjà : utilisez « Se connecter ».' : /password/i.test(m) && /6/.test(m) ? 'Le mot de passe doit faire au moins 6 caractères.' : /fetch|network/i.test(m) ? 'Pas de connexion internet.' : m;

let pushT = null, syncing = null;
function schedulePush() { clearTimeout(pushT); pushT = setTimeout(sync, 1500) }
async function sync() {
  if (syncing) return syncing;
  syncing = (async () => {
    await ready; await cfgReady;
    if (!configured() || !ses) { status(configured() ? 'Non connecté : vos carnets restent sur cet appareil.' : 'Enregistré sur cet appareil.'); return }
    if (!navigator.onLine) { status('Hors ligne : enregistré sur cet appareil, envoi dès le retour du réseau.'); return }
    state.busy = true; render();
    try {
      if (!await token()) { status('Session expirée : reconnectez-vous.'); return }
      const pend = ls.get(JOIN, '');
      if (!grp && pend) {
        try { const j = await api('/rest/v1/rpc/tt_join_group', { method: 'POST', body: JSON.stringify({ p_code: pend }) }); ls.del(JOIN); state.gchecked = true; setGroup(j[0]); state.note = 'Bienvenue dans le groupe « ' + j[0].name + ' » !'; return }
        catch (e) { ls.del(JOIN); state.note = 'Le code d\'invitation ' + pend + ' n\'a pas fonctionné : vérifiez-le et saisissez-le dans « Rejoindre un groupe ».' }
      }
      if (!grp && !state.gchecked) {            // nouvel appareil ou navigateur : on retrouve le groupe du compte
        state.gchecked = true;
        const m = await api('/rest/v1/tt_members?user_id=eq.' + ses.uid + '&select=group_id&order=joined_at');
        if (m && m.length) {
          const g = await api('/rest/v1/tt_groups?id=eq.' + m[0].group_id + '&select=id,name,code,owner');
          if (g && g.length) { grp = { id: g[0].id, name: g[0].name, code: g[0].code, owner: g[0].owner }; ls.set(GRP, grp); if (!isOwner()) memberReset() }
        }
      }
      if (grp && ses.name && state.named !== ses.name) { state.named = ses.name; api('/rest/v1/rpc/tt_set_name', { method: 'POST', body: JSON.stringify({ p_name: ses.name }) }).catch(() => {}) }
      if (grp) {
        const g = await api('/rest/v1/tt_groups?id=eq.' + grp.id + '&select=id,name,code,owner');
        if (!g || !g.length) { grp = null; ls.del(GRP); state.members = null; state.note = 'Vous ne faites plus partie du groupe de voyage. Vos carnets restent sur cet appareil.'; status(state.note); return }
        Object.assign(grp, g[0]); ls.set(GRP, grp);
        try {
          if (isOwner()) state.access = null;
          else state.access = (await api('/rest/v1/tt_access?group_id=eq.' + grp.id + '&user_id=eq.' + ses.uid + '&select=scope')).map(r => r.scope);
        } catch (er) { state.access = null }
      }
      const T = grp ? 'tt_group_docs' : 'tt_docs';
      const rows = await api('/rest/v1/' + T + '?select=path,data,deleted,updated_at' + (grp ? '&group_id=eq.' + grp.id : ''));
      const changed = [];
      const remote = {};
      for (const r of rows || []) if (!grp || shared(r.path)) remote[r.path] = r;
      for (const p in remote) {
        const r = remote[p], l = docs[p], ru = Number(r.updated_at) || 0;
        if (!l || ru > l.u || (ru === l.u && l.x)) { docs[p] = { d: r.deleted ? null : r.data, u: ru, x: 0 }; changed.push(p) }
      }
      const mine = p => !grp || shared(p);
      if (grp && !isOwner()) Object.keys(docs).forEach(p => {
        if (!shared(p)) return; const rr = remote[p];
        const l = docs[p];
        if (/^pays\//.test(p) && rr) { if (l.x || Number(rr.updated_at) !== l.u) { docs[p] = { d: rr.deleted ? null : rr.data, u: Number(rr.updated_at) || 0, x: 0 }; changed.push(p) } return }   // destinations : lecture seule
        if (!rr) { if (l.d != null || l.u !== -1) { docs[p] = { d: null, u: -1, x: 0 }; changed.push(p) } else l.x = 0 }   // pas (ou plus) d'accès : retiré de cet appareil
        else if (l.x && (rr.deleted || (rr.data && rr.data._trash) || l.d == null || (l.d && l.d._trash))) { docs[p] = { d: rr.deleted ? null : rr.data, u: Number(rr.updated_at) || 0, x: 0 }; changed.push(p) }  // ni corbeille ni suppression par un membre
      });
      const up = Object.keys(docs).filter(p => mine(p) && docs[p].x && (!remote[p] || docs[p].u > (Number(remote[p].updated_at) || 0)));
      Object.keys(docs).forEach(p => { if (mine(p) && docs[p].x && up.indexOf(p) < 0) docs[p].x = 0 });
      if (up.length) {
        await api('/rest/v1/' + T + '?on_conflict=' + (grp ? 'group_id' : 'user_id') + ',path', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(up.map(p => Object.assign(grp ? { group_id: grp.id } : { user_id: ses.uid }, { path: p, data: docs[p].d, deleted: docs[p].d == null, updated_at: docs[p].u }))) });
        up.forEach(p => { if (docs[p]) docs[p].x = 0 });
      }
      persist();
      if (changed.length) emit(changed);
      state.when = Date.now(); status(grp ? 'Synchronisé avec le groupe' : 'Synchronisé');
      try { dispatchEvent(new Event('tt-synced')) } catch (er) {}
      if (grp && !document.getElementById('cloud-p')?.hidden) { loadMembers(); loadOwnerData() }
    } catch (e) { status('Synchronisation impossible : ' + frFail(e.message)) }
    finally { state.busy = false; render() }
  })();
  try { await syncing } finally { syncing = null; if (state.again) { state.again = false; setTimeout(sync, 60) } }
}
function status(m) { state.msg = m; render() }
let memT = 0;
async function loadMembers(force) {
  if (!grp || !ses || (!force && Date.now() - memT < 5000)) return;
  memT = Date.now();
  const q = f => api('/rest/v1/tt_members?group_id=eq.' + grp.id + '&select=' + f + '&order=joined_at');
  try { state.members = await q('user_id,email,name,role,joined_at').catch(() => q('user_id,email,role,joined_at')); render() } catch (e) {}
}
// un membre qui rejoint reçoit toujours la version du groupe (ses anciennes copies ne l'écrasent jamais)
function memberReset() { Object.keys(docs).forEach(p => { if (shared(p)) { docs[p].u = -1; docs[p].x = 0 } }) }   // -1 : la version du groupe gagne toujours
function setGroup(g) {
  grp = { id: g.id, name: g.name, code: g.code, owner: g.owner }; ls.set(GRP, grp); state.members = null;
  // les carnets de cet appareil partent vers le groupe s'ils sont plus récents que ceux du groupe
  if (isOwner()) Object.keys(docs).forEach(p => { if (shared(p) && docs[p].d != null) docs[p].x = 1 });
  else memberReset();
  persist();
  const nm = ses && ses.name ? api('/rest/v1/rpc/tt_set_name', { method: 'POST', body: JSON.stringify({ p_name: ses.name }) }).catch(() => {}) : Promise.resolve();
  state.named = ses && ses.name; nm.then(() => loadMembers(true)); if (syncing) state.again = true; else setTimeout(sync, 50);
}
const appLink = () => location.origin + location.pathname;
const inviteText = (code = grp.code) => 'Rejoins notre carnet de voyage « ' + grp.name + ' » sur Travel & Trip :\n1. Ouvre ' + appLink() + '?code=' + code + ' et installe l\'application (iPhone : Safari › Partager › Sur l\'écran d\'accueil ; Android : menu ⋮ › Installer).\n2. Dans l\'application, touche « Compte » : remplis ton e-mail, un mot de passe, ton prénom et le code ' + code + ', puis « Créer mon compte ».\n3. Ouvre le lien reçu par e-mail, reviens dans l\'application et touche « Se connecter » : tu rejoins le groupe automatiquement.';
setInterval(() => { if (document.visibilityState === 'visible') sync() }, 20000);
addEventListener('focus', () => sync());
addEventListener('online', () => sync());
addEventListener('offline', () => render());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync() });

/* ---------- interface « Compte & synchro » ---------- */
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const css = document.createElement('style');
css.textContent = `#cloud-p .box{background:#fff;color:#1B1B3A;border:2px solid #1B1B3A;border-radius:16px;padding:14px 16px;display:grid;gap:10px}
#cloud-p label{display:grid;gap:4px;font-weight:700;font-size:.9rem}#cloud-p input{font:inherit;padding:8px 10px;border:2px solid #1B1B3A;border-radius:10px;background:#fff;color:#1B1B3A}
#cloud-b{display:inline-flex;align-items:center;gap:7px;max-width:190px}header .look{font-size:0!important;gap:0!important}header .look select{font-size:15px}#cloud-b span.n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#cloud-b i{flex:none;width:11px;height:11px;border-radius:50%;background:#B8BCC8;box-shadow:0 0 0 2px #fff,0 0 0 3px #B8BCC8}#cloud-b.on i{background:#21A366;box-shadow:0 0 0 2px #fff,0 0 0 3px #21A366}#cloud-b.warn i{background:#F5A623;box-shadow:0 0 0 2px #fff,0 0 0 3px #F5A623}
@media(min-width:641px){.tt-bar{gap:5px!important}.tt-bar>button{padding-left:10px!important;padding-right:10px!important}#cloud-b{max-width:150px}}
#cloud-p .chip{display:inline-block;background:#FFF3C4;border-radius:999px;padding:2px 10px;margin:2px}#cloud-p .acc-box{border:2px solid #1B1B3A;border-radius:12px;padding:10px 12px;display:grid;gap:8px;background:#FAFAF6}#cloud-p .acc{display:grid;gap:8px}#cloud-p fieldset{border:1.5px solid #D5D9E3;border-radius:10px;padding:8px 10px;margin:0}#cloud-p fieldset .sub{display:grid;gap:4px;margin:6px 0 0 24px}#cloud-p fieldset .cb{margin-left:22px}#cloud-p fieldset label{display:flex;gap:6px;align-items:center;font-weight:500}#cloud-p .acc input{width:auto;flex:none}
#cloud-p .grp{border-top:1px dashed #9aa;padding-top:10px;display:grid;gap:8px}#cloud-p .code{font-family:ui-monospace,monospace;letter-spacing:.12em;font-size:1.05rem;background:#FFF3C4;padding:2px 8px;border-radius:8px}#cloud-p .mem{display:grid;gap:4px}#cloud-p em{color:#4F5877;font-style:normal;font-size:.85rem}
#cloud-p .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}#cloud-p .st{font-size:.9rem;color:#4F5877}#cloud-p details{border-top:1px dashed #9aa;padding-top:8px}
#cloud-b .dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px;background:#bbb;vertical-align:middle}#cloud-b.on .dot{background:#21A366}#cloud-b.err .dot{background:#FF5A5F}
#upd{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:99;background:#1B1B3A;color:#fff;border-radius:14px;padding:10px 14px;display:flex;gap:10px;align-items:center;box-shadow:0 6px 20px #0004;font-weight:700}
#upd button{background:#FFC83D;color:#1B1B3A;border:0;border-radius:10px;padding:6px 12px;font:inherit;cursor:pointer}`;
document.head.appendChild(css);
function mount() {
  const bar = document.getElementById('new-b')?.parentElement;
  if (!bar || document.getElementById('cloud-b')) return;
  bar.classList.add('tt-bar');
  const b = document.createElement('button'); b.id = 'cloud-b'; b.type = 'button'; b.innerHTML = '<i></i><span class="n">Compte</span>';
  bar.appendChild(b);   // tout à droite : qui est connecté sur cet appareil
  const p = document.createElement('div'); p.id = 'cloud-p'; p.hidden = true; p.style.cssText = 'max-width:1240px;margin:0 auto;padding:0 16px 14px';
  document.getElementById('share-p').after(p);
  b.onclick = () => { p.hidden = !p.hidden; render(); if (!p.hidden) { loadMembers(true); loadOwnerData(true); const r = document.getElementById('relax-p'); if (r) r.hidden = true } };
  p.addEventListener('click', onClick);
  p.addEventListener('submit', e => e.preventDefault());
  render();
}
function render() {
  roleEvent();
  const b = document.getElementById('cloud-b'), p = document.getElementById('cloud-p');
  if (!b) return;
  const bad = !navigator.onLine || /impossible|expirée|Hors ligne/.test(state.msg);
  b.className = ses ? (bad ? 'warn' : 'on') : '';
  b.querySelector('.n').textContent = ses ? (ses.name || (ses.email || '').split('@')[0]) : 'Compte';
  b.title = ses ? (bad ? 'Connecté à son compte, mais hors ligne ou synchronisation en attente' : 'En ligne et connecté') + ' : ' + (ses.email || '') : 'Se connecter ou créer un compte';
  if (p.hidden) return;
  const when = state.when ? ' à ' + new Date(state.when).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '';
  const st = `<span class="st">${esc(state.busy ? 'Synchronisation…' : state.msg + (/^Synchronisé$/.test(state.msg) ? when : ''))}</span>`;
  let h = '<div class="box"><div class="row" style="justify-content:space-between"><strong>Compte et synchronisation</strong><button type="button" data-a="close">Fermer</button></div>';
  if (!configured()) {
    h += `<p style="margin:0">Pour retrouver vos carnets sur tous vos appareils, reliez l'application à votre espace Supabase (voir le guide, étape 2).</p>
    <form class="row" data-f="cfg"><label style="flex:1 1 260px">Adresse du projet<input name="url" placeholder="https://xxxx.supabase.co" autocomplete="off" value="${esc(cfg.url)}"></label>
    <label style="flex:1 1 260px">Clé publique (anon / publishable)<input name="key" autocomplete="off" value="${esc(cfg.key)}"></label></form>
    <div class="row"><button type="button" class="main" data-a="savecfg">Enregistrer</button>${st}</div>`;
  } else if (!ses) {
    h += `<form class="row" data-f="login"><label style="flex:1 1 220px">Adresse e-mail<input name="email" type="email" autocomplete="username"></label>
    <label style="flex:1 1 220px">Mot de passe<input name="pw" type="password" autocomplete="current-password"></label>
    <label style="flex:1 1 220px">Votre prénom (pour créer un compte)<input name="name" autocomplete="given-name" maxlength="40"></label>
    <label style="flex:1 1 220px">Code d'invitation reçu (facultatif)<input name="code" autocomplete="off" autocapitalize="characters" placeholder="ex. 7F3A9C21" value="${esc(ls.get(JOIN, '') || '')}"></label></form>
    <p class="st" style="margin:0">Nouveau ? Remplissez les 4 cases puis « Créer mon compte ». Ouvrez ensuite le lien reçu par e-mail, revenez ici et touchez « Se connecter » : vous rejoindrez le groupe automatiquement.</p>
    <div class="row"><button type="button" class="main" data-a="login">Se connecter</button><button type="button" data-a="signup">Créer mon compte</button>${st}</div>`;
  } else {
    h += `<div class="row"><span>Connecté : <strong>${esc(ses.email || '')}</strong></span><button type="button" class="main" data-a="sync">Synchroniser maintenant</button><button type="button" data-a="logout">Se déconnecter</button></div><div class="row">${st}</div>`;
    h += `<form class="row" data-f="me"><label style="flex:1 1 220px">Nom affiché en haut de l'écran<input name="name" maxlength="40" placeholder="Votre prénom" value="${esc(ses.name || '')}"></label></form><div class="row"><button type="button" data-a="savename">Enregistrer le nom</button></div>`;
    if (state.note) h += `<div class="row"><strong>${esc(state.note)}</strong><button type="button" data-a="nok">OK</button></div>`;
    h += groupHtml();
  }
  h += `<details><summary>Sauvegarde et réglages</summary><div class="row" style="margin-top:8px"><button type="button" data-a="export">Exporter mes carnets</button>
  <button type="button" data-a="import">Importer une sauvegarde</button>${configured() ? '<button type="button" data-a="cfgfile">Fichier config.json pour vos proches</button><button type="button" data-a="resetcfg">Changer de projet Supabase</button>' : ''}</div></details>
  <div class="row"><span class="st">Travel & Trip · version <b>${APP_VERSION}</b></span><button type="button" data-a="chkupd">Vérifier les mises à jour</button></div></div>`;
  // garder ce qui est en train d'être saisi (le panneau se redessine pendant la synchronisation)
  const keepV = {}; let foc = null;
  p.querySelectorAll('form[data-f] [name]').forEach(i => { if (i.type === 'checkbox' || i.type === 'radio') { keepV[i.form.dataset.f + '/' + i.name + '=' + i.value] = i.checked ? 'on' : 'off'; return } const k = i.form.dataset.f + '/' + i.name; keepV[k] = i.value; if (i === document.activeElement) foc = { k, s: i.selectionStart, e: i.selectionEnd } });
  p.innerHTML = h;
  p.querySelectorAll('form[data-f] [name]').forEach(i => { if (i.type === 'checkbox' || i.type === 'radio') { const kc = keepV[i.form.dataset.f + '/' + i.name + '=' + i.value]; if (kc) i.checked = kc === 'on'; return } const k = i.form.dataset.f + '/' + i.name; if (keepV[k]) i.value = keepV[k]; if (foc && foc.k === k) { i.focus(); try { i.setSelectionRange(foc.s, foc.e) } catch (e) {} } });
}
function accEditor(key, scopes) {
  const has = x => scopes.includes(x), ps = paysList();
  if (!ps.length) return '<p class="st">Aucune destination pour le moment : créez-en une depuis la page d\'accueil.</p>';
  return `<form data-f="${esc(key)}" class="acc">` + ps.map(p => {
    const cs = carnetsOf(p.id), all = has('paysall:' + p.id) || !cs.some(c => has('carnet:' + c.path));
    return `<fieldset><label class="pl"><input type="checkbox" name="p" value="${esc(p.id)}"${has('pays:' + p.id) ? ' checked' : ''}> <b>${esc(p.flag || '🌍')} ${esc(p.name)}</b></label>
    <div class="sub"><label><input type="radio" name="m-${esc(p.id)}" value="all"${all ? ' checked' : ''}> Tous les carnets (même ceux créés plus tard)</label>
    <label><input type="radio" name="m-${esc(p.id)}" value="some"${all ? '' : ' checked'}> Seulement :</label>
    ${cs.length ? cs.map(c => `<label class="cb"><input type="checkbox" name="c-${esc(p.id)}" value="${esc(c.path)}"${has('carnet:' + c.path) ? ' checked' : ''}> ${esc(c.title)}</label>`).join('') : '<em class="cb">aucun carnet pour l\'instant</em>'}
    <label><input type="checkbox" name="d" value="${esc(p.id)}"${has('detente:' + p.id) || !scopes.length ? ' checked' : ''}> 🌴 Espace Détente de ce pays</label></div></fieldset>`;
  }).join('') + '</form>';
}
function readAcc(key) {
  const f = document.querySelector(`#cloud-p form[data-f="${key}"]`); if (!f) return [];
  const out = [];
  f.querySelectorAll('input[name="p"]:checked').forEach(i => {
    const id = i.value; out.push('pays:' + id);
    const m = f.querySelector(`input[name="m-${id}"]:checked`);
    if (!m || m.value === 'all') out.push('paysall:' + id);
    else f.querySelectorAll(`input[name="c-${id}"]:checked`).forEach(c => out.push('carnet:' + c.value));
    if (f.querySelector(`input[name="d"][value="${id}"]`)?.checked) out.push('detente:' + id);
  });
  return out;
}
function accSummary(sc) {
  const ps = paysList().filter(p => sc.includes('pays:' + p.id));
  if (!ps.length) return 'aucun accès';
  return ps.map(p => (p.flag || '🌍') + ' ' + p.name + (sc.includes('paysall:' + p.id) ? '' : ' (' + sc.filter(x => x.startsWith('carnet:') && carnetsOf(p.id).some(c => 'carnet:' + c.path === x)).length + ' carnet·s)') + (sc.includes('detente:' + p.id) ? ' 🌴' : '')).join(', ');
}
let ownT = 0;
async function loadOwnerData(force) {
  if (!grp || !ses || !isOwner() || (!force && Date.now() - ownT < 5000)) return;
  ownT = Date.now();
  try {
    const rows = await api('/rest/v1/tt_access?group_id=eq.' + grp.id + '&select=user_id,scope');
    const m = {}; rows.forEach(r => (m[r.user_id] = m[r.user_id] || []).push(r.scope)); state.allAccess = m;
    state.invites = await api('/rest/v1/tt_invites?group_id=eq.' + grp.id + '&select=code,note,scopes,uses,created_at&order=created_at');
    render();
  } catch (e) { state.allAccess = state.allAccess || {}; state.invites = state.invites || [] }
}
function groupHtml() {
  let h = '<div class="grp"><strong>Groupe de voyage</strong>';
  if (!grp) {
    h += `<p class="st" style="margin:0">Partagez vos carnets avec vos proches : chacun peut les consulter et les compléter, et tout le monde reçoit les changements.</p>
    <form class="row" data-f="gnew"><label style="flex:1 1 220px">Nom du groupe<input name="name" placeholder="Thaïlande 2027" autocomplete="off"></label></form>
    <div class="row"><button type="button" class="main" data-a="gcreate">Créer un groupe</button></div>
    <form class="row" data-f="gjoin"><label style="flex:1 1 220px">Code d'invitation reçu<input name="code" placeholder="ex. 7F3A9C21" autocomplete="off" autocapitalize="characters"></label></form>
    <div class="row"><button type="button" data-a="gjoin">Rejoindre un groupe</button></div>`;
  } else {
    const owner = ses && grp.owner === ses.uid;
    h += `<div class="row"><span>Groupe : <strong>${esc(grp.name)}</strong></span></div>`;
    if (!owner) {
      const mine = state.access;
      const ps = paysList();
      h += `<div><span class="st">Vos destinations :</span> ${ps.length ? ps.map(p => `<span class="chip">${esc(p.flag || '🌍')} ${esc(p.name)}${!mine || mine.includes('detente:' + p.id) ? ' · 🌴' : ''}</span>`).join(' ') : '<em>aucune pour le moment : le créateur du groupe doit vous en ouvrir une.</em>'}</div>`;
    }
    const ms = state.members;
    h += '<strong>Membres</strong><div class="mem">' + (ms ? ms.map(m => {
      const me = m.user_id === (ses && ses.uid), isOw = m.user_id === grp.owner;
      let r = `<div class="row"><span title="${esc(m.email || '')}"><strong>${esc(m.name || (m.email || 'membre').split('@')[0])}</strong> <em>${esc(m.email || '')}</em>${isOw ? ' <em>(créateur)</em>' : ''}${me ? ' <em>(vous)</em>' : ''}</span>`;
      if (owner && !isOw) {
        const sc = (state.allAccess || {})[m.user_id] || [];
        r += `<span class="st">${esc(accSummary(sc))}</span><button type="button" data-a="acc" data-u="${esc(m.user_id)}">🔑 Accès</button><button type="button" data-a="gkick" data-u="${esc(m.user_id)}" data-e="${esc(m.email || '')}">Retirer</button>`;
      }
      r += '</div>';
      if (owner && state.accOpen === m.user_id) r += `<div class="acc-box"><strong>Accès de ${esc(m.name || m.email || 'ce membre')}</strong>${accEditor('acc-' + m.user_id, (state.allAccess || {})[m.user_id] || [])}<div class="row"><button type="button" class="main" data-a="accsave" data-u="${esc(m.user_id)}">Enregistrer les accès</button><button type="button" data-a="acccancel">Annuler</button></div></div>`;
      return r;
    }).join('') : '<span class="st">Chargement des membres…</span>') + '</div>';
    if (owner) {
      h += '<strong>Invitations</strong><p class="st" style="margin:0">Chaque invitation a son propre code et ouvre seulement les destinations que vous choisissez. Vous pourrez changer les accès à tout moment avec « 🔑 Accès ».</p>';
      const inv = state.invites;
      if (inv && inv.length) h += '<div class="mem">' + inv.map(i => `<div class="row"><span><strong class="code">${esc(i.code)}</strong> ${i.note ? esc(i.note) + ' · ' : ''}<span class="st">${esc(accSummary(i.scopes || []))}${i.uses ? ' · utilisée ' + i.uses + ' fois' : ''}</span></span><button type="button" data-a="isend" data-c="${esc(i.code)}">Inviter…</button><button type="button" data-a="icopy" data-c="${esc(i.code)}">Copier</button><button type="button" data-a="idel" data-c="${esc(i.code)}">Supprimer</button></div>`).join('') + '</div>';
      if (state.newInv) h += `<div class="acc-box"><strong>Nouvelle invitation</strong><form class="row" data-f="inv"><label style="flex:1 1 220px">Pour qui ? (facultatif, pour vous repérer)<input name="note" maxlength="40" placeholder="ex. Julie"></label></form>${accEditor('invacc', [])}<div class="row"><button type="button" class="main" data-a="icreate">Créer l'invitation</button><button type="button" data-a="icancel">Annuler</button></div></div>`;
      else h += '<div class="row"><button type="button" class="main" data-a="inew">+ Nouvelle invitation</button></div>';
    }
    h += `<div class="row">${owner ? '<button type="button" data-a="gdel">Supprimer le groupe</button>' : '<button type="button" data-a="gleave">Quitter le groupe</button>'}</div>`;
  }
  return h + '</div>';
}
const val = (f, n) => (document.querySelector(`#cloud-p form[data-f="${f}"] [name="${n}"]`)?.value || '').trim();
async function onClick(e) {
  const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
  const p = document.getElementById('cloud-p');
  try {
    if (a === 'close') { p.hidden = true; return }
    if (a === 'savecfg') {
      const url = val('cfg', 'url'), key = val('cfg', 'key');
      if (!/^https?:\/\/[^\s/]+/.test(url) || key.length < 20) { status('Vérifiez l\'adresse (https://…supabase.co) et la clé.'); return }
      cfg = { url: (() => { try { return new URL(url).origin } catch (e) { return url } })(), key }; ls.set(CFG, cfg); status('Projet enregistré. Connectez-vous ou créez votre compte.'); return;
    }
    if (a === 'resetcfg') { if (!confirm('Oublier le projet Supabase sur cet appareil ? Vos carnets restent enregistrés ici.')) return; cfg = { url: '', key: '' }; ls.del(CFG); ses = null; ls.del(SES); grp = null; ls.del(GRP); status(''); return }
    if (a === 'login' || a === 'signup') {
      const email = val('login', 'email'), password = document.querySelector('#cloud-p [name="pw"]').value;
      if (!email || !password) { status('Indiquez votre adresse e-mail et votre mot de passe.'); return }
      const jc = val('login', 'code').replace(/[^0-9a-z]/gi, '').toUpperCase(); if (jc) ls.set(JOIN, jc);
      status(a === 'login' ? 'Connexion…' : 'Création du compte…');
      if (a === 'signup') {
        const name = val('login', 'name');
        const j = await api('/auth/v1/signup', { method: 'POST', body: JSON.stringify({ email, password, data: name ? { name } : {} }) }, false);
        if (j && j.access_token) { keep(j); status('Compte créé.'); sync(); return }
        status('Compte créé : ouvrez le lien reçu par e-mail, puis revenez ici et touchez « Se connecter ».'); return;
      }
      keep(await api('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password }) }, false)); state.gchecked = false;
      status('Connecté.'); sync(); return;
    }
    if (a === 'sync') { sync(); return }
    if (a === 'chkupd') {
      if (!('serviceWorker' in navigator)) { status('Mise à jour automatique non disponible sur ce navigateur : rechargez la page.'); return }
      status('Recherche d\'une nouvelle version…');
      try {
        const reg = await navigator.serviceWorker.getRegistration(); if (!reg) { location.reload(); return }
        await reg.update();
        let w = reg.waiting || reg.installing;
        for (let t = 0; !reg.waiting && w && t < 40; t++) await new Promise(r => setTimeout(r, 250));
        w = reg.waiting;
        if (w) { if (confirm('Une nouvelle version est disponible. Mettre à jour maintenant ? (vos carnets sont conservés)')) w.postMessage('skip'); else status('Nouvelle version prête : touchez « Mettre à jour » dans le bandeau quand vous voulez.'); }
        else {
          // l'appareil est-il vraiment à jour ? (sur iPhone, une ancienne copie peut rester en mémoire)
          let live = '';
          try { const t = await (await fetch('store.js?fresh=' + Date.now(), { cache: 'no-store' })).text(); live = (t.match(/APP_VERSION = '([^']+)'/) || [])[1] || '' } catch (er) {}
          if (live && live !== APP_VERSION) {
            if (confirm('La version ' + live + ' est en ligne, mais cet appareil utilise encore la ' + APP_VERSION + '. Réparer la mise à jour maintenant ? (vos carnets sont conservés)')) {
              status('Réparation de la mise à jour…');
              try { const ks = await caches.keys(); await Promise.all(ks.filter(k => k.startsWith('tt-')).map(k => caches.delete(k))); await reg.unregister() } catch (er) {}
              location.reload(); return;
            }
            status('Version ' + live + ' disponible : relancez « Vérifier les mises à jour » pour réparer.');
          } else status('Vous avez la dernière version (' + APP_VERSION + ').');
        }
      } catch (er) { status('Vérification impossible pour le moment (hors ligne ?).') }
      return;
    }
    if (a === 'savename') {
      const name = val('me', 'name'); if (!name) { status('Indiquez votre prénom.'); return }
      await token(); const j = await api('/auth/v1/user', { method: 'PUT', body: JSON.stringify({ data: { name } }) });
      ses.name = (j && j.user_metadata && j.user_metadata.name) || name; ls.set(SES, ses);
      if (grp) { state.named = ses.name; await api('/rest/v1/rpc/tt_set_name', { method: 'POST', body: JSON.stringify({ p_name: name }) }).catch(() => {}); loadMembers(true) }
      status('Nom enregistré.'); return;
    }
    if (a === 'nok') { state.note = ''; render(); return }
    if (a === 'gcreate') {
      const name = val('gnew', 'name') || 'Notre voyage';
      if (!confirm('Créer le groupe « ' + name + ' » ? Les carnets de cet appareil y seront partagés.')) return;
      status('Création du groupe…'); await token();
      const j = await api('/rest/v1/rpc/tt_create_group', { method: 'POST', body: JSON.stringify({ p_name: name }) });
      setGroup(j[0]); status('Groupe créé : envoyez le code d\'invitation à vos proches.'); return;
    }
    if (a === 'gjoin') {
      const code = val('gjoin', 'code').replace(/[^0-9a-z]/gi, '').toUpperCase();
      if (code.length < 6) { status('Saisissez le code d\'invitation reçu (8 caractères).'); return }
      if (!confirm('Rejoindre ce groupe ? Vous verrez ses carnets, et les carnets de cet appareil y seront aussi partagés.')) return;
      status('Connexion au groupe…'); await token();
      const j = await api('/rest/v1/rpc/tt_join_group', { method: 'POST', body: JSON.stringify({ p_code: code }) });
      setGroup(j[0]); status('Bienvenue dans le groupe « ' + j[0].name + ' ».'); return;
    }
    if (a === 'acc') { state.accOpen = e.target.closest('[data-u]').dataset.u; state.newInv = false; render(); return }
    if (a === 'acccancel') { state.accOpen = null; render(); return }
    if (a === 'accsave') {
      const uid = e.target.closest('[data-u]').dataset.u, want = readAcc('acc-' + uid), have = (state.allAccess || {})[uid] || [];
      status('Enregistrement des accès…'); await token();
      for (const sc of have.filter(x => !want.includes(x))) await api('/rest/v1/tt_access?group_id=eq.' + grp.id + '&user_id=eq.' + uid + '&scope=eq.' + encodeURIComponent(sc), { method: 'DELETE' });
      const add = want.filter(x => !have.includes(x));
      if (add.length) await api('/rest/v1/tt_access', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(add.map(sc => ({ group_id: grp.id, user_id: uid, scope: sc }))) });
      state.accOpen = null; await loadOwnerData(true); status('Accès enregistrés : ils s\'appliquent à la prochaine synchronisation de ce membre.'); return;
    }
    if (a === 'inew') { state.newInv = true; state.accOpen = null; render(); return }
    if (a === 'icancel') { state.newInv = false; render(); return }
    if (a === 'icreate') {
      const sc = readAcc('invacc'); if (!sc.length && !confirm('Cette invitation n\'ouvre aucune destination. La créer quand même ?')) return;
      await token();
      const j = await api('/rest/v1/tt_invites', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ group_id: grp.id, note: val('inv', 'note') || null, scopes: sc }) });
      state.newInv = false; await loadOwnerData(true);
      const code = j && j[0] && j[0].code; status('Invitation créée' + (code ? ' : code ' + code : '') + '. Touchez « Inviter… » pour l\'envoyer.'); return;
    }
    if (a === 'idel') { const c = e.target.closest('[data-c]').dataset.c; if (!confirm('Supprimer l\'invitation ' + c + ' ? Le code ne marchera plus (les personnes déjà inscrites gardent leurs accès).')) return; await token(); await api('/rest/v1/tt_invites?code=eq.' + c, { method: 'DELETE' }); await loadOwnerData(true); status('Invitation supprimée.'); return }
    if (a === 'icopy' || a === 'isend') {
      const t = inviteText(e.target.closest('[data-c]').dataset.c);
      if (a === 'isend' && navigator.share) { navigator.share({ title: 'Travel & Trip', text: t }).catch(() => {}); return }
      try { await navigator.clipboard.writeText(t); status('Invitation copiée : collez-la dans un message.') } catch (er) { prompt('Copiez cette invitation :', t) } return;
    }
    if (a === 'gcopy') { try { await navigator.clipboard.writeText(inviteText()); status('Invitation copiée : collez-la dans un message.') } catch (er) { prompt('Copiez cette invitation :', inviteText()) } return }
    if (a === 'gsend') { if (navigator.share) { navigator.share({ title: 'Travel & Trip', text: inviteText() }).catch(() => {}) } else { try { await navigator.clipboard.writeText(inviteText()); status('Invitation copiée : collez-la dans un message.') } catch (er) { prompt('Copiez cette invitation :', inviteText()) } } return }
    if (a === 'gcode') {
      if (!confirm('Créer un nouveau code ? L\'ancien ne marchera plus (les membres actuels restent dans le groupe).')) return;
      await token(); const j = await api('/rest/v1/rpc/tt_new_code', { method: 'POST', body: JSON.stringify({ p_group: grp.id }) });
      grp.code = j[0].code; ls.set(GRP, grp); status('Nouveau code créé.'); return;
    }
    if (a === 'gkick') {
      const b = e.target.closest('[data-u]');
      if (!confirm('Retirer ' + (b.dataset.e || 'ce membre') + ' du groupe ? Il ne verra plus les carnets du groupe.')) return;
      await token(); await api('/rest/v1/tt_members?group_id=eq.' + grp.id + '&user_id=eq.' + encodeURIComponent(b.dataset.u), { method: 'DELETE' });
      loadMembers(true); status('Membre retiré.'); return;
    }
    if (a === 'gleave') {
      if (!confirm('Quitter le groupe « ' + grp.name + ' » ? Les carnets restent sur cet appareil, mais vous ne recevrez plus les changements.')) return;
      await token(); await api('/rest/v1/tt_members?group_id=eq.' + grp.id + '&user_id=eq.' + ses.uid, { method: 'DELETE' });
      grp = null; ls.del(GRP); state.members = null; status('Vous avez quitté le groupe.'); sync(); return;
    }
    if (a === 'gdel') {
      if (!confirm('Supprimer le groupe « ' + grp.name + ' » pour tout le monde ? Les carnets partagés seront effacés en ligne ; chacun garde la copie de son appareil. Cette action est définitive.')) return;
      await token(); await api('/rest/v1/tt_groups?id=eq.' + grp.id, { method: 'DELETE' });
      grp = null; ls.del(GRP); state.members = null; status('Groupe supprimé. Vos carnets restent sur cet appareil.'); sync(); return;
    }
    if (a === 'logout') { if (!confirm('Se déconnecter sur cet appareil ? Vos carnets restent enregistrés ici.')) return; ses = null; ls.del(SES); grp = null; ls.del(GRP); state.members = null; status('Déconnecté.'); return }
    if (a === 'cfgfile') {
      const blob = new Blob([JSON.stringify({ url: base(), key: cfg.key }, null, 1)], { type: 'application/json' });
      const f = new File([blob], 'config.json', { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f], title: 'config.json' }); return } catch (er) { if (er.name === 'AbortError') return } }
      const u = URL.createObjectURL(blob), l = document.createElement('a'); l.href = u; l.download = 'config.json'; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
      status('Déposez config.json dans le dossier travel-trip sur GitHub : vos proches n\'auront plus à saisir l\'adresse ni la clé.'); return;
    }
    if (a === 'export') {
      const out = {}; for (const k in docs) if (docs[k].d != null) out[k] = docs[k].d;
      const blob = new Blob([JSON.stringify({ app: 'Travel & Trip', version: APP_VERSION, date: new Date().toISOString(), docs: out }, null, 1)], { type: 'application/json' });
      const f = new File([blob], 'travel-trip-sauvegarde-' + new Date().toISOString().slice(0, 10) + '.json', { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f], title: 'Sauvegarde Travel & Trip' }); return } catch (er) { if (er.name === 'AbortError') return } }
      const u = URL.createObjectURL(blob), l = document.createElement('a'); l.href = u; l.download = f.name; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); return;
    }
    if (a === 'import') {
      const i = document.createElement('input'); i.type = 'file'; i.accept = 'application/json,.json';
      i.onchange = async () => {
        try {
          const j = JSON.parse(await i.files[0].text()); const src = j.docs || j; const ks = Object.keys(src).filter(k => /^[a-z]+\/[\w-]+$/i.test(k));
          if (!ks.length) throw new Error('fichier non reconnu');
          if (!confirm('Importer ' + ks.length + ' élément(s) ? Les carnets de même nom seront remplacés.')) return;
          const now = Date.now(); ks.forEach(k => docs[k] = { d: src[k], u: now, x: 1 }); persist(); emit(ks); schedulePush(); status('Sauvegarde importée.');
        } catch (er) { status('Import impossible : ' + er.message) }
      };
      i.click(); return;
    }
  } catch (er) { status(frFail(er.message)) }
}

/* ---------- partage : lien de cette application ---------- */
function fixShare() {
  const l = document.getElementById('share-l'); if (!l) return;
  l.value = location.origin + location.pathname;
  const m = document.querySelector('#share-p .meta'); if (m) m.textContent = 'Envoyez ce lien : sur iPhone, ouvrez-le dans Safari puis « Partager › Sur l\'écran d\'accueil » ; sur Android, menu ⋮ › « Installer l\'application ».';
  const c = document.getElementById('share-c');
  if (c && navigator.share) { const s = document.createElement('button'); s.type = 'button'; s.textContent = 'Envoyer…'; s.onclick = () => navigator.share({ title: 'Travel & Trip', url: l.value }).catch(() => {}); c.after(s) }
}

/* ---------- mises à jour de l'application ---------- */
function offerUpdate(w) {
  if (document.getElementById('upd')) return;
  const d = document.createElement('div'); d.id = 'upd'; d.innerHTML = '<span>Nouvelle version disponible</span><button type="button">Mettre à jour</button>';
  d.querySelector('button').onclick = () => w.postMessage('skip');
  document.body.appendChild(d);
}
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload() } });
  navigator.serviceWorker.register('sw.js').then(reg => {
    if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(w) }) });
    setInterval(() => reg.update().catch(() => {}), 30 * 60000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}) });
  }).catch(() => {});
}

const start = () => { mount(); fixShare(); sync() };
document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start) : start();
})();
