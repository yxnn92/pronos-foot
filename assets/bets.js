// =================== Mes paris : suivi de bankroll ===================
// Tout reste sur le téléphone (localStorage). Les paris enregistrés depuis « Mon combiné »
// se règlent tout seuls quand les matchs sont terminés (sauf paris joueurs et NBA : à régler à la main).
// Ce fichier est chargé par app.js, qui lui passe ses outils (ctx).

export const BOOKMAKERS = ['Betclic', 'Winamax', 'Unibet', 'Parions Sport', 'PMU', 'Bwin', 'ZEbet', 'Betsson', 'Bet365', 'Autre'];
export const SPORTS = ['Foot', 'NBA', 'Tennis', 'Rugby', 'Basket', 'Hockey', 'Autre'];
const STATUS = { pending: ['En cours', ''], won: ['Gagné', 'win'], lost: ['Perdu', 'lose'], void: ['Remboursé', ''], cashout: ['Cash-out', 'big'], half_won: ['½ gagné', 'win'], half_lost: ['½ perdu', 'lose'] };
const KEY = 'mesParis';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export function createBets(ctx) {
  const { $, view, esc, odd, toast, haptic, gradePick, getM, PLAYER_TYPES, openSheet, closeSheet } = ctx;
  let db = null;
  const load = () => {
    try { db = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { db = null; }
    if (!db || !Array.isArray(db.books) || !db.books.length) db = { books: [{ id: 'main', name: 'Ma bankroll', start: 100 }], cur: 'main', bets: [] };
    if (!db.books.find((b) => b.id === db.cur)) db.cur = db.books[0].id;
    db.bets = (db.bets || []).filter((b) => b && b.id);
  };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { toast('Mémoire du téléphone pleine'); } ctx.onChange?.(); };
  load();
  const ui = { period: 'all', sport: 'all', bm: 'all', max: 30, view: 'list', q: '', searching: false };

  // ---------- calculs ----------
  const num = (v, d = 0) => { const x = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(x) ? x : d; };
  const eur = (x, sign = false) => (sign && x > 0 ? '+' : '') + (Math.round(x * 100) / 100).toFixed(2).replace('.', ',').replace('-', '−') + ' €';
  // Gain net d'un pari réglé. Pari gratuit (freebet) : la mise n'est pas rendue et rien n'est perdu.
  // Les bookmakers arrondissent les gains au centime inférieur (9,80 × 2,57 = 25,186 → 25,18 €)
  const payout = (s, o) => Math.floor(s * o * 100 + 1e-6) / 100;
  function profit(b) {
    const s = num(b.stake), o = num(b.odds, 1), fb = !!b.freebet;
    switch (b.status) {
      case 'won': return payout(s, o) - s;
      case 'lost': return fb ? 0 : -s;
      case 'cashout': return num(b.cash) - (fb ? 0 : s);
      case 'half_won': return (s / 2) * (o - 1);
      case 'half_lost': return fb ? 0 : -s / 2;
      default: return 0;
    }
  }
  const settled = (b) => b.status !== 'pending';
  const counted = (b) => settled(b) && b.status !== 'void';
  const staked = (b) => (b.freebet ? 0 : num(b.stake));
  const book = () => db.books.find((b) => b.id === db.cur);
  const bookBets = () => db.bets.filter((b) => b.book === db.cur);
  function inPeriod(b, p) {
    if (p === 'all') return true;
    const t = Date.parse(b.date), now = Date.now();
    if (p === '7') return t > now - 7 * 864e5;
    if (p === '30') return t > now - 30 * 864e5;
    if (p === '90') return t > now - 90 * 864e5;
    if (p === 'year') return new Date(t).getFullYear() === new Date().getFullYear();
    if (p === 'month') { const d = new Date(t), n = new Date(); return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth(); }
    return true;
  }
  function stats(arr) {
    const done = arr.filter(counted).sort((a, b) => a.date.localeCompare(b.date));
    const won = done.filter((b) => profit(b) > 0).length, lost = done.filter((b) => profit(b) < 0).length;
    const pr = done.reduce((t, b) => t + profit(b), 0), st = done.reduce((t, b) => t + staked(b), 0);
    let best = 0, worst = 0, cur = 0, curW = 0, curL = 0;
    for (const b of done) { const p = profit(b); if (p > 0) { curW++; curL = 0; } else if (p < 0) { curL++; curW = 0; } best = Math.max(best, curW); worst = Math.max(worst, curL); }
    cur = curW ? curW : -curL;
    const avgOdds = done.length ? done.reduce((t, b) => t + num(b.odds, 1), 0) / done.length : 0;
    const avgStake = done.length ? done.reduce((t, b) => t + num(b.stake), 0) / done.length : 0;
    const top = done.reduce((m, b) => (profit(b) > (m ? profit(m) : 0) ? b : m), null);
    const pending = arr.filter((b) => b.status === 'pending');
    return { n: done.length, won, lost, rate: won + lost ? won / (won + lost) : 0, profit: pr, staked: st, roi: st ? pr / st : 0, best, worst, cur, avgOdds, avgStake, top, pending: pending.length, atRisk: pending.reduce((t, b) => t + staked(b), 0), potential: pending.reduce((t, b) => t + payout(num(b.stake), num(b.odds, 1)), 0) };
  }

  // ---------- réglage automatique des paris du site ----------
  function autoSettle() {
    const M = getM(); if (!M) return 0;
    let changed = 0;
    for (const b of db.bets) {
      if (b.status !== 'pending' || !b.legs?.some((l) => l.ref)) continue;
      for (const l of b.legs) {
        if (l.res || !l.ref) continue;
        const [mid, type, key] = l.ref.split('|');
        if (l.ref.startsWith('nba|') || PLAYER_TYPES[type]) continue;
        const m = M.matches.find((x) => x.id === mid);
        if (!m || !m.completed || m.hs == null) continue;
        if (/Canceled|Postponed|Abandoned/i.test(m.detail || '')) { l.res = 'v'; continue; }
        l.res = gradePick({ type, key }, m.hs, m.as) ? 'w' : 'l';
        l.score = `${m.hs}-${m.as}`;
      }
      if (b.legs.some((l) => l.res === 'l')) { b.status = 'lost'; b.auto = true; changed++; }
      else if (b.legs.every((l) => l.res)) {
        b.status = b.legs.every((l) => l.res === 'v') ? 'void' : 'won'; b.auto = true; changed++;
        // jambe annulée : sa cote compte pour 1
        if (b.legs.some((l) => l.res === 'v')) b.odds = Math.round(b.legs.filter((l) => l.res === 'w').reduce((t, l) => t * num(l.odds, 1), 1) * 100) / 100;
      }
    }
    if (changed) save();
    return changed;
  }

  // ---------- petits morceaux d'affichage ----------
  const ST_TAG = { pending: ['En attente', 'wait'], won: ['Gagné', 'win'], lost: ['Perdu', 'lose'], void: ['Remboursé', 'void'], cashout: ['Cash-out', 'cash'], half_won: ['½ gagné', 'win'], half_lost: ['½ perdu', 'lose'] };
  const statusTag = (b) => { const [t, c] = ST_TAG[b.status] || ST_TAG.pending; return `<span class="bt-badge ${c}">${t}</span>`; };
  const fDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
  const fHour = new Intl.DateTimeFormat('fr-FR', { hour: 'numeric', minute: '2-digit' });
  const fullDate = (iso) => `${fDate.format(new Date(iso))} à ${fHour.format(new Date(iso)).replace(' h ', ':')}`;
  const fMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
  const kpi = (v, l, cls = '') => `<div class="card kpi"><div><div class="v ${cls}">${v}</div><div class="l">${l}</div></div></div>`;
  const SPORT_ICON = { Foot: '⚽', NBA: '🏀', Basket: '🏀', Tennis: '🎾', Rugby: '🏉', Hockey: '🏒', Autre: '🎯' };
  const ICON = {
    wallet: '<svg viewBox="0 0 24 24"><path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/><path d="M3 7h16a2 2 0 0 1 2 2v6h-5a3 3 0 0 1 0-6h5"/></svg>',
    updown: '<svg viewBox="0 0 24 24"><path d="M8 9l4-4 4 4M8 15l4 4 4-4"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
    filter: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M7.5 9.5h9M9 12.5h6M10.5 15.5h3"/></svg>',
    stats: '<svg viewBox="0 0 24 24"><path d="M5 20V11M12 20V5M19 20v-7"/></svg>',
    list: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 9h10M7 13h10M7 17h6"/></svg>',
    pencil: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
    tag: '<svg viewBox="0 0 24 24"><path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.3"/></svg>',
    check: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 10"/></svg>',
    camera: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  };
  const legState = (l, b) => l.res || (b.status === 'won' ? 'w' : b.status === 'lost' && (b.legs || []).length === 1 ? 'l' : b.status === 'void' ? 'v' : '');
  const legIcon = (s) => `<i class="bt-dot ${s || 'p'}">${s === 'w' ? '✓' : s === 'l' ? '✕' : s === 'v' ? '↺' : ''}</i>`;
  function betCard(b) {
    const legs = b.legs?.length ? b.legs : [{ sel: 'Pari', odds: b.odds }], p = profit(b), combi = legs.length > 1;
    const states = legs.map((l) => legState(l, b)), done = states.filter(Boolean).length;
    const cnt = { w: states.filter((s) => s === 'w').length, l: states.filter((s) => s === 'l').length, p: states.filter((s) => !s).length };
    const sp = SPORT_ICON[b.sport] || '🎯';
    const title = combi ? `Combiné <span class="bt-sp">${sp}</span><small>${legs.length}</small>` : 'Simple';
    return `<div class="bt-card ${b.status}" data-bet="${esc(b.id)}">
      <div class="bt-head">${statusTag(b)}<b class="bt-title">${title}</b><button class="bt-ico" data-edit aria-label="Modifier">${ICON.pencil}</button></div>
      ${combi ? `<div class="bt-prog"><i style="width:${(done / legs.length) * 100}%"></i></div>
      <div class="bt-cnt">${cnt.w ? `<span class="bt-chip">${legIcon('w')}${cnt.w}</span>` : ''}${cnt.l ? `<span class="bt-chip">${legIcon('l')}${cnt.l}</span>` : ''}${cnt.p ? `<span class="bt-chip">${legIcon('')}${cnt.p}</span>` : ''}</div>` : ''}
      <div class="bt-legs">${legs.map((l, i) => `<div class="bt-leg-row">
        <div class="bt-leg-main">${legIcon(states[i])}<span class="bt-mk">${esc(l.market || '')}</span> <b class="bt-sel">${esc(l.sel || '')}</b></div><b class="bt-lo">${odd(l.odds)}</b>
        ${l.ev ? `<div class="bt-ev"><span>${sp}</span>${esc(l.ev)}${l.score ? ` · ${esc(l.score)}` : ''}</div>` : ''}</div>`).join('')}</div>
      <div class="bt-sum"><div><span>Cote totale</span><b>${odd(b.odds)}</b></div><div><span>Mise${b.freebet ? ' (freebet)' : ''}</span><b>${eur(num(b.stake))}</b></div></div>
      <div class="bt-gain">${b.status === 'pending' ? `<span>Gain potentiel</span><b class="pot">${eur(payout(num(b.stake), num(b.odds, 1)))}</b>`
        : `<span>${p > 0 ? 'Bénéfice' : p < 0 ? 'Perte' : 'Résultat'}</span><b class="${p > 0 ? 'up' : p < 0 ? 'down' : ''}">${eur(p, true)}</b>`}</div>
      <div class="bt-meta"><span class="bt-tagi">${ICON.tag}${b.tag ? esc(b.tag) : ''}</span><span>${esc(b.bm)} · ${fullDate(b.date)}</span></div>
      ${b.status === 'pending' ? `<button class="bt-close" data-close>${ICON.check}Clôturer</button>` : ''}
    </div>`;
  }
  // Courbe de la bankroll (SVG, pas de librairie)
  function chart(arr, start) {
    const done = arr.filter(counted).sort((a, b) => a.date.localeCompare(b.date));
    if (done.length < 2) return '<div class="empty small" style="padding:26px 0">La courbe apparaît après 2 paris clôturés.</div>';
    const pts = [start]; let v = start; for (const b of done) { v += profit(b); pts.push(v); }
    const W = 640, H = 180, P = 8, min = Math.min(...pts), max = Math.max(...pts), span = max - min || 1;
    const x = (i) => P + (i * (W - 2 * P)) / (pts.length - 1), y = (val) => H - P - ((val - min) * (H - 2 * P)) / span;
    const line = pts.map((val, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(val).toFixed(1)}`).join('');
    const col = v >= start ? 'var(--win)' : 'var(--lose)', base = y(start).toFixed(1);
    return `<svg class="bt-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Évolution de la bankroll">
      <defs><linearGradient id="btg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".28"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
      <line x1="${P}" x2="${W - P}" y1="${base}" y2="${base}" stroke="var(--line)" stroke-dasharray="4 4"/>
      <path d="${line}L${x(pts.length - 1).toFixed(1)},${H - P}L${P},${H - P}Z" fill="url(#btg)"/>
      <path d="${line}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
    </svg><div class="row-between small muted" style="margin-top:4px"><span>Min ${eur(min)}</span><span>Max ${eur(max)}</span></div>`;
  }
  function breakdown(title, arr, keyFn, labelFn = (k) => esc(k), sortFn) {
    const g = new Map(); for (const b of arr.filter(counted)) { const k = keyFn(b); if (!g.has(k)) g.set(k, []); g.get(k).push(b); }
    if (!g.size) return '';
    const rows = [...g.entries()].sort(sortFn || ((a, b) => b[1].length - a[1].length)).map(([k, a]) => {
      const s = stats(a);
      return `<tr><td class="l">${labelFn(k)}</td><td>${s.n}</td><td><span class="rate">${Math.round(s.rate * 100)} %</span></td><td>${s.staked ? (s.roi >= 0 ? '+' : '') + (s.roi * 100).toFixed(1) + ' %' : '–'}</td><td class="${s.profit >= 0 ? 'up' : 'down'}">${eur(s.profit, true)}</td></tr>`;
    }).join('');
    return `<h3>${title}</h3><div class="card table-wrap"><table><thead><tr><th class="l"></th><th>Paris</th><th>Réussite</th><th>ROI</th><th>Gains</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  const oddsBand = (b) => { const o = num(b.odds, 1); return o < 1.5 ? '1 · < 1,50' : o < 2 ? '2 · 1,50 – 2' : o < 3 ? '3 · 2 – 3' : o < 5 ? '4 · 3 – 5' : '5 · 5 et +'; };
  const PERIODS = [['all', 'Tout'], ['7', '7 jours'], ['30', '30 jours'], ['month', 'Ce mois'], ['90', '3 mois'], ['year', 'Cette année']];

  // ---------- l'onglet ----------
  function topBar(right) {
    return `<div class="bt-top-bar"><button class="bt-book" id="btBook">${ICON.wallet}<b>${esc(book().name)}</b>${ICON.updown}</button><div class="bt-tools">${right}</div></div>`;
  }
  function render() {
    autoSettle();
    if (ui.view === 'stats') return renderStats();
    const all = bookBets();
    const q = (ui.q || '').toLowerCase();
    const match = (b) => (!q || JSON.stringify([b.legs, b.tag, b.note, b.bm]).toLowerCase().includes(q)) && inPeriod(b, ui.period) && (ui.sport === 'all' || b.sport === ui.sport) && (ui.bm === 'all' || b.bm === ui.bm);
    const arr = all.filter(match);
    const pending = arr.filter((b) => b.status === 'pending').sort((a, b) => b.date.localeCompare(a.date));
    const done = arr.filter(settled).sort((a, b) => b.date.localeCompare(a.date));
    const atRisk = pending.reduce((t, b) => t + staked(b), 0);
    const filtered = ui.period !== 'all' || ui.sport !== 'all' || ui.bm !== 'all';
    let html = topBar(all.length ? `<button class="bt-ico ${ui.searching ? 'on' : ''}" id="btSearch" aria-label="Rechercher">${ICON.search}</button><button class="bt-ico ${filtered ? 'on' : ''}" id="btFilter" aria-label="Filtrer">${ICON.filter}</button><button class="bt-ico" id="btStats" aria-label="Statistiques">${ICON.stats}</button>` : `<button class="bt-ico" id="btStats" aria-label="Statistiques">${ICON.stats}</button>`);
    if (ui.searching) html += `<input id="btQ" class="bt-q" placeholder="Équipe, pari, étiquette…" value="${esc(ui.q || '')}" autocomplete="off">`;
    if (!all.length) {
      html += `<div class="bt-empty">${ICON.list}<h3>Pas encore de paris</h3><p>Prends ton pari en capture d'écran et laisse le site le remplir, ou ajoute-le à la main.</p>
        <button class="bt-cta" data-scan>${ICON.camera}Importer une capture</button><button class="bt-link" data-manual>ou saisir manuellement</button></div>`;
    } else {
      html += `<div class="bt-sec"><h2>En cours</h2><span>${eur(atRisk)} en jeu</span></div>`;
      html += pending.length ? pending.map(betCard).join('') : '<div class="bt-none">Aucun pari en cours.</div>';
      if (done.length) {
        const sd = stats(done);
        html += `<div class="bt-sec"><h2>Terminés</h2><span class="${sd.profit >= 0 ? 'up' : 'down'}">${eur(sd.profit, true)}</span></div>`;
        html += done.slice(0, ui.max).map(betCard).join('');
        if (done.length > ui.max) html += `<button class="btn-sm ghost bt-more" id="btMoreList">Voir plus (${done.length - ui.max})</button>`;
      }
    }
    html += `<button class="bt-fab" id="btFab" aria-label="Ajouter un pari">${ICON.plus}</button>`;
    view.innerHTML = `<div class="bt-page">${html}</div>`;
    bind();
  }
  function renderStats() {
    const bk = book(), all = bookBets();
    const arr = all.filter((b) => inPeriod(b, ui.period) && (ui.sport === 'all' || b.sport === ui.sport) && (ui.bm === 'all' || b.bm === ui.bm));
    const s = stats(arr), sAll = stats(all), bankroll = num(bk.start) + sAll.profit;
    const before = all.filter((b) => counted(b) && !inPeriod(b, ui.period)).reduce((t, b) => t + profit(b), 0);
    view.innerHTML = `<div class="bt-page">${topBar(`<button class="bt-ico on" id="btStats" aria-label="Retour aux paris">${ICON.list}</button><button class="bt-ico" id="btMore" aria-label="Options">⋯</button>`)}
      <div class="card pad bt-hero"><div class="eyebrow">Bankroll actuelle</div><div class="bt-big">${eur(bankroll)}</div>
        <div class="small muted">Départ ${eur(num(bk.start))} · <span class="${sAll.profit >= 0 ? 'up' : 'down'}">${eur(sAll.profit, true)}</span>${sAll.pending ? ` · ${eur(sAll.atRisk)} en jeu` : ''}</div>
        <div class="filters" style="margin:14px 0 8px"><div class="chips">${PERIODS.map(([k, l]) => `<button class="chip ${ui.period === k ? 'active' : ''}" data-btp="${k}">${l}</button>`).join('')}</div></div>
        ${chart(arr, num(bk.start) + (ui.period === 'all' ? 0 : before))}</div>
      <div class="kpis bt-kpis">
        ${kpi(eur(s.profit, true), 'Bénéfice', s.profit >= 0 ? 'up' : 'down')}
        ${kpi(s.staked ? (s.roi >= 0 ? '+' : '') + (s.roi * 100).toFixed(1) + ' %' : '–', 'ROI (bénéfice / mises)', s.roi >= 0 ? 'up' : 'down')}
        ${kpi(s.won + s.lost ? Math.round(s.rate * 100) + ' %' : '–', `Réussite · ${s.won} G / ${s.lost} P`)}
        ${kpi(s.n, `Paris clôturés · ${s.pending} en cours`)}
        ${kpi(s.n ? odd(s.avgOdds) : '–', 'Cote moyenne')}
        ${kpi(s.n ? eur(s.avgStake) : '–', 'Mise moyenne')}
        ${kpi(eur(s.staked), 'Total misé')}
        ${kpi(s.cur > 0 ? `${s.cur} ✓` : s.cur < 0 ? `${-s.cur} ✕` : '–', `Série en cours · record ${s.best} ✓ / ${s.worst} ✕`)}
      </div>
      ${s.n ? `${breakdown('Par bookmaker', arr, (b) => b.bm)}${breakdown('Par sport', arr, (b) => b.sport)}
      ${breakdown('Simple ou combiné', arr, (b) => ((b.legs || []).length > 1 ? 'Combiné' : 'Simple'))}
      ${breakdown('Par type de pari', arr.filter((b) => (b.legs || []).length === 1 && b.legs[0].market), (b) => b.legs[0].market)}
      ${breakdown('Par tranche de cote', arr, oddsBand, (k) => k.slice(4), (a, b) => a[0].localeCompare(b[0]))}
      ${breakdown('Par étiquette', arr.filter((b) => b.tag), (b) => b.tag, (k) => '#' + esc(k))}
      ${breakdown('Par mois', arr, (b) => b.date.slice(0, 7), (k) => fMonth.format(new Date(k + '-15T12:00:00')), (a, b) => b[0].localeCompare(a[0]))}
      ${s.top ? `<p class="note">🏆 Plus gros gain : <b>${eur(profit(s.top), true)}</b> le ${fullDate(s.top.date)} (cote ${odd(s.top.odds)}).</p>` : ''}` : '<div class="card pad empty">Les stats apparaissent dès ton premier pari clôturé.</div>'}
      <p class="note">Tes paris restent sur ce téléphone : pense à faire une sauvegarde (bouton ⋯). Freebet : la mise n'est pas comptée dans le ROI. Joue responsable : 18+ · Joueurs Info Service 09 74 75 13 13.</p>
      <button class="bt-fab" id="btFab" aria-label="Ajouter un pari">${ICON.plus}</button></div>`;
    bind();
  }
  function bind() {
    view.querySelectorAll('[data-btp]').forEach((b) => b.onclick = () => { ui.period = b.dataset.btp; render(); });
    $('#btMoreList')?.addEventListener('click', () => { ui.max += 30; render(); });
    $('#btStats')?.addEventListener('click', () => { ui.view = ui.view === 'stats' ? 'list' : 'stats'; render(); window.scrollTo({ top: 0 }); });
    $('#btMore')?.addEventListener('click', () => openOptions());
    $('#btSearch')?.addEventListener('click', () => { ui.searching = !ui.searching; if (!ui.searching) ui.q = ''; render(); $('#btQ')?.focus(); });
    $('#btQ')?.addEventListener('input', (e) => { ui.q = e.target.value; const pos = e.target.selectionStart; render(); const i = $('#btQ'); i.focus(); i.setSelectionRange(pos, pos); });
    $('#btFilter')?.addEventListener('click', () => openFilters());
    $('#btBook').onclick = () => openBooks();
    $('#btFab').onclick = () => openAddMenu();
    view.querySelector('[data-scan]')?.addEventListener('click', () => pickImage());
    view.querySelector('[data-manual]')?.addEventListener('click', () => openForm());
    view.querySelectorAll('[data-bet]').forEach((c) => c.onclick = (e) => {
      const b = db.bets.find((x) => x.id === c.dataset.bet); if (!b) return;
      if (e.target.closest('[data-close]')) { openClose(b); return; }
      openForm(b);
    });
  }

  // ---------- feuilles : bankroll, filtres, ajout, clôture ----------
  function sheet(title, body) { $('#modalBody').innerHTML = `<div class="bt-sheet"><div class="bt-sheet-t">${title}</div>${body}</div>`; openSheet(); }
  function openBooks() {
    sheet('Bankroll', `<div class="bt-opts">${db.books.map((b) => { const s = stats(db.bets.filter((x) => x.book === b.id)); return `<button class="bt-opt ${b.id === db.cur ? 'on' : ''}" data-bk="${esc(b.id)}"><span>${ICON.wallet}${esc(b.name)}</span><b>${eur(num(b.start) + s.profit)}</b></button>`; }).join('')}
      <button class="bt-opt" data-bk="__new"><span>${ICON.plus}Nouvelle bankroll</span></button></div><button class="btn-sm ghost" id="btOpts" style="margin-top:12px">⋯ Options de « ${esc(book().name)} »</button>`);
    $('#modalBody').querySelectorAll('[data-bk]').forEach((x) => x.onclick = () => {
      if (x.dataset.bk === '__new') { const n = prompt('Nom de la nouvelle bankroll', 'Bankroll ' + (db.books.length + 1)); if (!n) return; const st = num(prompt('Capital de départ (€)', '100'), 100); const id = uid(); db.books.push({ id, name: n.trim().slice(0, 40), start: st }); db.cur = id; }
      else db.cur = x.dataset.bk;
      save(); haptic('medium'); closeSheet(); render();
    });
    $('#btOpts').onclick = () => openOptions();
  }
  function openFilters() {
    const all = bookBets(), sports = [...new Set(all.map((b) => b.sport))], bms = [...new Set(all.map((b) => b.bm))];
    const chips = (key, list, label) => `<div class="eyebrow" style="margin:14px 0 8px">${label}</div><div class="chips bt-wrap">${list.map(([k, l]) => `<button class="chip ${ui[key] === k ? 'active' : ''}" data-f="${key}" data-v="${esc(k)}">${esc(l)}</button>`).join('')}</div>`;
    sheet('Filtrer', chips('period', PERIODS, 'Période') + chips('sport', [['all', 'Tous'], ...sports.map((x) => [x, x])], 'Sport') + chips('bm', [['all', 'Tous'], ...bms.map((x) => [x, x])], 'Bookmaker')
      + '<div class="row-between" style="margin-top:18px"><button class="btn-sm ghost" id="fReset">Tout afficher</button><button class="btn-sm" id="fOk">Valider</button></div>');
    $('#modalBody').querySelectorAll('[data-f]').forEach((x) => x.onclick = () => { ui[x.dataset.f] = x.dataset.v; haptic('tick'); $('#modalBody').querySelectorAll(`[data-f="${x.dataset.f}"]`).forEach((y) => y.classList.toggle('active', y === x)); });
    $('#fReset').onclick = () => { ui.period = 'all'; ui.sport = 'all'; ui.bm = 'all'; closeSheet(); render(); };
    $('#fOk').onclick = () => { closeSheet(); render(); };
  }
  function openAddMenu() {
    sheet('Ajouter un pari', `<div class="bt-opts">
      <button class="bt-opt big" id="aScan"><span>${ICON.camera}<span><b>Importer une capture</b><small>Capture d'écran du ticket Winamax</small></span></span></button>
      <button class="bt-opt big" id="aPaste"><span>${ICON.list}<span><b>Coller le texte du ticket</b><small>iPhone : appui long sur la capture → Copier le texte</small></span></span></button>
      <button class="bt-opt big" id="aManual"><span>${ICON.pencil}<span><b>Saisir manuellement</b><small>Tu remplis toi-même</small></span></span></button></div>`);
    $('#aScan').onclick = () => { closeSheet(); pickImage(); };
    $('#aManual').onclick = () => openForm();
    $('#aPaste').onclick = () => openPaste();
  }
  function openClose(b) {
    const legs = b.legs || [];
    sheet('Clôturer le pari', `<p class="small muted" style="margin-top:0">${esc(legs.map((l) => l.sel).join(' · '))} · cote ${odd(b.odds)} · mise ${eur(num(b.stake))}</p>
      <div class="bt-settle">
        <button data-r="won" class="win"><b>Gagné</b><small>${eur(payout(num(b.stake), num(b.odds, 1)) - num(b.stake), true)}</small></button>
        <button data-r="lost" class="lose"><b>Perdu</b><small>${eur(b.freebet ? 0 : -num(b.stake), true)}</small></button>
        <button data-r="void"><b>Remboursé</b><small>0,00 €</small></button>
        <button data-r="cashout" class="cash"><b>Cash-out</b><small>montant encaissé</small></button></div>
      <label class="bt-cashl" id="cCash" hidden>Montant encaissé (€)<input type="number" step="0.01" min="0" inputmode="decimal" id="cAmt"><button class="btn-sm" id="cOk" style="margin-top:10px">Valider le cash-out</button></label>`);
    const done = (st) => {
      b.status = st; b.auto = false;
      if (st === 'won') legs.forEach((l) => { l.res = l.res === 'v' ? 'v' : 'w'; });
      save(); haptic(st === 'won' ? 'success' : st === 'lost' ? 'error' : 'medium'); closeSheet(); render();
      toast(st === 'won' ? `Gagné : ${eur(profit(b), true)} 🎉` : st === 'lost' ? 'Pari perdu' : st === 'void' ? 'Pari remboursé' : `Cash-out : ${eur(profit(b), true)}`);
    };
    $('#modalBody').querySelectorAll('[data-r]').forEach((x) => x.onclick = () => { if (x.dataset.r === 'cashout') { $('#cCash').hidden = false; $('#cAmt').focus(); return; } done(x.dataset.r); });
    $('#cOk').onclick = () => { const v = num($('#cAmt').value, -1); if (v < 0) { toast('Indique le montant'); return; } b.cash = v; done('cashout'); };
  }

  // ---------- import : capture d'écran ou texte collé ----------
  function pickImage() {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = () => { const f = inp.files?.[0]; if (f) scanFile(f); };
    inp.click();
  }
  async function scanFile(file) {
    sheet('Lecture de la capture…', `<div class="bt-scan"><div class="bt-spin"></div><p id="scMsg">Préparation…</p><div class="bt-prog"><i id="scBar" style="width:4%"></i></div>
      <p class="small muted">Tout se passe sur ton téléphone : rien n'est envoyé sur internet. La première fois, le lecteur se télécharge (≈ 5 Mo).</p></div>`);
    const msg = (t, p) => { const m = $('#scMsg'), bar = $('#scBar'); if (m) m.textContent = t; if (bar && p != null) bar.style.width = Math.round(p * 100) + '%'; };
    try {
      const S = await import('./scan.js?v=45');
      const text = await S.readImage(file, (m) => {
        if (m.status === 'recognizing text') msg('Lecture du ticket…', 0.35 + m.progress * 0.65);
        else if (/load|initializ/.test(m.status)) msg('Chargement du lecteur…', 0.05 + (m.progress || 0) * 0.3);
      });
      fromText(text, S, true);
    } catch (e) {
      sheet('Lecture impossible', `<p>La capture n'a pas pu être lue (${esc(e.message || e)}).</p><button class="btn-sm" id="scManual">Saisir manuellement</button>`);
      $('#scManual').onclick = () => openForm();
    }
  }
  function openPaste() {
    sheet('Coller le texte du ticket', `<p class="small muted" style="margin-top:0">Sur iPhone : ouvre la capture dans Photos, appuie longuement sur le texte, touche <b>Tout sélectionner</b> puis <b>Copier</b>, et colle ici.</p>
      <textarea id="pTxt" rows="9" class="bt-ta" placeholder="Milan AC - Côme&#10;Les 2 équipes marquent - Oui 1,46&#10;…"></textarea><button class="btn-sm" id="pOk" style="margin-top:12px">Lire le texte</button>`);
    $('#pOk').onclick = async () => { const S = await import('./scan.js?v=45'); fromText($('#pTxt').value, S, false); };
  }
  function fromText(text, S, fromImage) {
    const r = S.parseSlip(text), M = getM();
    if (!r.legs.length && !r.stake) {
      sheet('Rien de reconnu', `<p>Je n'ai pas trouvé de pari dans ${fromImage ? 'cette capture' : 'ce texte'}. Vérifie que la capture montre bien le ticket (matchs, cotes et mise), ou saisis-le à la main.</p>
        <details class="small muted"><summary>Texte lu</summary><pre class="bt-raw">${esc(text)}</pre></details><button class="btn-sm" id="scManual" style="margin-top:12px">Saisir manuellement</button>`);
      $('#scManual').onclick = () => openForm();
      return;
    }
    const legs = r.legs.map((l) => {
      const m = M ? S.findMatch(l.ev, M.matches) : null, ref = m ? S.legRef(l, m) : null;
      return { ev: l.ev, market: l.market, sel: l.sel, odds: l.odds, ...(ref ? { ref, date: m.date } : {}) };
    });
    const firstDate = legs.map((l) => l.date).filter(Boolean).sort()[0];
    haptic('success');
    openForm(null, { legs: legs.length ? legs : [{ ev: '', market: '', sel: '', odds: r.odds || '' }], odds: r.odds || '', stake: r.stake ?? lastStake(), bm: r.bm, status: r.status, sport: 'Foot', date: new Date().toISOString(), _scanned: true, _raw: text, _eventDate: firstDate });
  }

  // ---------- formulaire : ajouter / modifier un pari ----------
  const localInput = (iso) => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  function openForm(bet, prefill) {
    const edit = !!bet;
    const b = bet ? JSON.parse(JSON.stringify(bet)) : { id: uid(), book: db.cur, date: new Date().toISOString(), sport: 'Foot', bm: lastBm(), legs: [{ ev: '', market: '', sel: '', odds: '' }], odds: '', stake: lastStake(), status: 'pending', ...prefill };
    let oddsTouched = edit || !!prefill?.odds;
    const legOdds = () => Math.round(b.legs.reduce((t, l) => t * num(l.odds, 1), 1) * 100) / 100;
    const draw = () => {
      const legsHtml = b.legs.map((l, i) => `<div class="bt-leg">
        <div class="bt-leg-h"><span class="eyebrow">${b.legs.length > 1 ? 'Sélection ' + (i + 1) : 'Sélection'}${l.ref ? ' · <span class="up">suivi auto</span>' : ''}</span>${b.legs.length > 1 ? `<button type="button" class="x" data-rm="${i}" aria-label="Retirer">✕</button>` : ''}</div>
        <input data-lf="ev" data-i="${i}" placeholder="Match (ex. PSG - OM)" value="${esc(l.ev)}" maxlength="80">
        <input data-lf="market" data-i="${i}" placeholder="Type de pari (ex. Double chance)" value="${esc(l.market || '')}" maxlength="60">
        <div class="bt-row2 bt-row-sel"><input data-lf="sel" data-i="${i}" placeholder="Choix (ex. PSG ou match nul)" value="${esc(l.sel)}" maxlength="80"><input data-lf="odds" data-i="${i}" type="number" step="0.01" min="1" inputmode="decimal" placeholder="Cote" value="${esc(l.odds)}"></div>
      </div>`).join('');
      const linked = b.legs.filter((l) => l.ref).length;
      $('#modalBody').innerHTML = `<div class="fiche-head help-head"><div class="comp">${edit ? 'Modifier le pari' : b._scanned ? 'Pari lu sur la capture' : 'Nouveau pari'}</div></div>
      <form class="fiche-body bt-form" id="btForm" autocomplete="off">
        ${b._scanned ? `<div class="bt-scanned">✨ <span><b>Vérifie les infos lues</b>, corrige si besoin, puis valide.${linked ? ` ${linked}/${b.legs.length} sélection${linked > 1 ? 's' : ''} reconnue${linked > 1 ? 's' : ''} dans les matchs du site : ${linked === b.legs.length ? 'le pari se clôturera tout seul' : 'elles se mettront à jour toutes seules'}.` : ''}</span></div>` : ''}
        <div class="card pad section">
          <div class="bt-row2"><label>Sport<select name="sport">${SPORTS.map((x) => `<option ${b.sport === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
            <label>Bookmaker<select name="bm">${[...new Set([...BOOKMAKERS, b.bm])].map((x) => `<option ${b.bm === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label></div>
          <label>Date<input type="datetime-local" name="date" value="${localInput(b.date)}"></label>
        </div>
        <div class="card pad section">${legsHtml}<button type="button" class="btn-sm ghost" id="btAddLeg">+ Ajouter une sélection (combiné)</button></div>
        <div class="card pad section">
          <div class="bt-row2"><label>Mise (€)<input name="stake" type="number" step="0.01" min="0" inputmode="decimal" value="${esc(b.stake)}" required></label>
            <label>Cote totale<input name="odds" type="number" step="0.01" min="1" inputmode="decimal" value="${esc(b.odds)}" required></label></div>
          <div class="small muted" id="btGain"></div>
          <label class="switch" style="margin-top:10px"><input type="checkbox" name="freebet" ${b.freebet ? 'checked' : ''}><span class="sw"></span>Freebet (pari offert)</label>
        </div>
        <div class="card pad section">
          <label>Résultat</label>
          <div class="chips bt-status">${Object.entries(STATUS).map(([k, [t]]) => `<button type="button" class="chip ${b.status === k ? 'active' : ''}" data-fst="${k}">${t}</button>`).join('')}</div>
          <label id="btCashL" ${b.status === 'cashout' ? '' : 'hidden'}>Montant encaissé (€)<input name="cash" type="number" step="0.01" min="0" inputmode="decimal" value="${esc(b.cash ?? '')}"></label>
          <div class="bt-row2"><label>Étiquette<input name="tag" placeholder="ex. value, live…" value="${esc(b.tag || '')}" maxlength="24"></label>
            <label>Bankroll<select name="book">${db.books.map((x) => `<option value="${esc(x.id)}" ${b.book === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label></div>
          <label>Note<input name="note" value="${esc(b.note || '')}" maxlength="200"></label>
        </div>
        <div class="row-between" style="gap:10px">${edit ? '<button type="button" class="btn-sm ghost danger" id="btDel">Supprimer</button>' : '<span></span>'}<button type="submit" class="btn-sm">${edit ? 'Enregistrer' : 'Ajouter le pari'}</button></div>
      </form>`;
      const f = $('#btForm');
      const gain = () => { const s = num(f.stake.value), o = num(f.odds.value, 1); $('#btGain').textContent = s && o > 1 ? `Gain possible : ${eur(payout(s, o))} (bénéfice ${eur(payout(s, o) - s, true)})` : ''; };
      gain();
      const syncForm = () => { b.sport = f.sport.value; b.bm = f.bm.value; b.date = new Date(f.date.value || Date.now()).toISOString(); b.stake = f.stake.value; b.odds = f.odds.value; b.freebet = f.freebet.checked; b.cash = f.cash.value; b.tag = f.tag.value.trim().replace(/^#/, ''); b.book = f.book.value; b.note = f.note.value.trim(); };
      f.querySelectorAll('[data-lf]').forEach((inp) => inp.oninput = () => {
        const L = b.legs[+inp.dataset.i]; L[inp.dataset.lf] = inp.value; if (inp.dataset.lf !== 'odds' && L.ref) delete L.ref;
        if (inp.dataset.lf === 'odds' && !oddsTouched) { f.odds.value = legOdds() > 1 ? legOdds() : ''; gain(); }
      });
      f.odds.oninput = () => { oddsTouched = true; gain(); };
      f.stake.oninput = gain; f.freebet.onchange = gain;
      f.querySelectorAll('[data-rm]').forEach((x) => x.onclick = () => { syncForm(); b.legs.splice(+x.dataset.rm, 1); if (!oddsTouched || b.legs.every((l) => l.odds)) b.odds = legOdds(); draw(); });
      $('#btAddLeg').onclick = () => { syncForm(); b.legs.push({ ev: '', market: '', sel: '', odds: '' }); oddsTouched = false; draw(); $('#btForm [data-lf="ev"][data-i="' + (b.legs.length - 1) + '"]')?.focus(); };
      f.querySelectorAll('[data-fst]').forEach((x) => x.onclick = () => { b.status = x.dataset.fst; f.querySelectorAll('[data-fst]').forEach((y) => y.classList.toggle('active', y === x)); $('#btCashL').hidden = b.status !== 'cashout'; haptic('tick'); });
      $('#btDel')?.addEventListener('click', () => { if (!confirm('Supprimer ce pari ?')) return; db.bets = db.bets.filter((x) => x.id !== b.id); save(); haptic('warning'); closeSheet(); render(); toast('Pari supprimé'); });
      f.onsubmit = (e) => {
        e.preventDefault(); syncForm();
        delete b._scanned; delete b._raw; delete b._eventDate;
        b.legs = b.legs.map((l) => ({ ...l, ev: String(l.ev || '').trim(), market: String(l.market || '').trim(), sel: String(l.sel || '').trim(), odds: l.odds === '' ? '' : num(l.odds) })).filter((l) => l.ev || l.sel || l.odds);
        if (!b.legs.length) b.legs = [{ ev: '', sel: 'Pari', odds: num(b.odds) }];
        b.stake = num(b.stake); b.odds = num(b.odds, 1);
        if (b.stake <= 0 || b.odds < 1) { toast('Mise et cote obligatoires'); return; }
        if (b.status !== 'cashout') delete b.cash; else b.cash = num(b.cash);
        if (bet && bet.status !== b.status) b.auto = false;
        const i = db.bets.findIndex((x) => x.id === b.id);
        if (i >= 0) db.bets[i] = b; else db.bets.push(b);
        if (b.book !== db.cur) db.cur = b.book;
        save(); haptic('success'); closeSheet();
        if (ctx.onSaved) ctx.onSaved(); else render();
        toast(edit ? 'Pari modifié' : 'Pari ajouté à ton suivi');
      };
    };
    openSheet();
    draw();
  }
  const lastBm = () => db.bets[db.bets.length - 1]?.bm || 'Winamax';
  const lastStake = () => db.bets[db.bets.length - 1]?.stake || 10;

  // ---------- options : bankroll, sauvegarde, export ----------
  function download(name, text, type) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function csv() {
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['date', 'bankroll', 'sport', 'bookmaker', 'selections', 'evenements', 'cote', 'mise', 'freebet', 'statut', 'benefice', 'etiquette', 'note'];
    const rows = db.bets.slice().sort((a, b) => a.date.localeCompare(b.date)).map((b) => [b.date, db.books.find((x) => x.id === b.book)?.name, b.sport, b.bm, (b.legs || []).map((l) => l.sel).join(' + '), (b.legs || []).map((l) => l.ev).join(' + '), String(b.odds).replace('.', ','), String(b.stake).replace('.', ','), b.freebet ? 'oui' : 'non', STATUS[b.status]?.[0], profit(b).toFixed(2).replace('.', ','), b.tag, b.note].map(q).join(';'));
    return '\ufeff' + [head.join(';'), ...rows].join('\n');
  }
  function openOptions() {
    const bk = book();
    $('#modalBody').innerHTML = `<div class="fiche-head help-head"><div class="comp">Options</div><div style="font-size:20px;font-weight:900;margin-top:8px">${esc(bk.name)}</div></div>
    <div class="fiche-body bt-form">
      <div class="card pad section"><h3 style="margin-top:0">Bankroll</h3>
        <label>Nom<input id="oName" value="${esc(bk.name)}" maxlength="40"></label>
        <label>Capital de départ (€)<input id="oStart" type="number" step="0.01" min="0" inputmode="decimal" value="${esc(bk.start)}"></label>
        <div class="row-between" style="gap:10px;margin-top:10px">${db.books.length > 1 ? '<button class="btn-sm ghost danger" id="oDelBook">Supprimer cette bankroll</button>' : '<span></span>'}<button class="btn-sm" id="oSave">Enregistrer</button></div></div>
      <div class="card pad section"><h3 style="margin-top:0">Sauvegarde</h3>
        <p class="small muted">Tes paris sont gardés sur ce téléphone uniquement. Sauvegarde-les pour les retrouver sur un autre appareil ou après avoir vidé le navigateur.</p>
        <div class="bt-btns"><button class="btn-sm ghost" id="oJson">⬇︎ Sauvegarder (fichier)</button><button class="btn-sm ghost" id="oImport">⬆︎ Restaurer une sauvegarde</button><button class="btn-sm ghost" id="oCsv">📄 Export Excel (CSV)</button></div>
        <input type="file" id="oFile" accept="application/json,.json" hidden></div>
      <div class="card pad section"><h3 style="margin-top:0">Zone sensible</h3><button class="btn-sm ghost danger" id="oWipe">Effacer tous les paris de « ${esc(bk.name)} »</button></div>
    </div>`;
    $('#oSave').onclick = () => { bk.name = $('#oName').value.trim().slice(0, 40) || bk.name; bk.start = num($('#oStart').value, bk.start); save(); closeSheet(); render(); toast('Bankroll enregistrée'); };
    $('#oDelBook')?.addEventListener('click', () => { if (!confirm(`Supprimer « ${bk.name} » et tous ses paris ?`)) return; db.bets = db.bets.filter((b) => b.book !== bk.id); db.books = db.books.filter((b) => b.id !== bk.id); db.cur = db.books[0].id; save(); closeSheet(); render(); });
    $('#oWipe').onclick = () => { if (!confirm('Effacer tous les paris de cette bankroll ? Impossible de revenir en arrière.')) return; db.bets = db.bets.filter((b) => b.book !== bk.id); save(); closeSheet(); render(); toast('Paris effacés'); };
    $('#oJson').onclick = () => download(`mes-paris-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(db, null, 1), 'application/json');
    $('#oCsv').onclick = () => download(`mes-paris-${new Date().toISOString().slice(0, 10)}.csv`, csv(), 'text/csv;charset=utf-8');
    $('#oImport').onclick = () => $('#oFile').click();
    $('#oFile').onchange = async (e) => {
      const file = e.target.files?.[0]; if (!file) return;
      try {
        const d = JSON.parse(await file.text());
        if (!Array.isArray(d.books) || !Array.isArray(d.bets)) throw new Error('format');
        if (!confirm(`Restaurer ${d.bets.length} paris et ${d.books.length} bankroll(s) ? Les données actuelles seront remplacées.`)) return;
        localStorage.setItem(KEY, JSON.stringify(d)); load(); closeSheet(); render(); toast('Sauvegarde restaurée');
      } catch (x) { toast('Fichier de sauvegarde invalide'); }
    };
    openSheet();
  }

  // Ouvre le formulaire déjà rempli avec les paris de « Mon combiné »
  function fromCombo(legs, stake) {
    const L = legs.map((l) => ({ ev: l.match || '', market: '', sel: l.label || '', odds: Math.round(num(l.odds, 1) * 100) / 100, ref: l.id }));
    const odds = Math.round(L.reduce((t, l) => t * l.odds, 1) * 100) / 100;
    openForm(null, { legs: L, odds, stake: stake || lastStake(), sport: legs.every((l) => String(l.id).startsWith('nba|')) ? 'NBA' : 'Foot', date: new Date().toISOString() });
  }
  const pendingCount = () => db.bets.filter((b) => b.status === 'pending').length;
  return { render, fromCombo, autoSettle, pendingCount, openForm };
}
