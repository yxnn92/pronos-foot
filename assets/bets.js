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
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) { toast('Mémoire du téléphone pleine'); } };
  load();
  const ui = { period: 'all', list: 'pending', sport: 'all', bm: 'all', max: 30 };

  // ---------- calculs ----------
  const num = (v, d = 0) => { const x = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(x) ? x : d; };
  const eur = (x, sign = false) => (sign && x > 0 ? '+' : '') + (Math.round(x * 100) / 100).toFixed(2).replace('.', ',').replace('-', '−') + ' €';
  // Gain net d'un pari réglé. Pari gratuit (freebet) : la mise n'est pas rendue et rien n'est perdu.
  function profit(b) {
    const s = num(b.stake), o = num(b.odds, 1), fb = !!b.freebet;
    switch (b.status) {
      case 'won': return s * (o - 1);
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
    return { n: done.length, won, lost, rate: won + lost ? won / (won + lost) : 0, profit: pr, staked: st, roi: st ? pr / st : 0, best, worst, cur, avgOdds, avgStake, top, pending: pending.length, atRisk: pending.reduce((t, b) => t + staked(b), 0), potential: pending.reduce((t, b) => t + num(b.stake) * num(b.odds, 1), 0) };
  }

  // ---------- réglage automatique des paris du site ----------
  function autoSettle() {
    const M = getM(); if (!M) return 0;
    let changed = 0;
    for (const b of db.bets) {
      if (b.status !== 'pending' || !b.legs?.length || !b.legs.every((l) => l.ref)) continue;
      for (const l of b.legs) {
        if (l.res) continue;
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
  const statusTag = (b) => { const [t, c] = STATUS[b.status] || STATUS.pending; return `<span class="tag ${c}">${b.status === 'pending' ? '⏳ ' : ''}${t}</span>`; };
  const fDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const fMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
  const kpi = (v, l, cls = '') => `<div class="card kpi"><div><div class="v ${cls}">${v}</div><div class="l">${l}</div></div></div>`;
  function betCard(b) {
    const p = profit(b), legs = b.legs || [];
    const title = legs.length > 1 ? `Combiné · ${legs.length} sélections` : esc(legs[0]?.sel || 'Pari');
    const sub = legs.length > 1 ? legs.map((l) => esc(l.sel)).join(' · ') : esc(legs[0]?.ev || '');
    return `<div class="bt-card card" data-bet="${esc(b.id)}">
      <div class="bt-top"><span class="small muted">${fDate.format(new Date(b.date))} · ${esc(b.sport)} · ${esc(b.bm)}${b.freebet ? ' · <b>freebet</b>' : ''}${b.tag ? ` · #${esc(b.tag)}` : ''}</span>${statusTag(b)}</div>
      <div class="bt-mid"><div style="min-width:0"><b class="bt-title">${title}</b><div class="small muted bt-sub">${sub}</div></div>
        <div class="bt-num"><span class="o">${odd(b.odds)}</span><small>${eur(num(b.stake))}</small></div></div>
      ${b.status === 'pending'
        ? `<div class="bt-bot"><span class="small muted">Gain possible <b>${eur(num(b.stake) * num(b.odds, 1))}</b></span><div class="bt-quick"><button class="btn-sm ghost" data-st="won" title="Gagné">✓</button><button class="btn-sm ghost" data-st="lost" title="Perdu">✗</button><button class="btn-sm ghost" data-st="void" title="Remboursé">↺</button></div></div>`
        : `<div class="bt-bot"><span class="small muted">${b.auto ? 'Réglé automatiquement' : ''}</span><b class="${p > 0 ? 'up' : p < 0 ? 'down' : 'muted'}">${eur(p, true)}</b></div>`}
    </div>`;
  }
  // Courbe de la bankroll (SVG, pas de librairie)
  function chart(arr, start) {
    const done = arr.filter(counted).sort((a, b) => a.date.localeCompare(b.date));
    if (done.length < 2) return '<div class="empty small" style="padding:26px 0">La courbe apparaît après 2 paris réglés.</div>';
    const pts = [start]; let v = start; for (const b of done) { v += profit(b); pts.push(v); }
    const W = 640, H = 180, P = 8, min = Math.min(...pts), max = Math.max(...pts), span = max - min || 1;
    const x = (i) => P + (i * (W - 2 * P)) / (pts.length - 1), y = (val) => H - P - ((val - min) * (H - 2 * P)) / span;
    const line = pts.map((val, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(val).toFixed(1)}`).join('');
    const up = v >= start, col = up ? 'var(--win)' : 'var(--lose)';
    const base = y(start).toFixed(1);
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

  // ---------- l'onglet ----------
  function render() {
    autoSettle();
    const bk = book(), all = bookBets();
    const arr = all.filter((b) => inPeriod(b, ui.period) && (ui.sport === 'all' || b.sport === ui.sport) && (ui.bm === 'all' || b.bm === ui.bm));
    const s = stats(arr), sAll = stats(all);
    const bankroll = num(bk.start) + sAll.profit;
    const sports = [...new Set(all.map((b) => b.sport))], bms = [...new Set(all.map((b) => b.bm))];
    const list = arr.filter((b) => (ui.list === 'pending' ? b.status === 'pending' : settled(b))).sort((a, b) => b.date.localeCompare(a.date));
    const periods = [['all', 'Tout'], ['7', '7 j'], ['30', '30 j'], ['month', 'Ce mois'], ['90', '3 mois'], ['year', 'Cette année']];
    view.innerHTML = `
      <div class="row-between" style="margin-top:22px;gap:10px;flex-wrap:wrap"><h2 style="margin:0">💰 Mes paris</h2>
        <div class="bt-actions"><select id="btBook" aria-label="Bankroll">${db.books.map((b) => `<option value="${esc(b.id)}" ${b.id === db.cur ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}<option value="__new">+ Nouvelle bankroll…</option></select>
        <button class="btn-sm ghost" id="btMore" aria-label="Options">⋯</button></div></div>

      <div class="card pad bt-hero">
        <div class="row-between"><div><div class="eyebrow">Bankroll actuelle</div><div class="bt-big">${eur(bankroll)}</div>
          <div class="small muted">Départ ${eur(num(bk.start))} · <span class="${sAll.profit >= 0 ? 'up' : 'down'}">${eur(sAll.profit, true)}</span>${sAll.pending ? ` · ${eur(sAll.atRisk)} en jeu` : ''}</div></div>
          <button class="btn-sm" id="btAdd">+ Ajouter un pari</button></div>
        <div class="filters" style="margin:14px 0 8px"><div class="chips">${periods.map(([k, l]) => `<button class="chip ${ui.period === k ? 'active' : ''}" data-btp="${k}">${l}</button>`).join('')}</div></div>
        ${chartFor(arr, all, bk)}
      </div>

      ${sports.length > 1 || bms.length > 1 ? `<div class="filters bt-filters">
        ${sports.length > 1 ? `<select id="btSport"><option value="all">Tous les sports</option>${sports.map((x) => `<option ${ui.sport === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>` : ''}
        ${bms.length > 1 ? `<select id="btBm"><option value="all">Tous les bookmakers</option>${bms.map((x) => `<option ${ui.bm === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>` : ''}</div>` : ''}

      <div class="kpis bt-kpis">
        ${kpi(eur(s.profit, true), 'Bénéfice', s.profit >= 0 ? 'up' : 'down')}
        ${kpi(s.staked ? (s.roi >= 0 ? '+' : '') + (s.roi * 100).toFixed(1) + ' %' : '–', 'ROI (bénéfice / mises)', s.roi >= 0 ? 'up' : 'down')}
        ${kpi(s.won + s.lost ? Math.round(s.rate * 100) + ' %' : '–', `Réussite · ${s.won} G / ${s.lost} P`)}
        ${kpi(s.n, `Paris réglés · ${s.pending} en cours`)}
        ${kpi(s.n ? odd(s.avgOdds) : '–', 'Cote moyenne')}
        ${kpi(s.n ? eur(s.avgStake) : '–', 'Mise moyenne')}
        ${kpi(eur(s.staked), 'Total misé')}
        ${kpi(s.cur > 0 ? `${s.cur} ✓` : s.cur < 0 ? `${-s.cur} ✗` : '–', `Série en cours · record ${s.best} ✓ / ${s.worst} ✗`)}
      </div>

      <div class="row-between" style="margin-top:22px"><h2 style="margin:0">🧾 Historique</h2>
        <div class="segmented"><button class="${ui.list === 'pending' ? 'active' : ''}" data-btl="pending">En cours (${arr.filter((b) => b.status === 'pending').length})</button><button class="${ui.list === 'done' ? 'active' : ''}" data-btl="done">Terminés (${arr.filter(settled).length})</button></div></div>
      <div class="bt-list">${list.length ? list.slice(0, ui.max).map(betCard).join('') + (list.length > ui.max ? `<button class="btn-sm ghost" id="btMoreList" style="justify-self:center">Voir plus (${list.length - ui.max})</button>` : '')
        : `<div class="card pad empty">${all.length ? 'Aucun pari ici.' : 'Aucun pari enregistré.<br>Touche <b>+ Ajouter un pari</b>, ou enregistre ton combiné depuis l\'onglet <b>Combinés</b> : il se réglera tout seul.'}</div>`}</div>

      ${s.n ? `<h2>📊 Analyse</h2>
      ${breakdown('Par bookmaker', arr, (b) => b.bm)}
      ${breakdown('Par sport', arr, (b) => b.sport)}
      ${breakdown('Simple ou combiné', arr, (b) => ((b.legs || []).length > 1 ? 'Combiné' : 'Simple'))}
      ${breakdown('Par tranche de cote', arr, oddsBand, (k) => k.slice(4), (a, b) => a[0].localeCompare(b[0]))}
      ${breakdown('Par étiquette', arr.filter((b) => b.tag), (b) => b.tag, (k) => '#' + esc(k))}
      ${breakdown('Par mois', arr, (b) => b.date.slice(0, 7), (k) => fMonth.format(new Date(k + '-15T12:00:00')), (a, b) => b[0].localeCompare(a[0]))}
      ${s.top ? `<p class="note">🏆 Plus gros gain : <b>${eur(profit(s.top), true)}</b> le ${fDate.format(new Date(s.top.date))} (cote ${odd(s.top.odds)}).</p>` : ''}` : ''}
      <p class="note">Tes paris restent sur ce téléphone. Pense à faire une sauvegarde (bouton ⋯). Freebet : la mise n'est pas comptée dans le ROI. Joue responsable : 18+ · Joueurs Info Service 09 74 75 13 13.</p>`;

    view.querySelectorAll('[data-btp]').forEach((b) => b.onclick = () => { ui.period = b.dataset.btp; render(); });
    view.querySelectorAll('[data-btl]').forEach((b) => b.onclick = () => { ui.list = b.dataset.btl; ui.max = 30; render(); });
    $('#btSport')?.addEventListener('change', (e) => { ui.sport = e.target.value; render(); });
    $('#btBm')?.addEventListener('change', (e) => { ui.bm = e.target.value; render(); });
    $('#btMoreList')?.addEventListener('click', () => { ui.max += 30; render(); });
    $('#btAdd').onclick = () => openForm();
    $('#btMore').onclick = () => openOptions();
    $('#btBook').onchange = (e) => {
      if (e.target.value === '__new') { const n = prompt('Nom de la nouvelle bankroll', 'Bankroll ' + (db.books.length + 1)); if (!n) { render(); return; } const st = num(prompt('Capital de départ (€)', '100'), 100); const id = uid(); db.books.push({ id, name: n.trim().slice(0, 40), start: st }); db.cur = id; }
      else db.cur = e.target.value;
      save(); render();
    };
    view.querySelectorAll('[data-bet]').forEach((c) => c.onclick = (e) => {
      const q = e.target.closest('[data-st]'), b = db.bets.find((x) => x.id === c.dataset.bet); if (!b) return;
      if (q) { e.stopPropagation(); b.status = q.dataset.st; b.auto = false; save(); haptic(q.dataset.st === 'won' ? 'success' : q.dataset.st === 'lost' ? 'error' : 'medium'); toast(q.dataset.st === 'won' ? `Gagné : ${eur(profit(b), true)}` : q.dataset.st === 'lost' ? 'Perdu' : 'Remboursé'); render(); return; }
      openForm(b);
    });
  }
  const chartFor = (arr, all, bk) => {
    // la courbe démarre à la bankroll qu'on avait au début de la période
    const before = all.filter((b) => counted(b) && !inPeriod(b, ui.period)).reduce((t, b) => t + profit(b), 0);
    return chart(arr, num(bk.start) + (ui.period === 'all' ? 0 : before));
  };

  // ---------- formulaire : ajouter / modifier un pari ----------
  const localInput = (iso) => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  function openForm(bet, prefill) {
    const edit = !!bet;
    const b = bet ? JSON.parse(JSON.stringify(bet)) : { id: uid(), book: db.cur, date: new Date().toISOString(), sport: 'Foot', bm: lastBm(), legs: [{ ev: '', sel: '', odds: '' }], odds: '', stake: lastStake(), status: 'pending', ...prefill };
    let oddsTouched = edit || !!prefill?.odds;
    const legOdds = () => Math.round(b.legs.reduce((t, l) => t * num(l.odds, 1), 1) * 100) / 100;
    const draw = () => {
      const legsHtml = b.legs.map((l, i) => `<div class="bt-leg">
        <div class="bt-leg-h"><span class="eyebrow">${b.legs.length > 1 ? 'Sélection ' + (i + 1) : 'Sélection'}${l.ref ? ' · <span class="up">suivi auto</span>' : ''}</span>${b.legs.length > 1 ? `<button type="button" class="x" data-rm="${i}" aria-label="Retirer">✕</button>` : ''}</div>
        <input data-lf="ev" data-i="${i}" placeholder="Match / événement (ex. PSG – OM)" value="${esc(l.ev)}" maxlength="80">
        <div class="bt-row2"><input data-lf="sel" data-i="${i}" placeholder="Pari (ex. PSG gagne)" value="${esc(l.sel)}" maxlength="80"><input data-lf="odds" data-i="${i}" type="number" step="0.01" min="1" inputmode="decimal" placeholder="Cote" value="${esc(l.odds)}"></div>
      </div>`).join('');
      $('#modalBody').innerHTML = `<div class="fiche-head help-head"><div class="comp">${edit ? 'Modifier le pari' : 'Nouveau pari'}</div></div>
      <form class="fiche-body bt-form" id="btForm" autocomplete="off">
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
      const gain = () => { const s = num(f.stake.value), o = num(f.odds.value, 1); $('#btGain').textContent = s && o > 1 ? `Gain possible : ${eur(s * o)} (bénéfice ${eur(s * (o - 1), true)})` : ''; };
      gain();
      const syncForm = () => { b.sport = f.sport.value; b.bm = f.bm.value; b.date = new Date(f.date.value || Date.now()).toISOString(); b.stake = f.stake.value; b.odds = f.odds.value; b.freebet = f.freebet.checked; b.cash = f.cash.value; b.tag = f.tag.value.trim().replace(/^#/, ''); b.book = f.book.value; b.note = f.note.value.trim(); };
      f.querySelectorAll('[data-lf]').forEach((inp) => inp.oninput = () => {
        b.legs[+inp.dataset.i][inp.dataset.lf] = inp.value;
        if (inp.dataset.lf === 'odds' && !oddsTouched) { f.odds.value = legOdds() > 1 ? legOdds() : ''; gain(); }
      });
      f.odds.oninput = () => { oddsTouched = true; gain(); };
      f.stake.oninput = gain; f.freebet.onchange = gain;
      f.querySelectorAll('[data-rm]').forEach((x) => x.onclick = () => { syncForm(); b.legs.splice(+x.dataset.rm, 1); if (!oddsTouched || b.legs.every((l) => l.odds)) b.odds = legOdds(); draw(); });
      $('#btAddLeg').onclick = () => { syncForm(); b.legs.push({ ev: '', sel: '', odds: '' }); oddsTouched = false; draw(); $('#btForm [data-lf="ev"][data-i="' + (b.legs.length - 1) + '"]')?.focus(); };
      f.querySelectorAll('[data-fst]').forEach((x) => x.onclick = () => { b.status = x.dataset.fst; f.querySelectorAll('[data-fst]').forEach((y) => y.classList.toggle('active', y === x)); $('#btCashL').hidden = b.status !== 'cashout'; haptic('tick'); });
      $('#btDel')?.addEventListener('click', () => { if (!confirm('Supprimer ce pari ?')) return; db.bets = db.bets.filter((x) => x.id !== b.id); save(); haptic('warning'); closeSheet(); render(); toast('Pari supprimé'); });
      f.onsubmit = (e) => {
        e.preventDefault(); syncForm();
        b.legs = b.legs.map((l) => ({ ...l, ev: String(l.ev || '').trim(), sel: String(l.sel || '').trim(), odds: l.odds === '' ? '' : num(l.odds) })).filter((l) => l.ev || l.sel || l.odds);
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
  const lastBm = () => db.bets[db.bets.length - 1]?.bm || 'Betclic';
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
    const L = legs.map((l) => ({ ev: l.match || '', sel: l.label || '', odds: Math.round(num(l.odds, 1) * 100) / 100, ref: l.id }));
    const odds = Math.round(L.reduce((t, l) => t * l.odds, 1) * 100) / 100;
    openForm(null, { legs: L, odds, stake: stake || lastStake(), sport: legs.every((l) => String(l.id).startsWith('nba|')) ? 'NBA' : 'Foot', date: new Date().toISOString() });
  }
  const pendingCount = () => db.bets.filter((b) => b.status === 'pending').length;
  return { render, fromCombo, autoSettle, pendingCount, openForm };
}
