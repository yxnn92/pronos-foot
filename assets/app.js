// Layan Pronos : affichage + direct. Les données de /data sont recalculées par GitHub ;
// les scores en direct et les compos sont lus directement chez ESPN depuis le téléphone.
import { createBets } from './bets.js?v=45';
const $ = (s, el = document) => el.querySelector(s);
const view = $('#view');

// =================== Retours haptiques ===================
// Android : vibreur du téléphone. iPhone : Safari interdit le vibreur aux sites, mais depuis iOS 18
// le petit interrupteur système (<input type="checkbox" switch>) déclenche un vrai retour haptique quand on le touche.
const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const HAPTIC = { tick: 4, light: 9, medium: 16, heavy: 28, success: [10, 50, 14], warning: [18, 70, 18], error: [30, 60, 30, 60, 30] };
let iosSwitch = null, lastHaptic = 0;
function haptic(kind = 'light') {
  lastHaptic = Date.now();
  try {
    if (!IS_IOS && navigator.vibrate) { navigator.vibrate(HAPTIC[kind] ?? HAPTIC.light); return; }
    if (IS_IOS) {
      if (!iosSwitch) {
        iosSwitch = document.createElement('label');
        iosSwitch.setAttribute('aria-hidden', 'true');
        iosSwitch.style.cssText = 'position:fixed;left:-200px;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
        const i = document.createElement('input'); i.type = 'checkbox'; i.setAttribute('switch', ''); i.tabIndex = -1;
        iosSwitch.appendChild(i); document.body.appendChild(iosSwitch);
      }
      iosSwitch.click();
      if (kind === 'success' || kind === 'warning' || kind === 'error') setTimeout(() => iosSwitch.click(), 90);
    }
  } catch (e) { /* pas de retour haptique sur cet appareil */ }
}
// Petit retour sur tous les boutons, cases et cartes (sauf si une action vient déjà d'en donner un plus fort)
document.addEventListener('click', (e) => {
  if (Date.now() - lastHaptic < 60) return;
  if (e.target.closest('button, .mc, .mini, .leg, label.switch, label.toggle, select, .day, .chip')) haptic('light');
}, true);
const TZ = 'Europe/Paris';
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const state = { tab: 'matchs', day: null, comp: 'all', valueOnly: false, q: '', standing: null, stView: 'table', pSort: 'pd', pComp: 'all', pValue: false };
let M = null, S = null, HIST = null, COMBOS = {}, CAL = null, PARAMS = null, loadedAt = 0, modalDraw = null, modalId = null;

// ---------- formats ----------
const fmt = (opts) => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, ...opts });
const fTime = fmt({ hour: '2-digit', minute: '2-digit' });
const fDay = fmt({ weekday: 'long', day: 'numeric', month: 'long' });
const fShort = fmt({ day: '2-digit', month: '2-digit' });
const fWd = fmt({ weekday: 'short' });
const fDayShort = fmt({ weekday: 'short', day: 'numeric' });
const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(d));
const todayKey = () => dayKey(Date.now());
const addDays = (key, n) => { const d = new Date(key + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const noon = (k) => new Date(k + 'T12:00:00Z');
const weekday = (key) => noon(key).getUTCDay();
const pct = (p) => (p == null || isNaN(p) ? '–' : Math.round(p * 100) + ' %');
const pctN = (p) => (p == null ? '–' : Math.round(p * 100));
const odd = (o) => (o ? Number(o).toFixed(2).replace('.', ',') : '');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const img = (src, cls = 'logo', style = '') => (src ? `<img class="${cls}" src="${esc(src)}" alt="" loading="lazy" style="${style}" onerror="this.style.visibility='hidden'">` : `<span class="${cls}"></span>`);
const conf = (n) => `<span class="conf c${n}" title="Confiance ${n}/5">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</span>`;
const comp = (slug) => M?.comps?.[slug] || S?.comps?.[slug] || { name: slug, short: slug };
const TYPE_NAMES = { '1N2': 'Résultat', DC: 'Double chance', Buts: 'Buts', BTTS: 'Les deux marquent', Value: 'Value bet' };
// Statuts ESPN (anglais) → français
const trDetail = (s) => {
  const t = String(s || '').trim();
  const map = { FT: 'Terminé', HT: 'Mi-temps', AET: 'Ap. prol.', 'FT-Pens': 'T.a.b.', Postponed: 'Reporté', Canceled: 'Annulé', Abandoned: 'Arrêté', Delayed: 'Retardé', 'End of Regulation': 'Fin du temps régl.', ET: 'Prolongation' };
  return map[t] ?? t;
};
const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };

// ---------- chargement ----------
async function load() {
  const get = (f) => fetch(`data/${f}?v=${Math.floor(Date.now() / 6e4)}`).then((r) => r.json());
  const [m, s, h, c, cal, prm] = await Promise.all([get('matches.json'), get('standings.json'), get('history.json'), get('combos.json').catch(() => ({})), get('calibration.json').catch(() => null), get('params.json').catch(() => null)]);
  M = m; S = s; HIST = h; COMBOS = c || {}; CAL = cal; PARAMS = prm; loadedAt = Date.now();
  if (SPORT === 'nba' || my.some((x) => x.id.startsWith('nba|'))) { await loadNba().catch(() => {}); if (SPORT === 'nba') nbaLive(); }
  document.body.dataset.sport = SPORT;
  const upd = new Date(M.updatedAt);
  $('#updated').textContent = `Pronos mis à jour ${fDayShort.format(upd)} à ${fTime.format(upd)}`;
  const auto = BETS.autoSettle();
  render();
  updateSportBar();
  liveTick();
  if (auto) toast(`${auto} pari${auto > 1 ? 's' : ''} réglé${auto > 1 ? 's' : ''} automatiquement`);
}

// ---------- corrections (copie du calcul du serveur) ----------
function gradePick(p, hs, as) {
  const tot = hs + as, res = hs > as ? 'h' : hs === as ? 'd' : 'a';
  if (p.type === '1N2') return p.key === res;
  if (p.type === 'DC') return { '1N': res !== 'a', 'N2': res !== 'h', '12': res !== 'd' }[p.key];
  if (p.type === 'BTTS') return p.key === 'yes' ? hs > 0 && as > 0 : !(hs > 0 && as > 0);
  if (/^[ou]\d/.test(p.key)) { const l = parseFloat(p.key.slice(1)); return p.key[0] === 'o' ? tot > l : tot < l; }
  return p.key === res;
}
// Prono enregistré avant le match ? (sinon pas de verdict, pour rester honnête)
const tracked = (m) => !!HIST?.[m.id];
function verdict(m, p) {
  if (!tracked(m) || m.hs == null) return null;
  const g = m.graded?.find((x) => x.type === p.type && x.key === p.key);
  if (g && g.win != null) return { win: g.win, final: true };
  if (m.state === 'in' || m.completed) return { win: gradePick(p, m.hs, m.as), final: m.completed };
  return null;
}
const verdictTag = (v) => !v ? '' : v.final ? (v.win ? '<span class="tag win">✓ Gagné</span>' : '<span class="tag lose">✗ Perdu</span>')
  : (v.win ? '<span class="tag win">● passe pour l\'instant</span>' : '<span class="tag lose">● ne passe pas pour l\'instant</span>');

// ---------- blessés / suspendus ----------
const absCount = (m) => (m.absents?.h?.length || 0) + (m.absents?.a?.length || 0);
const KIND_TAG = { 'blessé': 'lose', 'suspendu': 'lose', 'incertain': 'big' };
// Effet des absences sur le calcul du prono (buts attendus en baisse pour l'équipe touchée)
function impactHtml(m) {
  const A = m.pred?.abs; if (!A) return '';
  const rows = [['h', m.h], ['a', m.a]].filter(([k]) => A[k] && A[k].f < 1).map(([k, t]) => {
    const w = A[k].who.map((x) => `${esc(x.name)} (${esc(x.why)}, ${x.g} b. ${x.a} p.)`).join(', ');
    return `<div class="impact"><b>${esc(t.short)} : −${Math.round((1 - A[k].f) * 100)} % de buts attendus</b><div class="small muted">${w}</div></div>`;
  });
  return rows.length ? `<div class="impact-box"><div class="eyebrow">Pris en compte dans le prono</div>${rows.join('')}
    <p class="note" style="margin-bottom:0">Le modèle baisse l'attaque de l'équipe selon la part de ses buts et passes qui manque (le remplaçant en compense la moitié). Les cotes du marché, qui comptent pour 55 %, intègrent déjà ces absences.</p></div>` : '';
}
function absentsHtml(m) {
  if (!m.absents || m.state !== 'pre') return '';
  const side = (t, list) => `<div style="margin:8px 0 4px"><b style="display:flex;gap:8px;align-items:center">${img(t.logo, 'logo', 'width:18px;height:18px')}${esc(t.short)}</b></div>` +
    (list.length ? list.map((a) => `<div class="abs-row"><span class="tag ${KIND_TAG[a.kind] || ''}">${esc(a.kind)}${a.kind === 'incertain' && a.chance != null ? ' ' + a.chance + ' %' : ''}</span><div><b>${esc(a.name)}</b><div class="small muted">${esc(a.info || '')}</div></div></div>`).join('')
      : '<div class="small muted">Aucun absent connu.</div>');
  const pl = m.slug === 'eng.1';
  return `<div class="card pad section"><h3 style="margin-top:0">🚑 Blessés et suspendus</h3>${side(m.h, m.absents.h)}${side(m.a, m.absents.a)}${impactHtml(m)}
    <p class="note">${pl ? 'Premier League : blessés, incertains et suspendus selon Fantasy Premier League (officiel). ' : 'Hors Premier League, aucune source gratuite ne donne les blessés : seuls les suspendus après un carton rouge au dernier match sont détectés. '}Les compos officielles (≈1 h avant) confirment les absents.</p></div>`;
}

// ---------- helpers matchs ----------
const isPre = (m) => m.state === 'pre';
const mainPick = (m) => m.picks.find((p) => p.type === '1N2') || m.picks.find((p) => p.type === 'DC') || m.picks[0]; // victoire sous 50 % : la double chance devient le prono principal
const values = (m) => m.picks.filter((p) => p.type === 'Value');
const bigMatch = (m) => (m.pred.elo[0] + m.pred.elo[1]) / 2 >= 1800 || Math.min(...m.pred.elo) >= 1760;
const matchText = (m) => `${m.h.name} ${m.a.name} ${m.h.short} ${m.a.short} ${comp(m.slug).name}`.toLowerCase();
function oddsMove(m) {
  const a = m.odds.first, b = m.odds.x12;
  if (!a || !b) return null;
  return ['h', 'd', 'a'].map((k, i) => ({ k, from: a[i], to: b[i], diff: b[i] - a[i] }));
}
function timeCell(m) {
  if (m.state === 'in') return `<span class="lv"><i class="dot-live"></i>${esc(trDetail(m.detail) || 'Live')}</span>`;
  if (m.completed) return `<b>Fin</b><small>${fShort.format(new Date(m.date))}</small>`;
  if (m.state === 'pre') return `<b>${fTime.format(new Date(m.date))}</b><small>${fShort.format(new Date(m.date))}</small>`;
  return `<small>${esc(trDetail(m.detail))}</small>`;
}
function bigScore(m) {
  if (m.state === 'pre') return `<b>${fTime.format(new Date(m.date))}</b><small>${fDayShort.format(new Date(m.date))}</small>`;
  return `<b>${m.hs ?? 0} - ${m.as ?? 0}</b><small>${m.state === 'in' ? `<i class="dot-live"></i> ${esc(trDetail(m.detail) || 'En direct')}` : esc(trDetail(m.detail) || 'Terminé')}</small>`;
}

// ---------- favoris (gardés sur ce téléphone) ----------
let favs = new Set();
try { favs = new Set(JSON.parse(localStorage.getItem('favoris') || '[]')); } catch (e) {}
const isFav = (id) => favs.has(id);
function toggleFav(id) {
  haptic(favs.has(id) ? 'light' : 'success');
  if (favs.has(id)) { favs.delete(id); toast('Retiré des favoris'); } else { favs.add(id); toast('⭐ Ajouté aux favoris'); }
  // on oublie les favoris des matchs qui ne sont plus affichés
  const ids = new Set(M.matches.map((m) => m.id)); favs = new Set([...favs].filter((x) => ids.has(x)));
  try { localStorage.setItem('favoris', JSON.stringify([...favs])); } catch (e) {}
}
const favBtn = (id) => '<button class="fav ' + (isFav(id) ? 'on' : '') + '" data-fav="' + id + '" aria-label="Favori" title="' + (isFav(id) ? 'Retirer des favoris' : 'Mettre en favori') + '">' + (isFav(id) ? '★' : '☆') + '</button>';
function favsHtml() {
  const list = M.matches.filter((m) => isFav(m.id)).sort((a, b) => a.date.localeCompare(b.date));
  if (!list.length) return '';
  return '<h2>⭐ Mes favoris</h2><div class="mlist">' + list.map(matchCard).join('') + '</div>';
}

function matchCard(m) {
  const p = m.pred.p, mp = mainPick(m), vs = values(m), mv = oddsMove(m);
  const moved = mv?.find((x) => x.k === mp.key && Math.abs(x.diff) >= 0.05);
  const top = ['h', 'd', 'a'].reduce((x, y) => (p[y] > p[x] ? y : x));
  const showScore = m.state !== 'pre' && m.hs != null;
  const lost = (side) => m.completed && ((side === 'h' && m.hs < m.as) || (side === 'a' && m.as < m.hs));
  const v = verdict(m, mp);
  return `<article class="card mc" data-id="${m.id}">
    <div class="mc-main">
      <div class="mc-time">${timeCell(m)}</div>
      <div class="mc-teams">
        <div class="mc-team ${lost('h') ? 'lost' : ''}">${img(m.h.logo)}<span>${esc(m.h.short)}</span>${showScore ? `<b class="sc">${m.hs}</b>` : ''}</div>
        <div class="mc-team ${lost('a') ? 'lost' : ''}">${img(m.a.logo)}<span>${esc(m.a.short)}</span>${showScore ? `<b class="sc">${m.as}</b>` : ''}</div>
      </div>
      <div class="probs">${['h', 'd', 'a'].map((k, i) => `<div class="${k === top ? 'top' : ''}"><small>${esc([m.h.abbr || m.h.short.slice(0, 3), 'Nul', m.a.abbr || m.a.short.slice(0, 3)][i])}</small><b>${pctN(p[k])}</b></div>`).join('')}</div>
    </div>
    <div class="mc-bar"><i class="h" style="width:${p.h * 100}%"></i><i class="d" style="width:${p.d * 100}%"></i><i class="a" style="width:${p.a * 100}%"></i></div>
    <div class="mc-foot">
      <span class="pick"><span class="pick-k">Prono</span> ${esc(mp.label)}${mp.odds ? ` <span class="odd">${odd(mp.odds)}</span>` : ''}</span>${conf(mp.stars)}
      ${vs.length ? `<span class="tag value">◆ ${vs.length} value</span>` : ''}
      ${moved ? `<span class="tag ${moved.diff < 0 ? 'down' : 'up'}" title="Évolution de la cote">${moved.diff < 0 ? '↘' : '↗'} ${odd(moved.from)} → ${odd(moved.to)}</span>` : ''}
      ${bigMatch(m) ? '<span class="tag big">🔥 Choc</span>' : ''}${absCount(m) ? `<span class="tag lose" title="Blessés / suspendus">🚑 ${absCount(m)}</span>` : ''}
      ${verdictTag(v)}
      ${m.result?.void ? `<span class="tag">${esc(m.result.note)}</span>` : ''}
      ${favBtn(m.id)}
    </div>
    ${m.state === 'pre' && m.trends?.length ? `<div class="mc-trend">${TREND_ICON[m.trends[0].kind] || '📊'} ${esc(m.trends[0].text)}</div>` : ''}
  </article>`;
}
const TREND_ICON = { up: '📈', down: '📉', goals: '⚽', nogoals: '🧱' };

function groupByComp(list) {
  const order = Object.keys(M.comps);
  const g = new Map();
  for (const m of list) { if (!g.has(m.slug)) g.set(m.slug, []); g.get(m.slug).push(m); }
  return [...g.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
}
const compHead = (slug, n) => `<div class="comp-head"><span class="cl">${img(comp(slug).logo, '')}</span><b>${esc(comp(slug).name)}</b>${n ? `<span>${n} match${n > 1 ? 's' : ''}</span>` : ''}</div>`;

// ---------- combinés, match du jour, surprises ----------
function safeLeg(m) {
  const c = m.picks.filter((p) => p.type !== 'Value' && p.p >= 0.68 && p.odds && p.odds >= 1.12);
  return c.length ? c.sort((a, b) => b.p - a.p)[0] : null;
}
function combos(list, n = 2) {
  const legs = list.filter(isPre).map((m) => ({ m, p: safeLeg(m) })).filter((x) => x.p).sort((a, b) => b.p.p - a.p.p);
  const out = []; let i = 0;
  while (out.length < n && i < legs.length) {
    const c = []; let o = 1, pr = 1;
    while (i < legs.length && (o < 2 || c.length < 2) && c.length < 4) { const l = legs[i++]; c.push(l); o *= l.p.odds; pr *= l.p.p; }
    if (o >= 1.9 && c.length >= 2) out.push({ legs: c, odds: o, p: pr });
  }
  return out;
}
function comboHtml(c, i) {
  return `<div class="card combo">
    <div class="row-between"><div><div class="eyebrow">Combiné ${i + 1}</div><div class="combo-total">${odd(c.odds)}</div></div>
      <div class="ring" style="--p:${Math.round(c.p * 100)};--ring:var(--accent);background:conic-gradient(var(--accent) calc(var(--p)*1%),var(--surface-3) 0)"><span style="background:var(--surface);color:var(--text)">${pctN(c.p)}%</span></div></div>
    <div class="combo-legs">${c.legs.map((l) => `<div class="leg"><div><small>${esc(l.m.h.short)} - ${esc(l.m.a.short)}</small><b>${esc(l.p.label)}</b></div><span class="o">${odd(l.p.odds)}${l.p.est ? '≈' : ''}</span></div>`).join('')}</div>
    <div class="small muted">Chances que tout passe selon le modèle : <b>${pct(c.p)}</b></div>
  </div>`;
}
function matchOfDay() {
  const pre = M.matches.filter(isPre);
  for (let d = 0; d < 7; d++) {
    const day = pre.filter((m) => dayKey(m.date) === addDays(todayKey(), d));
    if (day.length) return day.sort((a, b) => mainPick(b).stars - mainPick(a).stars || mainPick(b).p - mainPick(a).p)[0];
  }
  return null;
}
function surprises(list) {
  const out = [];
  for (const m of list.filter(isPre)) {
    const mk = m.pred.market; if (!mk || !m.odds.x12) continue;
    const k = mk.h < mk.a ? 'h' : 'a', o = m.odds.x12[k === 'h' ? 0 : 2], diff = m.pred.model[k] - mk[k];
    if (o >= 2.8 && diff >= 0.06) out.push({ m, k, o, diff });
  }
  return out.sort((a, b) => b.diff - a.diff).slice(0, 6);
}
function surpriseHtml(s) {
  const t = s.k === 'h' ? s.m.h : s.m.a;
  return `<div class="card pad mc" data-id="${s.m.id}">
    <div class="row-between"><div class="mc-team">${img(t.logo)}<span>${esc(t.short)}</span></div><span class="tag value">Cote ${odd(s.o)}</span></div>
    <div class="small muted" style="margin:8px 0 10px">${esc(s.m.h.short)} - ${esc(s.m.a.short)} · ${fDayShort.format(new Date(s.m.date))} ${fTime.format(new Date(s.m.date))}</div>
    <div class="mk">
      <div class="mk-row"><div class="lab"><span class="small">Bookmakers</span><div class="meter"><i style="width:${s.m.pred.market[s.k] * 100}%;background:var(--draw)"></i></div></div><span class="pct">${pct(s.m.pred.market[s.k])}</span><span></span></div>
      <div class="mk-row"><div class="lab"><span class="small">Notre modèle</span><div class="meter"><i style="width:${s.m.pred.model[s.k] * 100}%"></i></div></div><span class="pct">${pct(s.m.pred.model[s.k])}</span><span></span></div>
    </div>
  </div>`;
}

// ---------- Quasi-sûrs : paris annoncés à 80 % ou plus ----------
const SURE_TYPES = { '1N2': 'Résultat', DC: 'Double chance', Buts: 'Buts' };
function surePicks(m) {
  return allLegs(m).filter((l) => SURE_TYPES[l.type] && l.p >= 0.8 && l.odds >= 1.04)
    .sort((a, b) => b.p - a.p).slice(0, 2); // au plus 2 par match (les plus sûrs)
}
const calText = (type) => { const b = CAL?.bins?.[type]?.['80']; return b ? `(passé ${Math.round(b.real * 100)} %)` : ''; };
function surePicksHtml(max = 8, days = 2) {
  const lim = Date.now() + days * 864e5;
  const list = M.matches.filter((m) => isPre(m) && Date.parse(m.date) < lim).flatMap((m) => surePicks(m).map((l) => ({ ...l, m })))
    .sort((a, b) => b.p - a.p).slice(0, max);
  if (!list.length) return '';
  const hist = Object.keys(SURE_TYPES).map((t) => SURE_TYPES[t] + ' ' + (CAL?.bins?.[t]?.['80'] ? Math.round(CAL.bins[t]['80'].real * 100) + ' %' : '?')).join(' · ');
  let html = '<h2>✅ Les quasi-sûrs ' + info('quasi') + '</h2><p class="note">Paris annoncés à 80 % ou plus (48 h). Sur les saisons passées, ils sont réellement passés : ' + hist + '. Cotes basses : à combiner plutôt qu\'à jouer seuls.</p><div class="card sure-list">';
  for (const l of list) {
    html += '<div class="mini sure" data-id="' + l.m.id + '"><div class="t">' + fTime.format(new Date(l.m.date)) + '<br><span class="small muted">' + fWd.format(new Date(l.m.date)).replace('.', '') + '</span></div>'
      + '<div style="min-width:0"><div class="small muted" style="display:flex;gap:6px;align-items:center">' + img(l.m.h.logo, 'logo', 'width:14px;height:14px') + esc(l.match) + ' · ' + esc(comp(l.m.slug).short) + '</div><b>' + esc(l.label) + '</b> <span class="small muted">' + esc(calText(l.type)) + '</span></div>'
      + '<div style="text-align:right"><b class="sure-p">' + pctN(l.p) + ' %</b><div class="small muted">' + odd(l.odds) + (l.est ? '≈' : '') + '</div></div></div>';
  }
  return html + '</div>';
}

// ---------- Paris à cote 1,20 – 1,80 : le meilleur compromis chances / gain ----------
const SOLID_MIN = 1.2, SOLID_MAX = 1.8;
const BANDS = [['all', 'Toutes', 1.2, 1.8], ['b1', '1,20 – 1,40', 1.2, 1.4], ['b2', '1,40 – 1,60', 1.4, 1.6], ['b3', '1,60 – 1,80', 1.6, 1.8]];
let solidBand = 'all';
// Types préférés : victoire d'équipe, « équipe ou nul », « les deux équipes marquent », joueurs. Les buts passent après.
const SOLID_BONUS = (l) => (l.type === '1N2' && l.key !== 'd') ? 0.08 : l.type === 'DC' && l.key !== '12' ? 0.06 : (l.type === 'BTTS' && l.key === 'yes') ? 0.07 : PLAYER_TYPES[l.type] ? 0.07 : l.type === 'Buts' ? -0.06 : -1;
function solidPicks(m, band = 'all') {
  const [, , lo, hi] = BANDS.find((b) => b[0] === band) || BANDS[0];
  return allLegs(m, true).filter((l) => SOLID_BONUS(l) > -1 && l.odds >= lo && l.odds <= hi && l.p >= 0.5)
    .sort((a, b) => (b.p + SOLID_BONUS(b)) - (a.p + SOLID_BONUS(a))).slice(0, 1); // le meilleur pari du match
}
// Réussite passée pour ce niveau de chances (mesurée sur les saisons précédentes)
function pastRate(type, p) {
  const bin = p >= 0.8 ? '80' : p >= 0.7 ? '70' : null;
  const b = bin && CAL?.bins?.[type]?.[bin];
  return b ? Math.round(b.real * 100) : null;
}
const starsOf = (p) => (p >= 0.8 ? 5 : p >= 0.72 ? 4 : p >= 0.64 ? 3 : p >= 0.58 ? 2 : 1);
function solidPicksHtml(max = 10, days = 2) {
  const lim = Date.now() + days * 864e5;
  const all = M.matches.filter((m) => isPre(m) && Date.parse(m.date) < lim).flatMap((m) => solidPicks(m, solidBand).map((l) => ({ ...l, m })))
    .sort((a, b) => b.p - a.p);
  // variété : au plus 2 paris de buts, 3 paris joueurs, 4 de chaque autre type
  const CAP = { Buts: 2, '1N2': 4, DC: 4, BTTS: 4 }, n = {};
  const kind = (l) => (PLAYER_TYPES[l.type] ? 'joueur' : l.type);
  const list = all.filter((l) => { const k = kind(l); n[k] = (n[k] || 0) + 1; return n[k] <= (CAP[k] ?? 3); }).slice(0, max);
  let html = '<h2>🎯 Paris à cote 1,20 – 1,80 ' + info('solides') + '</h2><p class="note">Les paris les plus probables des 48 prochaines heures, un par match. Choisis ta fourchette de cote :</p>'
    + '<div class="segmented band-seg">' + BANDS.map((b) => '<button class="' + (b[0] === solidBand ? 'active' : '') + '" data-band="' + b[0] + '">' + b[1] + '</button>').join('') + '</div>';
  if (!list.length) return html + '<div class="card empty">Aucun pari dans cette fourchette pour le moment.</div>';
  html += '<div class="card sure-list">';
  for (const l of list) {
    const past = pastRate(l.type, l.p);
    html += '<div class="mini solid" data-id="' + l.m.id + '"><div class="t">' + fTime.format(new Date(l.m.date)) + '<br><span class="small muted">' + fWd.format(new Date(l.m.date)).replace('.', '') + '</span></div>'
      + '<div style="min-width:0"><div class="small muted" style="display:flex;gap:6px;align-items:center">' + img(l.m.h.logo, 'logo', 'width:14px;height:14px') + esc(l.match) + ' · ' + esc(comp(l.m.slug).short) + '</div>'
      + '<b>' + esc(l.label) + '</b><div class="solid-meta">' + conf(starsOf(l.p)) + '<span>10 € → <b>' + (10 * l.odds).toFixed(2).replace('.', ',') + ' €</b></span>' + (past ? '<span class="muted">passé : ' + past + ' %</span>' : '') + '</div></div>'
      + '<div style="text-align:right"><b class="sure-p">' + pctN(l.p) + ' %</b><div class="solid-odd">' + odd(l.odds) + (l.est ? '≈' : '') + '</div></div></div>';
  }
  return html + '</div>';
}

// ---------- Combiné du jour (choisi et suivi par le serveur) ----------
function currentCombo() {
  const days = Object.keys(COMBOS).sort(), t = todayKey();
  return COMBOS[t] || COMBOS[days.find((d) => d > t)] || COMBOS[days[days.length - 1]] || null;
}
function dailyComboHtml() {
  const c = currentCombo(); if (!c) return '';
  const legState = (l) => {
    const m = M.matches.find((x) => x.id === l.mid);
    if (l.win === true) return '<span class="tag win">✓ ' + esc(l.score || '') + '</span>';
    if (l.win === false) return '<span class="tag lose">✗ ' + esc(l.score || '') + '</span>';
    if (m && m.state === 'in' && m.hs != null) { const w = gradePick(l, m.hs, m.as); return '<span class="tag ' + (w ? 'win' : 'lose') + '">● ' + m.hs + '-' + m.as + '</span>'; }
    return '<span class="o">' + odd(l.odds) + (l.est ? '≈' : '') + '</span>';
  };
  const status = c.result ? (c.result.void ? '<span class="tag">Annulé (prolongation / report)</span>' : c.result.win ? '<span class="tag win">✓ Combiné gagné</span>' : '<span class="tag lose">✗ Combiné perdu</span>') : '';
  const when = c.day === todayKey() ? "aujourd'hui" : fDay.format(noon(c.day));
  const ids = c.legs.map((l) => l.mid + '|' + l.type + '|' + l.key).join(',');
  return '<div class="card combo daily"><div class="row-between"><div><div class="eyebrow">🎯 Combiné du jour · ' + when + ' ' + info('combine') + '</div><div class="combo-total">' + odd(c.odds) + '</div></div>'
    + '<div class="ring" style="--p:' + Math.round(c.p * 100) + ';background:conic-gradient(var(--accent) calc(var(--p)*1%),var(--surface-3) 0)"><span style="background:var(--surface);color:var(--text)">' + pctN(c.p) + '%</span></div></div>'
    + '<div class="combo-legs">' + c.legs.map((l) => '<div class="leg" data-id="' + l.mid + '"><div style="min-width:0"><small>' + esc(l.match) + ' · ' + fTime.format(new Date(l.date)) + '</small><b>' + esc(l.label) + '</b> <span class="small muted">' + pct(l.p) + '</span></div>' + legState(l) + '</div>').join('') + '</div>'
    + '<div class="row-between">' + (status || '<span class="small muted">Le plus probable pour une cote ≈ 2. Figé au 1er coup d\'envoi, suivi dans Performance.</span>')
    + (!c.result ? '<button class="btn-sm" data-addall="' + esc(ids) + '">+ Mon combiné</button>' : '') + '</div></div>';
}
// Dernier réglage automatique du modèle (chaque lundi)
const fx = (v) => String(v).replace('.', ',');
function tuneHtml() {
  if (!PARAMS?.updatedAt) return '';
  const a = PARAMS.after, b = PARAMS.before, d = new Date(PARAMS.updatedAt);
  return '<div class="card pad section"><div class="eyebrow">🔄 Réglage automatique du modèle</div><p class="small" style="margin:8px 0 0">Dernier réglage le ' + fDay.format(d) + ', testé sur ' + a.n + ' matchs des 12 derniers mois. '
    + (PARAMS.adopted ? '<b>Nouveau réglage adopté</b> : réussite 1N2 ' + fx(b.acc1x2) + ' % → ' + fx(a.acc1x2) + ' %, buts ' + fx(b.accGoals) + ' % → ' + fx(a.accGoals) + ' %.'
      : 'Réglage conservé (aucune amélioration nette) : réussite 1N2 ' + fx(a.acc1x2) + ' %, buts ' + fx(a.accGoals) + ' %.')
    + '</p><p class="note" style="margin-bottom:0">Chaque lundi, le site rejoue les matchs récents avec d\'autres réglages et ne garde un changement que s\'il améliore nettement les prévisions.</p></div>';
}
function comboPerfHtml() {
  const done = Object.values(COMBOS).filter((c) => c.result && !c.result.void);
  if (!done.length) return '<div class="card pad section"><div class="eyebrow">🎯 Combiné du jour</div><p class="small muted" style="margin:6px 0 0">Suivi en cours : ' + Object.keys(COMBOS).length + ' combiné(s) proposé(s), pas encore de résultat.</p></div>';
  const w = done.filter((c) => c.result.win).length, profit = done.reduce((t, c) => t + (c.result.win ? c.odds - 1 : -1), 0);
  const avgP = done.reduce((t, c) => t + c.p, 0) / done.length;
  return '<div class="card pad section"><div class="eyebrow">🎯 Combiné du jour</div><div class="kpis" style="margin-top:10px">'
    + '<div class="kpi" style="padding:0"><div><div class="v">' + w + '/' + done.length + '</div><div class="l">passés (' + pct(w / done.length) + ') · annoncé en moyenne ' + pct(avgP) + '</div></div></div>'
    + '<div class="kpi" style="padding:0"><div><div class="v ' + (profit >= 0 ? 'up' : 'down') + '">' + (profit >= 0 ? '+' : '') + profit.toFixed(1) + ' u</div><div class="l">gains fictifs (1 unité par combiné)</div></div></div></div></div>';
}

// ---------- onglet Matchs ----------
// ---------- accueil foot (style « analyse ») ----------
const confLevel = (p) => (p >= 0.78 ? ['Très élevée', 'vh'] : p >= 0.68 ? ['Élevée', 'hi'] : p >= 0.58 ? ['Moyenne', 'md'] : p >= 0.45 ? ['Faible', 'lo'] : ['Ne pas jouer', 'no']);
const confTag = (p) => { const [l, c] = confLevel(p); return '<span class="fs-conf ' + c + '"><i></i>' + l + '</span>'; };
const fsVerdict = (m, pk) => { if (!m.completed || m.hs == null || pk.type === 'Value') return ''; const w = gradePick(pk, m.hs, m.as); return w == null ? '' : w ? '<span class="fs-v ok">✅ Validée</span>' : '<span class="fs-v ko">❌ Manquée</span>'; };
const fsScore = (m) => (m.state === 'pre' ? '<span class="fs-badge">' + fTime.format(new Date(m.date)) + '</span>' : '<span class="fs-badge ' + (m.state === 'in' ? 'live' : '') + '">' + m.hs + ' – ' + m.as + '</span>');
// meilleur pari d'un match (un seul par match), parmi les pronos du site
const bestPick = (m) => (m.state === 'pre' ? m.picks : m.graded || m.picks || []).filter((p) => p.type !== 'Value' && p.p < 0.97).sort((a, b) => b.p - a.p)[0] || null;
const fsUi = { status: 'all', sort: 'comp', open: null };
function fsSelectionCard(m) {
  const pk = bestPick(m); if (!pk) return '';
  return '<div class="card fs-sel" data-id="' + m.id + '"><div class="fs-sel-top"><span class="fs-comp">' + img(comp(m.slug).logo, 'logo', 'width:16px;height:16px') + esc(comp(m.slug).name) + '</span>' + fsScore(m) + '</div>'
    + '<div class="fs-teams-line">' + img(m.h.logo, 'logo') + '<span>' + esc(m.h.short) + '</span><span class="muted">–</span>' + img(m.a.logo, 'logo') + '<span>' + esc(m.a.short) + '</span></div>'
    + '<div class="fs-sel-mid"><div><b class="fs-pick">' + esc(pk.label) + '</b><small>' + esc(TYPE_NAMES[pk.type] || '') + (pk.odds ? ' · cote ' + odd(pk.odds) + (pk.est ? '≈' : '') : '') + '</small></div><b class="fs-big">' + pctN(pk.p) + '<span>%</span></b></div>'
    + '<div class="fs-bar"><i style="width:' + Math.round(pk.p * 100) + '%"></i></div>'
    + '<div class="fs-sel-foot">' + confTag(pk.p) + fsVerdict(m, pk) + (isPre(m) ? '<button class="add" data-add="' + esc(m.id + '|' + pk.type + '|' + pk.key) + '" aria-label="Ajouter à mon combiné">+</button>' : '') + '</div></div>';
}
function fsRow(m) {
  const pk = bestPick(m);
  const top = m.state === 'pre' ? fTime.format(new Date(m.date)) : m.state === 'in' ? '<span style="color:var(--live)">● ' + m.hs + ' – ' + m.as + ' · ' + esc(trDetail(m.detail) || 'En direct') + '</span>' : m.hs + ' – ' + m.as;
  return '<div class="fs-row" data-id="' + m.id + '"><div class="fs-row-l"><div class="fs-row-t">' + top + '</div>'
    + '<div class="fs-row-team">' + img(m.h.logo, 'logo') + '<span>' + esc(m.h.short) + '</span></div><div class="fs-row-team">' + img(m.a.logo, 'logo') + '<span>' + esc(m.a.short) + '</span></div></div>'
    + (pk ? '<div class="fs-pill"><small>' + esc(pk.label) + '</small><b>' + pctN(pk.p) + ' %</b>' + (fsVerdict(m, pk) ? '<span class="fs-pill-v">' + (gradePick(pk, m.hs, m.as) ? '✅' : '❌') + '</span>' : '') + '</div>' : '<div class="fs-pill muted"><small>Pas encore de prono</small></div>')
    + favBtn(m.id) + '</div>';
}
function renderMatchs() {
  const days = [...new Set(M.matches.map((m) => dayKey(m.date)))].sort();
  const t = todayKey();
  if (!state.day || !days.includes(state.day)) state.day = days.includes(t) ? t : days.find((d) => d > t) || days[days.length - 1];
  const di = days.indexOf(state.day);
  const dayName = (d) => (d === t ? 'Aujourd’hui' : d === addDays(t, 1) ? 'Demain' : d === addDays(t, -1) ? 'Hier' : fWd.format(noon(d)).replace('.', '') + ' ' + noon(d).getUTCDate());
  const dayMs = M.matches.filter((m) => dayKey(m.date) === state.day);
  const comps = [...new Set(dayMs.map((m) => m.slug))];
  if (state.comp !== 'all' && !comps.includes(state.comp)) state.comp = 'all';
  // Sélection du jour : les 3 paris les plus sûrs du jour (un par match)
  const sel = dayMs.filter((m) => bestPick(m)).sort((a, b) => bestPick(b).p - bestPick(a).p).slice(0, 3);
  const strong = dayMs.filter((m) => (bestPick(m)?.p || 0) >= 0.78).length;
  let list = dayMs.slice();
  if (state.comp !== 'all') list = list.filter((m) => m.slug === state.comp);
  if (fsUi.status === 'pre') list = list.filter((m) => m.state === 'pre');
  if (fsUi.status === 'in') list = list.filter((m) => m.state === 'in');
  if (fsUi.status === 'post') list = list.filter((m) => m.state === 'post');
  const byTime = (a, b) => a.date.localeCompare(b.date);
  let prog = '';
  if (!list.length) prog = '<div class="card empty">Aucun match pour ce choix.</div>';
  else if (fsUi.sort === 'comp') prog = '<div class="card fs-prog">' + groupByComp(list.sort(byTime)).map(([slug, ms]) => '<div class="fs-group">' + img(comp(slug).logo, 'logo', 'width:18px;height:18px') + esc(comp(slug).name) + '</div>' + ms.map(fsRow).join('')).join('') + '</div>';
  else prog = '<div class="card fs-prog">' + list.sort(fsUi.sort === 'late' ? (a, b) => byTime(b, a) : byTime).map((m) => '<div class="fs-group small-g">' + img(comp(m.slug).logo, 'logo', 'width:14px;height:14px') + esc(comp(m.slug).name) + '</div>' + fsRow(m)).join('') + '</div>';
  const dd = (id, label, opts, cur) => '<div class="fs-dd"><button class="fs-dd-btn" data-dd="' + id + '">' + label + ' <span class="chev">▾</span></button>' + (fsUi.open === id ? '<div class="fs-dd-menu">' + opts.map(([k, l]) => '<button class="' + (k === cur ? 'active' : '') + '" data-ddv="' + id + '|' + k + '">' + l + '</button>').join('') + '</div>' : '') + '</div>';
  const SORTS = [['comp', 'Par compétition'], ['early', 'Du plus tôt au plus tard'], ['late', 'Du plus tard au plus tôt']];
  const COMP_OPTS = [['all', 'Toutes les compétitions'], ...comps.map((c) => [c, esc(comp(c).name)])];
  view.innerHTML = '<div class="fs-hero"><h1>Matchs du <span>jour</span></h1><p>Les probabilités et les sélections à suivre, match par match.</p><button class="fs-cta" id="fsGoSel">Voir les 3 meilleures sélections</button></div>'
    + '<div class="row-between fs-h2" id="fsSel"><div><h2>✦ Sélection du jour</h2><p class="note" style="margin:2px 0 0">Les 3 paris les plus sûrs du ' + (state.day === t ? 'jour' : dayName(state.day).toLowerCase()) + ', un par match.</p></div><button class="fs-ghost" id="fsGoProg">Voir les matchs</button></div>'
    + (sel.length ? sel.map(fsSelectionCard).join('') : '<div class="card empty">Pas encore de prono pour ce jour.</div>')
    + '<div class="fs-tiles"><div class="card"><b>' + dayMs.length + '</b><small>Matchs au programme</small></div><div class="card"><b>' + strong + '</b><small>Matchs à forte confiance</small></div><div class="card"><b>' + [...new Set(dayMs.map((m) => m.slug))].length + '</b><small>Compétitions</small></div></div>'
    + favsHtml() + dailyComboHtml()
    + '<div class="row-between fs-h2" id="fsProg"><div><h2>Programme des matchs</h2><p class="note" style="margin:2px 0 0">📅 ' + esc(fDay.format(noon(state.day))) + '</p></div>'
    + '<div class="fs-daynav"><button data-dstep="-1" ' + (di <= 0 ? 'disabled' : '') + '>‹</button><span>' + dayName(state.day) + '</span><button data-dstep="1" ' + (di >= days.length - 1 ? 'disabled' : '') + '>›</button></div></div>'
    + '<div class="segmented fs-status">' + [['all', 'Tous'], ['pre', 'À venir'], ['in', 'En cours'], ['post', 'Terminés']].map(([k, l]) => '<button class="' + (fsUi.status === k ? 'active' : '') + '" data-fsst="' + k + '">' + l + '</button>').join('') + '</div>'
    + '<div class="fs-dds">' + dd('comp', '☰ ' + (state.comp === 'all' ? 'Toutes les compétitions' : esc(comp(state.comp).name)), COMP_OPTS, state.comp) + dd('sort', '🕐 ' + SORTS.find((x) => x[0] === fsUi.sort)[1], SORTS, fsUi.sort) + '</div>'
    + prog;
  view.querySelectorAll('[data-dstep]').forEach((b) => b.onclick = () => { const n = days[di + +b.dataset.dstep]; if (n) { state.day = n; fsUi.open = null; haptic('tick'); render(); } });
  view.querySelectorAll('[data-fsst]').forEach((b) => b.onclick = () => { fsUi.status = b.dataset.fsst; haptic('tick'); render(); });
  view.querySelectorAll('[data-dd]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); fsUi.open = fsUi.open === b.dataset.dd ? null : b.dataset.dd; render(); });
  view.querySelectorAll('[data-ddv]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); const [id, v] = b.dataset.ddv.split('|'); if (id === 'comp') state.comp = v; else fsUi.sort = v; fsUi.open = null; haptic('tick'); render(); });
  $('#fsGoSel').onclick = () => $('#fsSel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('#fsGoProg').onclick = () => $('#fsProg').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- onglet Semaine ----------
function miniRow(m) {
  const mp = mainPick(m);
  const left = m.state === 'pre' ? fTime.format(new Date(m.date)) : m.state === 'in' ? `<span style="color:var(--live)">${m.hs}-${m.as}</span>` : `${m.hs}-${m.as}`;
  return `<div class="mini" data-id="${m.id}"><div class="t">${left}</div>
    <div class="n">${img(m.h.logo)}${esc(m.h.short)} <span class="muted">–</span> ${img(m.a.logo)}${esc(m.a.short)} ${bigMatch(m) ? '🔥' : ''}</div>${conf(mp.stars)}</div>`;
}
function renderSemaine() {
  const t = todayKey();
  let html = '<h2>🗓️ Les 7 prochains jours</h2><p class="note">🔥 = choc entre deux équipes fortes. Les barres indiquent la confiance du prono principal.</p>';
  for (let d = 0; d < 7; d++) {
    const k = addDays(t, d), ms = M.matches.filter((m) => dayKey(m.date) === k);
    if (!ms.length) continue;
    html += `<div class="day-head">${fDay.format(noon(k))} <span class="small muted">${ms.length} matchs</span></div>`;
    html += groupByComp(ms).map(([slug, list]) => `<div class="card" style="margin-bottom:10px;overflow:hidden"><div class="list-head">${img(comp(slug).logo, '')}${esc(comp(slug).name)}</div>${list.map(miniRow).join('')}</div>`).join('');
  }
  view.innerHTML = html;
}

// ---------- Combinés : paris disponibles pour chaque match ----------
const LEAGUES = ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1'];
const r2 = (x) => Math.round(x * 100) / 100;
const PLAYER_TYPES = {
  Scorer: { field: 'pg', label: 'buteur', name: 'Buteur' },
  Assist: { field: 'pa', label: 'passeur décisif', name: 'Passeur' },
  Decisive: { field: 'pd', label: 'décisif (but ou passe)', name: 'Décisif' },
};
const estOdds = (p) => r2(Math.max(1.02, 0.91 / p)); // cote estimée au taux de retour français (≈ 91 %) quand le bookmaker ne la donne pas
// Tous les paris qu'on peut mettre dans un combiné pour un match.
function legFor(m, type, key, allowAbsent = false) {
  const p = m.pred, x = m.odds.x12, names = { h: m.h.short, a: m.a.short };
  let prob, o = null, est = false, label, status = null, absInfo = null;
  if (type === '1N2') {
    prob = p.p[key]; o = x?.[{ h: 0, d: 1, a: 2 }[key]] ?? null;
    label = key === 'd' ? 'Match nul' : `Victoire ${names[key]}`;
  } else if (type === 'DC') {
    prob = p.dc[key]; label = { '1N': `${names.h} ou nul`, 'N2': `Nul ou ${names.a}`, '12': `${names.h} ou ${names.a}` }[key];
    if (x) { const pr = { '1N': [x[0], x[1]], 'N2': [x[1], x[2]], '12': [x[0], x[2]] }[key]; o = r2(1 / (1 / pr[0] + 1 / pr[1])); est = true; }
  } else if (type === 'Buts') {
    const L = key.slice(1), over = key[0] === 'o';
    prob = over ? p.goals[L] : 1 - p.goals[L];
    label = `${over ? 'Plus' : 'Moins'} de ${L.replace('.', ',')} buts`;
    if (m.odds.ou && String(m.odds.ou.line) === String(parseFloat(L))) o = over ? m.odds.ou.over : m.odds.ou.under;
  } else if (type === 'BTTS') {
    prob = key === 'yes' ? p.btts : 1 - p.btts; label = key === 'yes' ? 'Les deux équipes marquent' : 'Une équipe ne marque pas';
  } else if (PLAYER_TYPES[type]) {
    // Paris joueurs : buteur (cote Bet365 quand elle existe), passeur, décisif (but ou passe)
    const pl = [...m.players.h, ...m.players.a].find((x) => x.id === key);
    if (!pl || (pl.status === 'absent' && !allowAbsent)) return null;
    prob = pl[PLAYER_TYPES[type].field]; label = `${pl.name} ${PLAYER_TYPES[type].label}`;
    if (type === 'Scorer' && pl.o) o = pl.o;
    status = pl.status; absInfo = pl.absInfo;
    // Passeur / décisif / buteur sans cote : marge des books français bien plus forte sur ces paris (≈ 28 %),
    // et « décisif » toujours nettement sous la cote buteur (il passe plus souvent).
    if (!o && prob != null) {
      o = r2(Math.max(1.02, 0.72 / Math.max(prob, 0.01))); est = true;
      if (type === 'Decisive' && pl.o) o = Math.min(o, r2(Math.max(1.02, pl.o * 0.75)));
    }
  }
  if (prob == null) return null;
  if (!o) { o = estOdds(Math.max(prob, 0.01)); est = true; }
  return { id: `${m.id}|${type}|${key}`, mid: m.id, type, key, label, p: r2(prob * 100) / 100, odds: o, est, match: `${m.h.short} - ${m.a.short}`, date: m.date, slug: m.slug, status, absInfo };
}
function playerLegs(m) {
  const out = [];
  for (const pl of [...m.players.h, ...m.players.a]) for (const t of Object.keys(PLAYER_TYPES)) out.push(legFor(m, t, pl.id));
  return out.filter((l) => l && l.p >= 0.15 && l.p <= 0.95 && l.odds >= 1.05);
}
// Paris peu intéressants qu'on limite dans les suggestions : « moins de … buts » et « X ou Y » (double chance sans le nul)
const isBoring = (l) => (l.type === 'DC' && l.key === '12') || (l.type === 'Buts' && /^u/.test(l.key || ''));
let allowBoring = false;
try { allowBoring = localStorage.getItem('parisClassiques') === '1'; } catch (e) {}
function allLegs(m, withPlayers = false, all = false) {
  const out = [];
  for (const k of ['h', 'd', 'a']) if (m.pred.p[k] >= 0.5) out.push(legFor(m, '1N2', k)); // victoire seulement à 50 % ou plus
  for (const k of ['1N', 'N2']) out.push(legFor(m, 'DC', k));
  for (const L of all ? ['0.5', '1.5', '2.5', '3.5'] : ['1.5', '2.5']) { out.push(legFor(m, 'Buts', 'o' + L)); out.push(legFor(m, 'Buts', 'u' + L)); }
  if (m.slug !== 'ita.1' && m.pred.btts >= 0.55) out.push(legFor(m, 'BTTS', 'yes')); // « une équipe ne marque pas » et Serie A retirés (trop peu de réussite)
  const legs = out.filter((l) => l && l.p >= 0.15 && l.p <= 0.97 && l.odds >= 1.05 && (all || allowBoring || !isBoring(l)));
  return withPlayers ? legs.concat(playerLegs(m)) : legs;
}
function nbaLegById(id) {
  if (!NB) return null;
  const [, gid, type, key] = id.split('|'); const g = NB.games.find((x) => x.id === gid); if (!g) return null;
  let x = null;
  if (type === 'PROP') { const [pid, stat, line] = key.split(':'); const p = findProp(g, pid, stat, line); x = p && { label: p.label, p: p.p, odds: p.odds, est: true }; }
  else x = g.picks.find((q) => q.type === type && q.key === key);
  return x ? { id, mid: 'nba:' + gid, type: 'NBA_' + type, key, label: '🏀 ' + x.label, p: x.p, odds: x.odds, est: x.est, match: g.a.abbr + ' @ ' + g.h.abbr, date: g.date, slug: 'nba' } : null;
}
const legById = (id, allowAbsent = false) => { if (id.startsWith('nba|')) return nbaLegById(id); const [mid, type, key] = id.split('|'); const m = M.matches.find((x) => x.id === mid); return m ? legFor(m, type, key, allowAbsent) : null; };
// Alerte sur un pari de Mon combiné quand la compo ou les blessures changent la donne
function legWarn(l) {
  if (l.gone) return '<span class="tag lose">⚠️ Match plus disponible</span>';
  if (!PLAYER_TYPES[l.type]) return '';
  if (l.status === 'absent') return `<span class="tag lose" title="${esc(l.absInfo || '')}">⚠️ ${l.absInfo ? esc(l.absInfo.split(' · ')[0]) : 'Absent de la compo'}</span>`;
  if (l.status === 'remplaçant') return '<span class="tag big">⚠️ Remplaçant</span>';
  if (l.status === 'incertain') return `<span class="tag big" title="${esc(l.absInfo || '')}">⚠️ Incertain</span>`;
  if (l.status === 'titulaire') return '<span class="tag win">✓ Titulaire</span>';
  return '';
}

// ---------- Générateur : la meilleure combinaison pour une cote visée ----------
// On cherche n paris (matchs différents) dont la cote totale est proche de la cible,
// en gardant les paris les plus probables pour leur cote. Les vraies cotes sont préférées aux cotes estimées.
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function generate(pool, n, target, seed = 1, exclude = null, withPlayers = false) {
  const byMatch = new Map();
  for (const m of pool) { const legs = allLegs(m, withPlayers).filter((l) => l.type !== 'Buts' && !exclude?.has(l.id)) /* pas de nombre de buts dans les combinés */; if (legs.length) byMatch.set(m.id, legs); }
  if (byMatch.size < n) return null;
  const rand = rng(seed), mids = [...byMatch.keys()];
  const legScore = (l) => Math.log(l.p * l.odds) - (l.est ? 0.04 : 0);
  // Avec « joueurs » coché : au moins un pari joueur dans le combiné
  const noPlayer = (set) => withPlayers && !set.some((l) => PLAYER_TYPES[l.type]);
  const score = (set) => { const lo = set.reduce((t, l) => t + Math.log(l.odds), 0); return set.reduce((t, l) => t + legScore(l), 0) - 2.5 * Math.abs(lo - Math.log(target)) - (noPlayer(set) ? 10 : 0) - 0.6 * Math.max(0, set.filter((l) => l.type === 'Buts').length - 1); };
  const per = Math.pow(target, 1 / n);
  // départ : pour chaque match, le pari le plus proche de la cote par pari visée
  let cands = mids.map((id) => byMatch.get(id).reduce((b, l) => (Math.abs(Math.log(l.odds / per)) - legScore(l) < Math.abs(Math.log(b.odds / per)) - legScore(b) ? l : b)));
  cands.sort((a, b) => (Math.abs(Math.log(a.odds / per)) - legScore(a)) - (Math.abs(Math.log(b.odds / per)) - legScore(b)) + (rand() - 0.5) * 0.15 * seed);
  let set = cands.slice(0, n);
  if (noPlayer(set)) {
    // on remplace le dernier pari par le meilleur pari joueur d'un autre match
    const used = new Set(set.slice(0, n - 1).map((l) => l.mid));
    const pl = [...byMatch.values()].flat().filter((l) => PLAYER_TYPES[l.type] && !used.has(l.mid))
      .sort((a, b) => (legScore(b) - Math.abs(Math.log(b.odds / per))) - (legScore(a) - Math.abs(Math.log(a.odds / per))) + (rand() - 0.5) * 0.3 * seed)[0];
    if (pl) set[n - 1] = pl;
  }
  let best = score(set);
  for (let it = 0; it < 1500; it++) {
    const i = Math.floor(rand() * n), used = new Set(set.map((l) => l.mid));
    const mid = rand() < 0.5 ? set[i].mid : mids[Math.floor(rand() * mids.length)];
    if (mid !== set[i].mid && used.has(mid)) continue;
    const legs = byMatch.get(mid), cand = legs[Math.floor(rand() * legs.length)];
    const next = set.slice(); next[i] = cand;
    const sc = score(next);
    if (sc > best) { set = next; best = sc; }
  }
  set.sort((a, b) => a.date.localeCompare(b.date));
  return { legs: set, odds: set.reduce((t, l) => t * l.odds, 1), p: set.reduce((t, l) => t * l.p, 1) };
}

// ---------- Mon combiné (gardé sur ce téléphone) ----------
const MY_KEY = 'monCombine';
let my = [];
try { my = JSON.parse(localStorage.getItem(MY_KEY) || '[]'); } catch (e) { my = []; }
const saveMy = () => { try { localStorage.setItem(MY_KEY, JSON.stringify(my)); } catch (e) {} updateMyCount(); };
function updateMyCount() { const c = $('#myCount'); if (c) { c.hidden = !my.length; c.textContent = my.length; } const b = $('#betCount'), n = typeof BETS !== 'undefined' ? BETS.pendingCount() : 0; if (b) { b.hidden = !n; b.textContent = n; } updatePill(); }
function addLeg(id, silent) {
  haptic('success');
  if (my.find((l) => l.id === id)) { if (!silent) toast('Déjà dans ton combiné'); return; }
  const l = legById(id); if (!l) return;
  my.push({ id, odds: l.odds, est: l.est, label: l.label, match: l.match, date: l.date, mid: l.mid, type: l.type });
  saveMy(); if (!silent) toast(`Ajouté : ${l.label}`);
}
function toast(msg) {
  let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 1800);
}

// ---------- onglet Combinés ----------
const cState = { scope: 'all', period: 7, n: 3, target: 4, seed: 1, mise: 10, seen: new Set(), last: null, players: false };
try { cState.players = localStorage.getItem('combiJoueurs') === '1'; } catch (e) {}
const resetGen = () => { cState.seed = 1; cState.seen = new Set(); };
const sliderToOdds = (v) => r2(1.5 * Math.pow(50 / 1.5, v / 100));
const oddsToSlider = (o) => Math.round((100 * Math.log(o / 1.5)) / Math.log(50 / 1.5));
function poolFor(scope, days) {
  const lim = Date.now() + days * 864e5;
  return M.matches.filter((m) => isPre(m) && Date.parse(m.date) < lim && Date.parse(m.date) > Date.now() + 5 * 60e3 &&
    (scope === 'all' || (scope === 'ldc' && m.slug === 'uefa.champions') || (scope === 'euro' && /^uefa\.(champions|europa|europa\.conf)$/.test(m.slug)) || (scope === 'leagues' && LEAGUES.includes(m.slug)) || scope === m.slug));
}
function legRow(l, extra = '') {
  const m = M.matches.find((x) => x.id === l.mid);
  return `<div class="leg"><div style="min-width:0"><small>${m ? img(m.h.logo, 'logo', 'width:13px;height:13px;vertical-align:-2px') + ' ' : ''}${esc(l.match)} · ${fDayShort.format(new Date(l.date))} ${fTime.format(new Date(l.date))}</small><b>${esc(l.label)}</b> <span class="small muted">${pct(l.p)}</span></div>${extra || `<span class="o">${odd(l.odds)}${l.est ? '≈' : ''}</span>`}</div>`;
}
function genCard(c, title, sub, id) {
  if (!c) return `<div class="card combo"><div class="eyebrow">${title}</div><div class="empty" style="padding:18px 0">Pas assez de matchs à venir pour ce combiné.</div></div>`;
  return `<div class="card combo">
    <div class="row-between"><div><div class="eyebrow">${title}</div><div class="combo-total">${odd(c.odds)}</div>${sub ? `<div class="small muted">${sub}</div>` : ''}</div>
      <div class="ring" style="--p:${Math.round(c.p * 100)};background:conic-gradient(var(--accent) calc(var(--p)*1%),var(--surface-3) 0)"><span style="background:var(--surface);color:var(--text)">${pctN(c.p)}%</span></div></div>
    <div class="combo-legs">${c.legs.map((l) => legRow(l)).join('')}</div>
    <div class="row-between"><span class="small muted">Chances que tout passe : <b>${pct(c.p)}</b></span><button class="btn-sm" data-addall="${esc(c.legs.map((l) => l.id).join(','))}">+ Mon combiné</button></div>
  </div>`;
}
function renderCombis() {
  refreshSoonLineups();
  const ldcPool = poolFor('ldc', 7), euroPool = poolFor('euro', 7), lgPool = poolFor('leagues', 7);
  const cupPool = ldcPool.length >= 2 ? ldcPool : euroPool, cupName = ldcPool.length >= 2 ? 'Ligue des champions' : "Coupes d'Europe";
  const wp = cState.players;
  const sugg = [
    [cupName, 'Sûr', generate(cupPool, 2, 2, 3, null, wp)], [cupName, 'Audacieux', generate(cupPool, 4, 8, 5, null, wp)],
    ['Championnats', 'Sûr', generate(lgPool, 3, 2.5, 7, null, wp)], ['Championnats', 'Audacieux', generate(lgPool, 5, 12, 9, null, wp)],
  ];
  const pool = poolFor(cState.scope, cState.period);
  // « Autre proposition » : on écarte les paris déjà proposés (on repart de zéro quand il n'en reste plus assez)
  let gen = generate(pool, cState.n, cState.target, cState.seed, cState.seen, wp);
  if (!gen && cState.seen.size) { cState.seen = new Set(); gen = generate(pool, cState.n, cState.target, cState.seed, null, wp); }
  cState.last = gen;
  const scopes = [['all', 'Tout'], ['ldc', 'LDC'], ['euro', "Coupes d'Europe"], ['leagues', 'Championnats'], ...LEAGUES.map((s) => [s, comp(s).name])];
  // On garde tous les paris, même devenus impossibles (joueur absent…), pour pouvoir prévenir.
  const myLegs = my.map((x) => { const l = legById(x.id, true); return l ? { ...l, odds: x.odds, est: x.est } : { ...x, label: x.label || 'Pari', match: x.match || '', date: x.date || new Date().toISOString(), p: 0, gone: true }; });
  const warnings = myLegs.filter((l) => l.gone || l.status === 'absent' || l.status === 'remplaçant' || l.status === 'incertain').length;
  const myOdds = myLegs.reduce((t, l) => t * (Number(l.odds) || 1), 1), myP = myLegs.reduce((t, l) => t * (l.p || 0), 1);
  const sameMatch = new Set(myLegs.map((l) => l.mid)).size < myLegs.length;
  const legVerdict = (l) => { const m = M.matches.find((x) => x.id === l.mid); if (!m || m.hs == null || m.state === 'pre') return '';
    if (PLAYER_TYPES[l.type]) return `<span class="tag">${m.state === 'in' ? '● ' : ''}${m.hs}-${m.as}</span>`; /* pas de suivi buteur en direct */ const w = gradePick(l, m.hs, m.as); return m.completed ? (w ? '<span class="tag win">✓</span>' : '<span class="tag lose">✗</span>') : `<span class="tag ${w ? 'win' : 'lose'}">● ${m.hs}-${m.as}</span>`; };

  view.innerHTML = `
    <h2>🎯 Combinés</h2>
    ${dailyComboHtml(true)}
    <div class="card pad gen">
      <div class="eyebrow">Générateur de combiné ${info('generateur')}</div>
      <div class="filters" style="margin-top:10px"><div class="chips">${scopes.map(([k, l]) => `<button class="chip ${cState.scope === k ? 'active' : ''}" data-scope="${k}">${l}</button>`).join('')}</div></div>
      <div class="filters" style="margin:4px 0 12px">
        <div class="segmented">${[[1, "Aujourd'hui"], [2, '48 h'], [7, '7 jours']].map(([d, l]) => `<button class="${cState.period === d ? 'active' : ''}" data-period="${d}">${l}</button>`).join('')}</div>
        <label class="switch"><input type="checkbox" id="withPlayers" ${wp ? 'checked' : ''}><span class="sw"></span>Inclure les joueurs <span class="small muted">(au moins 1 pari buteur, passeur ou décisif)</span></label>
        <label class="switch"><input type="checkbox" id="withBoring" ${allowBoring ? 'checked' : ''}><span class="sw"></span>Autoriser « moins de … buts » et « X ou Y »</label>
      </div>
      <div class="gen-ctrls">
        <div class="ctrl"><label>Cote visée <b id="tVal">${odd(cState.target)}</b></label>
          <input type="range" id="tRange" min="0" max="100" value="${oddsToSlider(cState.target)}"><div class="range-ends"><span>1,50</span><span>50</span></div></div>
        <div class="ctrl"><label>Nombre de paris</label>
          <div class="stepper"><button data-step="-1" aria-label="Moins">−</button><b>${cState.n}</b><button data-step="1" aria-label="Plus">+</button></div></div>
      </div>
      ${gen ? `<div class="gen-res"><div class="row-between"><div><div class="small muted">Cote obtenue</div><div class="combo-total">${odd(gen.odds)}</div></div>
          <div class="ring" style="--p:${Math.round(gen.p * 100)};background:conic-gradient(var(--accent) calc(var(--p)*1%),var(--surface-3) 0)"><span style="background:var(--surface);color:var(--text)">${pctN(gen.p)}%</span></div></div>
        <div class="combo-legs">${gen.legs.map((l) => legRow(l)).join('')}</div>
        <div class="row-between"><button class="btn-sm ghost" id="reroll">↻ Autre proposition</button><button class="btn-sm" data-addall="${esc(gen.legs.map((l) => l.id).join(','))}">+ Mon combiné</button></div></div>`
        : `<div class="empty">Pas assez de matchs (${pool.length}) pour ${cState.n} paris. Élargis la période ou la compétition.</div>`}
      <p class="note">Le générateur prend un pari par match et cherche les paris les plus probables pour atteindre la cote visée. Cotes ≈ : estimées (pas de cote bookmaker disponible pour ce pari).</p>
    </div>

    <h2>📝 Mon combiné ${myLegs.length ? `<span class="tag">${myLegs.length} pari${myLegs.length > 1 ? 's' : ''}</span>` : ''}</h2>
    <div class="card pad">
      ${myLegs.length ? `<div class="combo-legs" style="margin-top:0">${warnings ? `<p class="note warn-note">⚠️ ${warnings} pari${warnings > 1 ? 's' : ''} à vérifier : compo, blessure ou match indisponible. Retire-le${warnings > 1 ? 's' : ''} ou remplace-le${warnings > 1 ? 's' : ''}.</p>` : ''}${myLegs.map((l) => legRow(l, `<div class="my-ctl">${legWarn(l)}${legVerdict(l)}<input class="odd-in" type="number" step="0.01" min="1.01" inputmode="decimal" value="${r2(l.odds)}" data-odds="${esc(l.id)}" title="Mets ici ta cote Betclic si tu veux"><button class="x" data-del="${esc(l.id)}" aria-label="Retirer">✕</button></div>`)).join('')}</div>
        ${sameMatch ? '<p class="note">⚠️ Plusieurs paris sur le même match : les bookmakers les refusent souvent dans un combiné.</p>' : ''}
        <div class="my-sum">
          <div><div class="small muted">Cote totale</div><div class="combo-total">${odd(myOdds)}</div></div>
          <div><div class="small muted">Chances (modèle)</div><div class="combo-total" style="font-size:20px">${pct(myP)}</div></div>
          <div><div class="small muted">Mise</div><input type="number" id="mise" min="0" step="1" value="${cState.mise}" inputmode="decimal"> €</div>
          <div><div class="small muted">Gain possible</div><div class="combo-total" style="font-size:20px">${(cState.mise * myOdds).toFixed(2).replace('.', ',')} €</div></div>
        </div>
        <div class="row-between" style="margin-top:12px"><span class="note" style="margin:0">Tu peux remplacer chaque cote par celle de Betclic.</span><span style="display:flex;gap:8px"><button class="btn-sm ghost" id="clearMy">Vider</button><button class="btn-sm" id="saveMy">💾 J'ai parié</button></span></div>`
        : '<div class="empty" style="padding:20px 0">Ton combiné est vide.<br>Ajoute des paris avec <b>+ Mon combiné</b>, ou depuis la fiche d\'un match (onglet Pronos).</div>'}
    </div>

    <h2>💡 Combinés proposés</h2>
    <div class="grid2">${sugg.map(([t, s, c], i) => genCard(c, `${t} · ${s}`, s === 'Sûr' ? 'Cote visée ≈ 2' : 'Cote visée plus haute', i)).join('')}</div>
  `;
  view.querySelectorAll('[data-scope]').forEach((b) => b.onclick = () => { cState.scope = b.dataset.scope; resetGen(); render(); });
  view.querySelectorAll('[data-period]').forEach((b) => b.onclick = () => { cState.period = +b.dataset.period; resetGen(); render(); });
  view.querySelectorAll('[data-step]').forEach((b) => b.onclick = () => { haptic('medium'); cState.n = Math.min(10, Math.max(2, cState.n + +b.dataset.step)); resetGen(); render(); });
  const tr = $('#tRange');
  let lastNotch = Math.round(sliderToOdds(+tr.value) * 2);
  // un « clic » à chaque palier de 0,5 de cote, comme une molette
  tr.oninput = () => { const o = sliderToOdds(+tr.value); $('#tVal').textContent = odd(o); const n = Math.round(o * 2); if (n !== lastNotch) { lastNotch = n; haptic('tick'); } };
  tr.onchange = () => { cState.target = sliderToOdds(+tr.value); resetGen(); render(); };
  $('#withBoring').onchange = (e) => { allowBoring = e.target.checked; try { localStorage.setItem('parisClassiques', allowBoring ? '1' : '0'); } catch (x) {} resetGen(); render(); };
  $('#withPlayers').onchange = (e) => { cState.players = e.target.checked; try { localStorage.setItem('combiJoueurs', cState.players ? '1' : '0'); } catch (x) {} resetGen(); render(); };
  $('#reroll')?.addEventListener('click', () => { haptic('medium'); for (const l of cState.last?.legs || []) cState.seen.add(l.id); cState.seed++; render(); });
  view.querySelectorAll('[data-addall]').forEach((b) => b.onclick = () => { const ids = b.dataset.addall.split(','); ids.forEach((id) => addLeg(id, true)); toast(`${ids.length} paris ajoutés à ton combiné`); render(); });
  view.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { haptic('warning'); my = my.filter((l) => l.id !== b.dataset.del); saveMy(); render(); });
  view.querySelectorAll('[data-odds]').forEach((inp) => inp.onchange = () => { const l = my.find((x) => x.id === inp.dataset.odds); const v = parseFloat(String(inp.value).replace(',', '.')); if (l && v > 1) { l.odds = v; l.est = false; saveMy(); render(); } });
  $('#mise')?.addEventListener('change', (e) => { cState.mise = Math.max(0, parseFloat(e.target.value) || 0); render(); });
  $('#clearMy')?.addEventListener('click', () => { haptic('warning'); my = []; saveMy(); render(); });
  $('#saveMy')?.addEventListener('click', () => BETS.fromCombo(myLegs, cState.mise));
}

// ---------- onglet Joueurs ----------
const oddCell = (p) => (p.o ? `<span class="o ${p.value ? 'val' : ''}" title="Cote buteur France estimée (d'après Bet365)">${p.value ? '◆ ' : ''}${odd(p.o)}</span>` : '<span class="o">–</span>');
const fjState = { stat: 'pd', day: null, game: 'all', serie: 'all', q: '', max: 40, sort: 'serie', comp: 'all' };
const FJ_STATS = { pg: { k: 'g', t: 'Scorer', name: 'Buteur', icon: '⚽', verb: 'a marqué' }, pa: { k: 'a', t: 'Assist', name: 'Passeur', icon: '🅰️', verb: 'a fait une passe décisive' }, pd: { k: 'd', t: 'Decisive', name: 'Décisif', icon: '⭐', verb: 'a marqué ou fait une passe' } };
function renderJoueurs() {
  const allPre = M.matches.filter((m) => isPre(m)).sort((a, b) => a.date.localeCompare(b.date));
  const today = dayKey(new Date()), tomorrow = dayKey(new Date(Date.now() + 864e5));
  const days = [...new Set(allPre.map((m) => dayKey(m.date)))].sort();
  if (!fjState.day || (fjState.day !== 'all' && !days.includes(fjState.day))) { fjState.day = days[0] || null; fjState.game = 'all'; }
  const dayName = (k) => (k === today ? 'Aujourd’hui' : k === tomorrow ? 'Demain' : fDayShort.format(new Date(k + 'T12:00:00Z')));
  const dayGames = fjState.day === 'all' ? allPre : allPre.filter((m) => dayKey(m.date) === fjState.day);
  const comps = [...new Set(dayGames.map((m) => m.slug))];
  if (fjState.comp !== 'all' && !comps.includes(fjState.comp)) fjState.comp = 'all';
  const games = fjState.comp === 'all' ? dayGames : dayGames.filter((m) => m.slug === fjState.comp);
  if (fjState.game !== 'all' && !games.some((m) => m.id === fjState.game)) fjState.game = 'all';
  const S = FJ_STATS[fjState.stat];
  const hitsOf = (r) => (r.h10 ? r.h10[S.k] : 0);
  let rows = [];
  for (const m of games) for (const side of ['h', 'a']) for (const p of m.players[side]) {
    if (p.status === 'absent' || !p.l10?.length) continue;
    rows.push({ ...p, match: m, team: m[side], opp: m[side === 'h' ? 'a' : 'h'] });
  }
  if (fjState.game !== 'all') rows = rows.filter((r) => r.match.id === fjState.game);
  const minH = { all: 1, 3: 3, 5: 5 }[fjState.serie] || 1;
  rows = rows.filter((r) => hitsOf(r) >= minH && r[fjState.stat] >= 0.12);
  const qn = (x) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (fjState.q) rows = rows.filter((r) => qn(r.name).includes(qn(fjState.q)));
  // 🔥 plus grosse série d'abord (à série égale : le match le plus tôt), ou 🕐 par heure de match
  if (fjState.sort === 'serie') rows.sort((a, b) => hitsOf(b) - hitsOf(a) || a.match.date.localeCompare(b.match.date) || b[fjState.stat] - a[fjState.stat]);
  else rows.sort((a, b) => a.match.date.localeCompare(b.match.date) || a.match.id.localeCompare(b.match.id) || hitsOf(b) - hitsOf(a) || b[fjState.stat] - a[fjState.stat]);
  const byTime = fjState.sort !== 'serie';
  // les 10 derniers matchs : une case par match, ⚽ = but, 🅰️ = passe (le plus récent à droite)
  const cells = (r) => '<div class="fj-l10" title="10 derniers matchs avec son club (le plus récent à droite)">' + r.l10.map((x) => {
    const ok = S.k === 'g' ? x.g : S.k === 'a' ? x.a : x.g || x.a;
    const txt = (x.g ? '⚽'.repeat(Math.min(x.g, 3)) : '') + (x.a ? (x.g ? '<br>' : '') + '🅰️'.repeat(Math.min(x.a, 2)) : '') || '·';
    return '<i class="' + (ok ? 'ok' : '') + '" title="' + esc(x.opp) + ' · ' + x.d + '">' + txt + '<small>' + esc((x.opp || '').slice(0, 3).toUpperCase()) + '</small></i>';
  }).join('') + '</div>';
  const card = (r) => {
    const leg = legFor(r.match, S.t, r.id);
    const h = r.h10, st = r.status === 'titulaire' ? '<span class="tag win">Titulaire</span>' : r.status === 'remplaçant' ? '<span class="tag">Remplaçant</span>' : r.status === 'incertain' ? '<span class="tag big" title="' + esc(r.absInfo || '') + '">Incertain</span>' : '';
    return '<div class="card prop-card">'
      + '<div class="pc-head mc" data-id="' + r.match.id + '"><div style="min-width:0"><b>' + esc(r.name) + '</b> ' + st + '<small>' + img(r.team.logo, 'logo', 'width:14px;height:14px;vertical-align:-2px') + ' ' + esc(r.team.short) + ' vs ' + esc(r.opp.short) + ' · ' + esc(comp(r.match.slug).short) + ' · ' + fDayShort.format(new Date(r.match.date)) + ' ' + fTime.format(new Date(r.match.date)) + '</small></div></div>'
      + '<div class="pc-bet"><div><div class="pr-k">' + S.icon + ' ' + S.name + '</div><b class="pc-label">' + esc(r.name.split(' ').slice(-1)[0]) + ' ' + ({ pg: 'buteur', pa: 'passeur décisif', pd: 'décisif' })[fjState.stat] + '</b><div class="small muted">Saison : ' + r.g + ' but' + (r.g > 1 ? 's' : '') + ', ' + r.a + ' passe' + (r.a > 1 ? 's' : '') + ' en ' + (r.m ?? '?') + ' matchs</div></div>'
      + '<div class="pc-right"><b class="sure-p">' + pctN(r[fjState.stat]) + ' %</b>' + (leg ? '<span class="solid-odd">' + odd(leg.odds) + (leg.est ? '≈' : '') + '</span><button class="add" data-add="' + esc(leg.id) + '">+</button>' : '') + '</div></div>'
      + '<div class="pr-row"><span class="pr-k">10 derniers matchs</span><span><b>' + hitsOf(r) + '/' + h.n + '</b> ' + S.verb + '</span></div>' + cells(r)
      + '<div class="pr-row"><span class="pr-k">Détail</span><span class="muted">' + r.l10.reduce((t, x) => t + x.g, 0) + ' buts · ' + r.l10.reduce((t, x) => t + x.a, 0) + ' passes · décisif ' + h.d + '/' + h.n + '</span></div></div>';
  };
  view.innerHTML = '<h2>⚽ Joueurs décisifs</h2>'
    + '<div class="segmented serie-seg">' + Object.entries(FJ_STATS).map(([k, x]) => '<button class="' + (fjState.stat === k ? 'active' : '') + '" data-fjstat="' + k + '">' + x.icon + ' ' + x.name + '</button>').join('') + '</div>'
    + '<p class="note">Chaque case = un des 10 derniers matchs du joueur avec son club (championnat et coupes d’Europe), le plus récent à droite. Case verte = ' + ({ pg: 'il a marqué', pa: 'il a fait une passe décisive', pd: 'il a marqué ou fait une passe' })[fjState.stat] + '.</p>'
    + '<div class="odds-bands"><span class="pr-k">Série</span><div class="segmented">' + [['all', 'Tous'], ['3', '3/10 et +'], ['5', '5/10 et +']].map(([k, l]) => '<button class="' + (fjState.serie === k ? 'active' : '') + '" data-fjserie="' + k + '">' + l + '</button>').join('') + '</div></div>'
    + '<div class="odds-bands"><span class="pr-k">Trier</span><div class="segmented">' + [['serie', '🔥 Plus grosse série'], ['heure', '🕐 Heure du match']].map(([k, l]) => '<button class="' + (fjState.sort === k ? 'active' : '') + '" data-fjsort="' + k + '">' + l + '</button>').join('') + '</div></div>'
    + '<div class="p-tools"><input id="fjSearch" type="search" placeholder="🔍 Chercher un joueur" value="' + esc(fjState.q) + '"></div>'
    + '<div class="night-scroll"><button class="' + (fjState.day === 'all' ? 'active' : '') + '" data-fjday="all"><b>Tous les jours</b><small>' + allPre.length + ' matchs</small></button>' + days.map((k) => '<button class="' + (k === fjState.day ? 'active' : '') + '" data-fjday="' + k + '"><b>' + dayName(k) + '</b><small>' + allPre.filter((m) => dayKey(m.date) === k).length + ' matchs</small></button>').join('') + '</div>'
    + '<div class="chips game-chips"><button class="chip ' + (fjState.comp === 'all' ? 'active' : '') + '" data-fjcomp="all">Tous les championnats</button>' + comps.map((c) => '<button class="chip ' + (fjState.comp === c ? 'active' : '') + '" data-fjcomp="' + c + '">' + img(comp(c).logo) + esc(comp(c).name) + '</button>').join('') + '</div>'
    + (fjState.day === 'all' ? '' : '<div class="chips game-chips"><button class="chip ' + (fjState.game === 'all' ? 'active' : '') + '" data-fjgame="all">Tous les matchs</button>' + games.map((m) => '<button class="chip ' + (fjState.game === m.id ? 'active' : '') + '" data-fjgame="' + m.id + '">' + img(m.h.logo) + esc(m.h.short) + ' - ' + img(m.a.logo) + esc(m.a.short) + ' · ' + fTime.format(new Date(m.date)) + '</button>').join('') + '</div>')
    + (rows.length ? rows.slice(0, fjState.max).map((r, i, a) => (byTime && (i === 0 || a[i - 1].match.id !== r.match.id) ? '<div class="day-head p-match">' + img(r.match.h.logo, 'logo', 'width:20px;height:20px') + esc(r.match.h.short) + ' - ' + img(r.match.a.logo, 'logo', 'width:20px;height:20px') + esc(r.match.a.short) + ' <span class="small muted">' + esc(comp(r.match.slug).short) + ' · ' + fTime.format(new Date(r.match.date)) + '</span></div>' : '') + card(r)).join('') + (rows.length > fjState.max ? '<button class="btn-sm ghost more-btn" id="fjMore">Voir plus (' + (rows.length - fjState.max) + ')</button>' : '') : '<div class="card empty">Aucun joueur pour ce choix.</div>')
    + '<p class="note">Cote buteur = estimation France (≈ Betclic) d’après Bet365. Cotes passeur et décisif ≈ estimées avec la marge habituelle des books français sur ces paris (plus forte qu’au buteur) : ESPN ne les donne pas.</p>';
  view.querySelectorAll('[data-fjstat]').forEach((b) => b.onclick = () => { fjState.stat = b.dataset.fjstat; fjState.max = 40; haptic('tick'); render(); });
  view.querySelectorAll('[data-fjserie]').forEach((b) => b.onclick = () => { fjState.serie = b.dataset.fjserie; fjState.max = 40; haptic('tick'); render(); });
  view.querySelectorAll('[data-fjsort]').forEach((b) => b.onclick = () => { fjState.sort = b.dataset.fjsort; fjState.max = 40; haptic('tick'); render(); });
  view.querySelectorAll('[data-fjcomp]').forEach((b) => b.onclick = () => { fjState.comp = b.dataset.fjcomp; fjState.game = 'all'; fjState.max = 40; haptic('tick'); render(); });
  view.querySelectorAll('[data-fjday]').forEach((b) => b.onclick = () => { fjState.day = b.dataset.fjday; fjState.game = 'all'; fjState.max = 40; haptic('tick'); render(); });
  view.querySelectorAll('[data-fjgame]').forEach((b) => b.onclick = () => { fjState.game = b.dataset.fjgame; fjState.max = 40; haptic('tick'); render(); });
  const se = $('#fjSearch'); let tmo; se.oninput = () => { clearTimeout(tmo); tmo = setTimeout(() => { fjState.q = se.value.trim(); fjState.max = 40; render(); const n = $('#fjSearch'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250); };
  $('#fjMore')?.addEventListener('click', () => { fjState.max += 40; render(); });
}

// ---------- onglet Classements (+ buteurs / passeurs) ----------
function renderClassements() {
  const tables = S.tables.filter((t) => t.groups.some((g) => g.rows.length));
  if (!tables.length) { view.innerHTML = '<div class="card empty">Classements indisponibles.</div>'; return; }
  if (!state.standing || !tables.find((t) => t.slug === state.standing)) state.standing = tables[0].slug;
  const t = tables.find((x) => x.slug === state.standing);
  const sc = (S.scorers || []).find((x) => x.slug === state.standing);
  const seg = (k, l) => `<button class="${state.stView === k ? 'active' : ''}" data-view="${k}">${l}</button>`;
  let body = '';
  if (state.stView === 'table') {
    body = t.groups.map((g) => `${t.groups.length > 1 ? `<h3>${esc(g.name)}</h3>` : ''}<div class="card table-wrap"><table>
      <thead><tr><th class="zone"></th><th>#</th><th class="l">Équipe</th><th>Pts</th><th>J</th><th>G</th><th>N</th><th>P</th><th>Diff</th></tr></thead>
      <tbody>${g.rows.map((r) => `<tr title="${esc(r.note)}"><td class="zone" style="background:${r.color ? '#' + r.color.replace('#', '') : 'transparent'}"></td><td><span class="pos">${r.rank ?? ''}</span></td>
        <td class="l"><div class="team">${img(r.logo)}<span>${esc(r.short || r.name)}</span></div></td>
        <td><b>${r.pts ?? ''}</b></td><td>${r.pj ?? ''}</td><td>${r.g ?? ''}</td><td>${r.n ?? ''}</td><td>${r.p ?? ''}</td><td class="${r.diff > 0 ? 'up' : r.diff < 0 ? 'down' : ''}">${r.diff > 0 ? '+' : ''}${r.diff ?? ''}</td></tr>`).join('')}</tbody>
    </table></div>`).join('') +
      [...new Set(t.groups.flatMap((g) => g.rows.filter((r) => r.note).map((r) => `${r.color}|${r.note}`)))].map((x) => { const [c, n] = x.split('|'); return `<div class="note"><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:#${c.replace('#', '')}"></span> ${esc(n)}</div>`; }).join('');
  } else {
    const list = sc ? (state.stView === 'goals' ? sc.goals : sc.assists) : [];
    const unit = state.stView === 'goals' ? 'but' : 'passe';
    body = `<div class="card" style="overflow:hidden">${list.length ? list.map((p, i) => `<div class="rank-row"><span class="pos">${i + 1}</span>
      <div class="who"><b>${esc(p.name)}</b><small>${img(p.logo, '')}${esc(p.team)}${p.m ? ` · ${p.m} m. · ${(p.v / p.m).toFixed(2).replace('.', ',')}/match` : ''}</small></div>
      <span></span><span class="big">${p.v}</span></div>`).join('') : `<div class="empty">Pas de classement des ${unit}s pour cette compétition.</div>`}</div>`;
  }
  view.innerHTML = `
    <h2>🏆 Classements</h2>
    <div class="filters"><div class="chips">${tables.map((x) => `<button class="chip ${x.slug === state.standing ? 'active' : ''}" data-st="${x.slug}">${img(comp(x.slug).logo, '')}${esc(comp(x.slug).name)}</button>`).join('')}</div></div>
    <div class="filters"><div class="segmented">${seg('table', 'Classement')}${seg('goals', 'Buteurs')}${seg('assists', 'Passeurs')}</div></div>
    ${body}`;
  view.querySelectorAll('[data-st]').forEach((b) => b.onclick = () => { state.standing = b.dataset.st; render(); });
  view.querySelectorAll('[data-view]').forEach((b) => b.onclick = () => { state.stView = b.dataset.view; render(); });
}

// ---------- onglet Performance ----------
function isoWeek(d) {
  const x = noon(dayKey(d)); const day = (x.getUTCDay() + 6) % 7; x.setUTCDate(x.getUTCDate() - day + 3);
  const y = x.getUTCFullYear(), j4 = new Date(Date.UTC(y, 0, 4));
  return `${y}-S${String(1 + Math.round(((x - j4) / 864e5 - 3 + ((j4.getUTCDay() + 6) % 7)) / 7)).padStart(2, '0')}`;
}
function renderPerf() {
  const done = Object.values(HIST).filter((h) => h.result && !h.result.void);
  const picks = done.flatMap((h) => h.picks.filter((p) => p.win != null).map((p) => ({ ...p, h })));
  const pending = Object.values(HIST).filter((h) => !h.result).length;
  if (!picks.length) {
    view.innerHTML = `<h2>📈 Performance</h2>${comboPerfHtml()}${tuneHtml()}<div class="card pad empty"><div style="font-size:36px">⏳</div><b>Le suivi démarre</b><br>Pas encore de match terminé avec un prono enregistré avant le coup d'envoi.<br>${pending} pronos attendent leur résultat.</div>`;
    return;
  }
  const agg = (arr) => { const n = arr.length, w = arr.filter((p) => p.win).length; return { n, w, r: n ? w / n : 0 }; };
  const profit = (arr) => { const a = arr.filter((p) => p.odds && !p.est); const s = a.reduce((t, p) => t + (p.win ? p.odds - 1 : -1), 0); return { n: a.length, s, roi: a.length ? s / a.length : 0 }; };
  const all = agg(picks), main = agg(picks.filter((p) => p.type === '1N2'));
  const pr = profit(picks.filter((p) => p.type === '1N2' || p.type === 'Value'));
  const rowsBy = (keyFn, labelFn, sortFn) => {
    const g = new Map(); for (const p of picks) { const k = keyFn(p); if (!g.has(k)) g.set(k, []); g.get(k).push(p); }
    return [...g.entries()].sort(sortFn || ((a, b) => b[1].length - a[1].length)).map(([k, arr]) => { const a = agg(arr), pf = profit(arr); return `<tr><td class="l">${labelFn(k)}</td><td>${a.n}</td><td>${a.w}</td><td><span class="rate">${pct(a.r)}</span></td><td><div class="meter"><i style="width:${a.r * 100}%"></i></div></td><td class="${pf.s >= 0 ? 'up' : 'down'}">${pf.n ? (pf.s >= 0 ? '+' : '') + pf.s.toFixed(1) : '–'}</td></tr>`; }).join('');
  };
  const table = (title, body, first = '') => `<h3>${title}</h3><div class="card table-wrap"><table><thead><tr><th class="l">${first}</th><th>Pronos</th><th>Gagnés</th><th>Réussite</th><th></th><th title="Gains fictifs : 1 unité misée par prono avec une vraie cote">Gains</th></tr></thead><tbody>${body}</tbody></table></div>`;
  const monthName = fmt({ month: 'long', year: 'numeric' });
  const kpi = (v, l, p) => `<div class="card kpi">${p != null ? `<div class="ring" style="--p:${pctN(p)}"><span>${pctN(p)}%</span></div>` : ''}<div><div class="v">${v}</div><div class="l">${l}</div></div></div>`;
  view.innerHTML = `
    <h2>📈 Performance</h2>
    <div class="kpis">
      ${kpi(`${all.w}/${all.n}`, 'Réussite générale', all.r)}
      ${kpi(`${main.w}/${main.n}`, 'Résultat 1N2', main.r)}
      ${kpi(`<span class="${pr.s >= 0 ? 'up' : 'down'}">${pr.s >= 0 ? '+' : ''}${pr.s.toFixed(1)} u</span>`, `Gains fictifs · ROI ${pr.roi >= 0 ? '+' : ''}${(pr.roi * 100).toFixed(1)} %`)}
      ${kpi(done.length, `Matchs suivis · ${pending} en attente`)}
    </div>
    ${comboPerfHtml()}${tuneHtml()}
    ${table('Par type de prono', rowsBy((p) => p.type, (k) => TYPE_NAMES[k] || k), 'Type')}
    ${table('Par niveau de confiance', rowsBy((p) => p.stars, (k) => conf(+k), (a, b) => b[0] - a[0]), 'Confiance')}
    ${table('Par compétition', rowsBy((p) => p.h.slug, (k) => esc(comp(k).name)), 'Compétition')}
    ${table('Par semaine', rowsBy((p) => isoWeek(p.h.date), (k) => k.replace('-S', ' · semaine '), (a, b) => b[0].localeCompare(a[0])), 'Semaine')}
    ${table('Par mois', rowsBy((p) => dayKey(p.h.date).slice(0, 7), (k) => monthName.format(new Date(k + '-15T12:00:00Z')), (a, b) => b[0].localeCompare(a[0])), 'Mois')}
    <p class="note">Seuls les pronos enregistrés avant le coup d'envoi comptent. Matchs avec prolongation exclus. Gains fictifs : 1 unité par prono ayant une vraie cote.</p>`;
}

// ---------- fiche match ----------
function openMatch(id) {
  const m = M.matches.find((x) => x.id === id); if (!m) return;
  // match en cours ou terminé : on ouvre directement le fil du match
  let sub = m.state === 'pre' ? 'pronos' : 'direct';
  const body = $('#modalBody');
  modalId = id;
  modalDraw = () => {
    const cur = M.matches.find((x) => x.id === id);
    const tabs = [...(cur.state !== 'pre' ? [['direct', cur.state === 'in' ? '● Direct' : 'Résumé']] : []), ['pronos', 'Pronos'], ['fiche', 'Stats'], ['compos', 'Compos'], ['joueurs', 'Joueurs']];
    body.innerHTML = `
      <div class="fiche-head">
        <div class="comp">${img(comp(cur.slug).logo, '')} ${esc(comp(cur.slug).name)} · ${fDay.format(new Date(cur.date))}</div>
        <div class="head-fav">${favBtn(cur.id)}</div>
        <div class="fiche-teams"><div class="t"><span class="crest">${img(cur.h.logo, '')}</span>${esc(cur.h.short)}</div><div class="mid">${bigScore(cur)}</div><div class="t"><span class="crest">${img(cur.a.logo, '')}</span>${esc(cur.a.short)}</div></div>
        ${cur._live?.scorers ? `<div class="head-goals"><div>${cur._live.scorers.h.map(esc).join('<br>')}</div><div>${cur._live.scorers.a.map(esc).join('<br>')}</div></div>` : ''}
      </div>
      <div class="fiche-body">
        <div class="subtabs">${tabs.map(([k, l]) => `<button data-sub="${k}" class="${k === sub ? 'active' : ''}">${l}</button>`).join('')}</div>
        <div>${({ direct: ficheLive, pronos: fichePronos, fiche: ficheStats, compos: ficheCompos, joueurs: fichePlayers })[sub](cur)}</div>
      </div>`;
    body.querySelectorAll('[data-sub]').forEach((b) => b.onclick = () => { sub = b.dataset.sub; modalDraw(); });
    body.querySelectorAll('[data-fstab]').forEach((b) => b.onclick = () => { fsFicheTab = b.dataset.fstab; haptic('tick'); modalDraw(); });
    if (sub === 'compos') maybeFetchLineup(cur);
    if (sub === 'direct') fetchLive(cur);
  };
  modalDraw();
  const modal = $('#modal');
  modal.hidden = false; document.body.style.overflow = 'hidden';
  $('.sheet').scrollTop = 0; $('.sheet').style.transform = '';
  // bouton « retour » du téléphone : ferme la fiche au lieu de quitter l'appli
  try { history.pushState({ fiche: id }, ''); } catch (e) {}
}
function closeModal(fromHistory) {
  const modal = $('#modal'); if (modal.hidden) return;
  modal.hidden = true; document.body.style.overflow = ''; modalDraw = null; modalId = null;
  $('.sheet').style.transform = '';
  if (!fromHistory && history.state?.fiche) try { history.back(); } catch (e) {}
}
window.addEventListener('popstate', () => closeModal(true));

// ---------- Mes paris (suivi de bankroll, fichier bets.js) ----------
const BETS = createBets({
  $, view, esc, odd, toast, haptic, gradePick, PLAYER_TYPES, getM: () => M,
  openSheet: () => { modalDraw = null; modalId = 'paris'; $('#modal').hidden = false; document.body.style.overflow = 'hidden'; $('.sheet').scrollTop = 0; try { history.pushState({ fiche: 'paris' }, ''); } catch (e) {} },
  closeSheet: () => closeModal(),
  onChange: () => updateMyCount(),
  onSaved: () => { if (SPORT === 'bk') render(); else { updateMyCount(); toast('Retrouve-le dans l\'onglet Bankroll'); } },
});

// ---------- fermer la fiche en la glissant vers le bas (comme sur iPhone) ----------
// La fiche suit le doigt avec un peu de résistance. Un « clic » se fait sentir quand on a tiré assez loin :
// en lâchant, elle descend en douceur. Sinon, elle remonte avec un léger rebond.
const EASE_OUT = 'cubic-bezier(.32,.72,0,1)';   // courbe des fiches iOS
const SPRING = 'cubic-bezier(.34,1.45,.64,1)';   // petit rebond
function animateClose() {
  const sheet = $('.sheet'), modal = $('#modal');
  if (modal.hidden) return;
  haptic('light');
  sheet.style.transition = 'transform .42s ' + EASE_OUT;
  modal.style.transition = 'background-color .42s ' + EASE_OUT;
  sheet.style.transform = 'translateY(' + (sheet.offsetHeight + 40) + 'px)';
  modal.style.backgroundColor = 'rgba(2, 6, 23, 0)';
  setTimeout(() => { sheet.style.transition = ''; modal.style.transition = ''; modal.style.backgroundColor = ''; closeModal(); }, 400);
}
(() => {
  const sheet = $('.sheet'), modal = $('#modal'), grip = $('.sheet-grip');
  let y0 = null, x0 = 0, dy = 0, dragging = false, ready = false, samples = [];
  const threshold = () => Math.max(140, Math.min(260, sheet.offsetHeight * 0.26));
  // résistance : la fiche suit le doigt à 85 %, puis plus lourdement après le palier
  const follow = (d) => { const T = threshold(); return d <= T ? d * 0.85 : T * 0.85 + (d - T) * 0.5; };
  sheet.addEventListener('touchstart', (e) => {
    if (sheet.scrollTop > 0 || e.touches.length > 1) { y0 = null; return; }
    y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; dy = 0; dragging = false; ready = false; samples = [{ y: y0, t: performance.now() }];
  }, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    const y = e.touches[0].clientY; dy = y - y0;
    if (!dragging && Math.abs(e.touches[0].clientX - x0) > Math.abs(dy)) { y0 = null; return; } // geste horizontal : on laisse faire
    if (dy > 8 && sheet.scrollTop <= 0) {
      dragging = true; e.preventDefault();
      samples.push({ y, t: performance.now() }); if (samples.length > 6) samples.shift();
      const off = follow(dy);
      sheet.style.transition = 'none';
      sheet.style.transform = 'translateY(' + off + 'px)';
      modal.style.transition = 'none';
      modal.style.backgroundColor = 'rgba(2, 6, 23, ' + Math.max(0.08, 0.55 - off / 700).toFixed(3) + ')';
      const isReady = dy > threshold();
      if (isReady !== ready) { ready = isReady; haptic(ready ? 'medium' : 'tick'); sheet.classList.toggle('drag-ready', ready); }
    } else if (dy < 0 && !dragging) { y0 = null; }
  }, { passive: false });
  const end = () => {
    if (y0 == null || !dragging) { y0 = null; return; }
    const a = samples[0], b = samples[samples.length - 1];
    const v = (b.y - a.y) / Math.max(1, b.t - a.t); // vitesse en px/ms
    sheet.classList.remove('drag-ready');
    if (ready || (v > 1.1 && dy > 90)) animateClose();
    else {
      haptic('tick');
      sheet.style.transition = 'transform .5s ' + SPRING;
      modal.style.transition = 'background-color .35s ease';
      sheet.style.transform = '';
      modal.style.backgroundColor = '';
      setTimeout(() => { sheet.style.transition = ''; modal.style.transition = ''; }, 500);
    }
    y0 = null; dragging = false; ready = false;
  };
  sheet.addEventListener('touchend', end);
  sheet.addEventListener('touchcancel', end);
})();

// ---------- fil du match (temps forts + stats), lu en direct chez ESPN ----------
const EV = {
  goal: '⚽', 'goal---header': '⚽', 'goal---free-kick': '⚽', 'goal---volley': '⚽', 'penalty---scored': '⚽', 'own-goal': '⚽',
  'yellow-card': '🟨', 'red-card': '🟥', 'yellow-red-card': '🟥', substitution: '🔁', 'penalty---missed': '❌', 'penalty---saved': '🧤', halftime: '⏸️', 'end-regular-time': '🏁',
};
const EV_FR = { substitution: 'Remplacement', halftime: 'Mi-temps', 'end-regular-time': 'Fin du temps réglementaire', 'yellow-card': 'Carton jaune', 'red-card': 'Carton rouge', 'yellow-red-card': '2e jaune → rouge', 'own-goal': 'But contre son camp', 'penalty---scored': 'Penalty marqué', 'penalty---missed': 'Penalty manqué', 'penalty---saved': 'Penalty arrêté' };
const STATS_FR = [['possessionPct', 'Possession', '%'], ['totalShots', 'Tirs'], ['shotsOnTarget', 'Tirs cadrés'], ['wonCorners', 'Corners'], ['foulsCommitted', 'Fautes'], ['yellowCards', 'Cartons jaunes'], ['redCards', 'Cartons rouges'], ['offsides', 'Hors-jeu'], ['saves', 'Arrêts'], ['totalPasses', 'Passes'], ['passPct', 'Passes réussies', 'pct']];
async function fetchLive(m) {
  if (m._liveBusy || (m._live && Date.now() - m._live.ts < 25e3)) return;
  m._liveBusy = true;
  try {
    const s = await fetch(`${ESPN}/${m.slug}/summary?event=${m.id}`).then((r) => r.json());
    const events = (s.keyEvents || []).filter((k) => EV[k.type?.type] || /goal/.test(k.type?.type || '')).map((k) => ({
      type: k.type?.type, clock: k.clock?.displayValue || '', side: k.team?.id === m.h.id ? 'h' : k.team?.id === m.a.id ? 'a' : '',
      who: (k.participants || []).map((p) => p.athlete?.displayName).filter(Boolean), goal: !!k.scoringPlay || /goal|penalty---scored/.test(k.type?.type || ''),
    }));
    const stats = {};
    for (const t of s.boxscore?.teams || []) { const side = t.team?.id === m.h.id ? 'h' : 'a'; for (const x of t.statistics || []) (stats[x.name] ||= {})[side] = parseFloat(x.displayValue); }
    const scorers = { h: [], a: [] };
    for (const e of events) if (e.goal && e.side && e.who[0]) scorers[e.type === 'own-goal' ? (e.side === 'h' ? 'a' : 'h') : e.side].push(`${e.who[0]} ${e.clock}${e.type === 'own-goal' ? ' (csc)' : e.type === 'penalty---scored' ? ' (pen.)' : ''}`);
    m._live = { ts: Date.now(), events: events.reverse(), stats, scorers };
  } catch (e) { m._live = m._live || { ts: Date.now(), error: true, events: [], stats: {}, scorers: null }; }
  m._liveBusy = false;
  if (modalId === m.id && modalDraw) { const sh = $('.sheet'), top = sh.scrollTop; modalDraw(); sh.scrollTop = top; }
}
function ficheLive(m) {
  const L = m._live;
  if (!L) return '<div class="card pad empty"><div class="spinner"></div>Chargement du match…</div>';
  const statRow = ([k, label, unit]) => {
    const s = L.stats[k]; if (!s || (s.h == null && s.a == null)) return '';
    let h = s.h || 0, a = s.a || 0; if (unit === 'pct') { h = Math.round(h * 100); a = Math.round(a * 100); }
    const tot = h + a || 1, suf = unit ? ' %' : '';
    return `<div class="st-row"><div class="st-v ${h > a ? 'lead' : ''}">${h}${suf}</div><div class="st-mid"><div class="st-lab">${label}</div><div class="st-bar"><i style="width:${(h / tot) * 100}%"></i><i style="width:${(a / tot) * 100}%"></i></div></div><div class="st-v ${a > h ? 'lead' : ''}">${a}${suf}</div></div>`;
  };
  const evRow = (e) => {
    const icon = e.goal ? '⚽' : EV[e.type] || '•';
    const label = e.goal && e.type !== 'own-goal' ? `<b>${esc(e.who[0] || 'But')}</b>${e.who[1] ? ` <span class="muted small">passe : ${esc(e.who[1])}</span>` : ''}${e.type === 'penalty---scored' ? ' <span class="muted small">(penalty)</span>' : ''}` : e.type === 'substitution' && e.who.length >= 2 ? `<span class="up">↑ ${esc(e.who[0])}</span> <span class="down">↓ ${esc(e.who[1])}</span>` : `<b>${esc(e.who.join(', ') || EV_FR[e.type] || '')}</b>${e.who.length && EV_FR[e.type] && !e.goal ? ` <span class="muted small">${esc(EV_FR[e.type])}</span>` : e.goal && e.type !== 'goal' && EV_FR[e.type] ? ` <span class="muted small">${esc(EV_FR[e.type])}</span>` : ''}`;
    if (!e.side) return `<div class="ev-mid">${icon} ${label}${e.clock ? ` · ${esc(e.clock)}` : ''}</div>`;
    return `<div class="ev ${e.side} ${e.goal ? 'goal' : ''} ${e.type === 'substitution' ? 'sub' : ''}"><span class="ev-clock">${esc(e.clock)}</span><span class="ev-ico">${icon}</span><span class="ev-txt">${label}</span></div>`;
  };
  const statsHtml = STATS_FR.map(statRow).join('');
  return `${m.state === 'in' ? '<p class="note"><i class="dot-live"></i> Mis à jour automatiquement toutes les 30 secondes.</p>' : ''}
    <div class="card pad section"><h3 style="margin-top:0">Temps forts</h3>
      <div class="ev-head"><span>${img(m.h.logo, 'logo', 'width:18px;height:18px')} ${esc(m.h.short)}</span><span>${esc(m.a.short)} ${img(m.a.logo, 'logo', 'width:18px;height:18px')}</span></div>
      ${L.events.length ? `<div class="timeline">${L.events.map(evRow).join('')}</div>` : '<div class="empty" style="padding:16px">Pas encore de temps fort.</div>'}</div>
    ${statsHtml ? `<div class="card pad section"><h3 style="margin-top:0">Statistiques du match</h3>${statsHtml}</div>` : ''}`;
}

const mkRow = (label, p, o, extra = '', color = '') => `<div class="mk-row"><div class="lab"><span>${label}${extra}</span><div class="meter"><i style="width:${(p || 0) * 100}%;${color ? `background:${color}` : ''}"></i></div></div><span class="pct">${pct(p)}</span><span class="odd">${o ? odd(o) : ''}</span></div>`;
let fsFicheTab = 'res';
function fichePronos(m) {
  const p = m.pred, g = p.goals, done = m.completed && m.hs != null;
  const addBtn = (id) => (m.state === 'pre' ? '<button class="add" data-add="' + esc(id) + '" aria-label="Ajouter à mon combiné">+</button>' : '');
  const legOdds = (type, key) => { const l = legFor(m, type, key, true); return l?.odds ? odd(l.odds) + (l.est ? '≈' : '') : ''; };
  const ver = (type, key) => { if (!done) return ''; const w = gradePick({ type, key }, m.hs, m.as); return w == null ? '' : w ? '<span class="fs-v ok">✅ Validée</span>' : '<span class="fs-v ko">❌ Manquée</span>'; };
  const row = (label, sub, prob, type, key) => '<div class="fs-mrow"><div><b>' + label + '</b><small>' + sub + (type && prob >= 0.15 ? ' · cote ' + legOdds(type, key) : '') + '</small>' + (type ? ver(type, key) : '') + '</div><div class="fs-mrow-r"><b class="fs-pct ' + confLevel(prob)[1] + '">' + pctN(prob) + ' %</b>' + confTag(prob) + '</div>' + (type && prob >= 0.15 ? addBtn(m.id + '|' + type + '|' + key) : '') + '</div>';
  const mp = bestPick(m);
  const tabs = [['res', 'Résultat'], ['ou', 'Over / Under'], ['btts', 'Les 2 équipes marquent'], ['but', 'Buteurs']];
  let body = '';
  if (fsFicheTab === 'res') body = row('Victoire ' + esc(m.h.short), '1', p.p.h, '1N2', 'h') + row('Match nul', 'N', p.p.d, '1N2', 'd') + row('Victoire ' + esc(m.a.short), '2', p.p.a, '1N2', 'a')
    + row(esc(m.h.short) + ' ou nul', 'Double chance 1N', p.dc['1N'], 'DC', '1N') + row('Nul ou ' + esc(m.a.short), 'Double chance N2', p.dc['N2'], 'DC', 'N2');
  else if (fsFicheTab === 'ou') body = ['0.5', '1.5', '2.5', '3.5'].map((L) => { const l = L.replace('.', ','); return row('Plus de ' + l + ' buts', '+' + l + ' buts', g[L], 'Buts', 'o' + L) + row('Moins de ' + l + ' buts', '−' + l + ' buts', 1 - g[L], 'Buts', 'u' + L); }).join('')
    + '<p class="note">Buts attendus : ' + esc(m.h.short) + ' ' + String(p.xg[0]).replace('.', ',') + ' · ' + esc(m.a.short) + ' ' + String(p.xg[1]).replace('.', ',') + '. Scores probables : ' + p.scores.map((x) => x.s + ' (' + pct(x.p) + ')').join(', ') + '</p>';
  else if (fsFicheTab === 'btts') body = row('Oui', 'Les deux équipes marquent', p.btts, 'BTTS', 'yes') + row('Non', 'Au moins une équipe ne marque pas', 1 - p.btts, null, null);
  else {
    const pl = [...m.players.h.map((x) => ({ ...x, t: m.h })), ...m.players.a.map((x) => ({ ...x, t: m.a }))].filter((x) => x.status !== 'absent').sort((a, b) => b.pg - a.pg).slice(0, 10);
    body = pl.length ? pl.map((x) => '<div class="fs-mrow"><div><b>' + esc(x.name) + '</b><small>' + img(x.t.logo, 'logo', 'width:13px;height:13px;vertical-align:-2px') + ' ' + esc(x.t.short) + ' · ' + x.g + ' but' + (x.g > 1 ? 's' : '') + ' en ' + (x.m ?? '?') + ' matchs' + (x.o ? ' · cote ' + odd(x.o) : '') + '</small></div><div class="fs-mrow-r"><b class="fs-pct ' + confLevel(x.pg)[1] + '">' + pctN(x.pg) + ' %</b>' + confTag(x.pg) + '</div>' + addBtn(m.id + '|Scorer|' + x.id) + '</div>').join('') : '<div class="empty">Pas de données joueurs pour ce match.</div>';
  }
  const oddsNote = m.odds.src === 'Betclic' ? 'Cotes : <b>vraies cotes Betclic</b>, relevées ' + (m.odds.bcAt ? fDay.format(new Date(m.odds.bcAt)).toLowerCase() + ' à ' + fTime.format(new Date(m.odds.bcAt)) : 'ce matin') + '. Vérifie-les sur Betclic avant de jouer.' : 'Cotes ≈ : estimation France d’après ' + esc(m.odds.rawSrc || 'Bet365') + '.';
  return '<div class="card pad section fs-pre"><h3 style="margin:0 0 4px">Confiance d’avant-match</h3><p class="note" style="margin:0 0 8px">Estimations enregistrées avant le coup d’envoi. Vérification au score à 90 minutes.</p>'
    + (mp ? '<div class="fs-pre-pick"><b>' + esc(mp.label) + ' · ' + pctN(mp.p) + ' %</b>' + confTag(mp.p) + fsVerdict(m, mp) + '</div>' : '<span class="muted">Pas encore de prono.</span>') + '</div>'
    + '<div class="card pad section"><div class="segmented fs-ftabs">' + tabs.map(([k, l]) => '<button class="' + (fsFicheTab === k ? 'active' : '') + '" data-fstab="' + k + '">' + l + '</button>').join('') + '</div>' + body
    + '<p class="note">' + oddsNote + '</p></div>'
    + (m.why ? '<div class="card pad section why"><div class="eyebrow">💬 Pourquoi ce prono ' + info('modele') + '</div><p>' + esc(m.why) + '</p>'
      + (m.trends?.length ? '<div class="trends">' + m.trends.map((t) => '<div class="trend ' + t.kind + '"><span>' + (TREND_ICON[t.kind] || '📊') + '</span>' + esc(t.text) + '</div>').join('') + '</div>' : '') + '</div>' : '');
}
function formHtml(list) {
  if (!list?.length) return '<span class="muted small">Non disponible</span>';
  return `<div class="form">${list.slice(0, 5).map((e) => `<b class="${e.res}" title="${esc(e.ha === 'dom' ? 'vs' : '@')} ${esc(e.opp)} ${esc(e.score)} (${esc(e.comp)})">${{ W: 'V', D: 'N', L: 'D' }[e.res] || '?'}</b>`).join('')}</div>`;
}
function ficheStats(m) {
  const absBlock = absentsHtml(m);
  const s = m.stats;
  const rank = (id) => { const t = S.tables.find((x) => x.slug === m.slug); for (const g of t?.groups || []) { const r = g.rows.find((x) => x.id === id); if (r) return r; } return null; };
  const rh = rank(m.h.id), ra = rank(m.a.id);
  const avg = (a, b) => (b ? (a / b).toFixed(2).replace('.', ',') : '–');
  return absBlock + `
    <div class="card pad section"><h3 style="margin-top:0">Forme (5 derniers matchs)</h3>
      <div class="row-between" style="margin:8px 0"><span style="display:flex;gap:8px;align-items:center;font-weight:600">${img(m.h.logo, 'logo', 'width:20px;height:20px')}${esc(m.h.short)}</span>${formHtml(m.form.h)}</div>
      <div class="row-between" style="margin:8px 0"><span style="display:flex;gap:8px;align-items:center;font-weight:600">${img(m.a.logo, 'logo', 'width:20px;height:20px')}${esc(m.a.short)}</span>${formHtml(m.form.a)}</div>
    </div>
    <div class="card section table-wrap"><table><thead><tr><th class="l">Dans la compétition</th><th>${esc(m.h.short)}</th><th>${esc(m.a.short)}</th></tr></thead><tbody>
        ${rh || ra ? `<tr><td class="l">Classement</td><td>${rh ? rh.rank + 'e · ' + rh.pts + ' pts' : '–'}</td><td>${ra ? ra.rank + 'e · ' + ra.pts + ' pts' : '–'}</td></tr>` : ''}
        <tr><td class="l">Matchs joués</td><td>${s.h?.m ?? '–'}</td><td>${s.a?.m ?? '–'}</td></tr>
        <tr><td class="l">Buts marqués / match</td><td>${avg(s.h?.gf, s.h?.m)}</td><td>${avg(s.a?.gf, s.a?.m)}</td></tr>
        <tr><td class="l">Buts encaissés / match</td><td>${avg(s.h?.ga, s.h?.m)}</td><td>${avg(s.a?.ga, s.a?.m)}</td></tr>
        <tr><td class="l">Domicile (marqués / encaissés)</td><td>${avg(s.h?.hgf, s.h?.hm)} / ${avg(s.h?.hga, s.h?.hm)}</td><td>${avg(s.a?.hgf, s.a?.hm)} / ${avg(s.a?.hga, s.a?.hm)}</td></tr>
        <tr><td class="l">Extérieur (marqués / encaissés)</td><td>${avg(s.h?.agf, s.h?.am)} / ${avg(s.h?.aga, s.h?.am)}</td><td>${avg(s.a?.agf, s.a?.am)} / ${avg(s.a?.aga, s.a?.am)}</td></tr>
        <tr><td class="l">Force (note Elo)</td><td><b>${m.pred.elo[0]}</b></td><td><b>${m.pred.elo[1]}</b></td></tr>
    </tbody></table></div>
    <div class="card pad section"><h3 style="margin-top:0">Confrontations directes</h3>
      ${m.h2h.length ? m.h2h.map((r) => `<div class="row-between" style="padding:6px 0;border-bottom:1px solid var(--line)"><span class="small muted">${fShort.format(new Date(r.d))} · ${esc(r.comp)}</span><span>${esc(r.h)} <b>${r.hs} - ${r.as}</b> ${esc(r.a)}</span></div>`).join('') : '<span class="muted small">Aucune confrontation depuis janvier 2025.</span>'}
    </div>`;
}

// Compos : lues en direct chez ESPN si elles ne sont pas encore dans les données du site.
async function maybeFetchLineup(m, noRedraw) {
  if (m.lineup.h || m._lineupTried || Date.parse(m.date) - Date.now() > 100 * 60e3) return false;
  // nouvel essai possible 10 min plus tard si la compo n'était pas encore sortie
  m._lineupTried = true; setTimeout(() => { if (!m.lineup.h) m._lineupTried = false; }, 10 * 60e3);
  try {
    const s = await fetch(`${ESPN}/${m.slug}/summary?event=${m.id}`).then((r) => r.json());
    for (const r of s.rosters || []) {
      const tid = r.team?.id; if (!tid || !r.roster?.length) continue;
      const side = tid === m.h.id ? 'h' : tid === m.a.id ? 'a' : null; if (!side) continue;
      m.lineup[side] = {
        formation: r.formation || '',
        xi: r.roster.filter((p) => p.starter).map((p) => ({ id: p.athlete?.id, name: p.athlete?.displayName, pos: p.position?.abbreviation, n: p.jersey })),
        subs: r.roster.filter((p) => !p.starter).map((p) => ({ id: p.athlete?.id, name: p.athlete?.displayName })),
      };
      const xi = m.lineup[side].xi.map((p) => p.id), subs = m.lineup[side].subs.map((p) => p.id);
      for (const p of m.players[side]) {
        const before = p.status;
        p.status = xi.includes(p.id) ? 'titulaire' : subs.includes(p.id) ? 'remplaçant' : 'absent';
        // même règle que le serveur : remplaçant ≈ 30 % du temps de jeu, absent = 0
        const f = p.status === 'remplaçant' ? 0.3 : p.status === 'absent' ? 0 : 1;
        if (before !== p.status && f < 1) for (const k of ['pg', 'pa', 'pd']) p[k] = Math.round((1 - Math.pow(1 - p[k], f)) * 1000) / 1000;
        if (p.status === 'absent' && !p.absInfo) p.absInfo = 'absent de la feuille de match';
      }
    }
  } catch (e) { /* pas de réseau : on garde le message */ }
  if (!noRedraw && modalId === m.id && modalDraw) modalDraw();
  return !!m.lineup.h;
}
// Onglet Combinés : va chercher les compos des matchs qui commencent bientôt, puis recalcule.
async function refreshSoonLineups() {
  const soon = M.matches.filter((m) => isPre(m) && !m.lineup.h && !m._lineupTried && Date.parse(m.date) - Date.now() < 100 * 60e3);
  if (!soon.length) return;
  const got = await Promise.all(soon.map((m) => maybeFetchLineup(m, true)));
  if (got.some(Boolean) && state.tab === 'combis') { resetGen(); render(); toast('Compos mises à jour'); }
}
function ficheCompos(m) {
  const side = (t, l) => l ? `<div class="card pad section"><div class="row-between"><b style="display:flex;gap:8px;align-items:center">${img(t.logo, 'logo', 'width:22px;height:22px')}${esc(t.short)}</b><span class="tag">${esc(l.formation)}</span></div>
    <div class="lineup" style="margin-top:10px">${l.xi.map((p) => `<div><span class="num">${esc(p.n || '')}</span>${esc(p.name)} <span class="muted small">${esc(p.pos || '')}</span></div>`).join('')}</div>
    ${l.subs.length ? `<p class="note">Remplaçants : ${l.subs.map((p) => esc(p.name)).join(', ')}</p>` : ''}</div>` : '';
  if (!m.lineup.h && !m.lineup.a) {
    const soon = Date.parse(m.date) - Date.now() < 100 * 60e3 && !m._lineupTried;
    return `<div class="card pad empty">${soon ? '<div class="spinner"></div>Recherche des compos…' : 'Les compos officielles sortent environ 1 h avant le coup d\'envoi.<br>Elles s\'afficheront ici dès leur publication.'}</div>`;
  }
  const absents = ['h', 'a'].flatMap((s) => m.players[s].filter((p) => p.status === 'absent').map((p) => ({ ...p, t: m[s] })));
  return side(m.h, m.lineup.h) + side(m.a, m.lineup.a) +
    `${absentsHtml(m)}<div class="card pad section"><h3 style="margin-top:0">Buteurs / passeurs absents de la feuille de match</h3>${absents.length ? absents.map((p) => `<div style="padding:3px 0">${esc(p.name)} <span class="muted small">(${esc(p.t.short)} · ${p.g} buts, ${p.a} passes)</span></div>`).join('') : '<span class="muted small">Aucun buteur ou passeur important absent de la feuille de match.</span>'}
    </div>`;
}
function fichePlayers(m) {
  const list = (t, arr) => `<div class="card section" style="overflow:hidden"><div class="list-head">${img(t.logo, '')}${esc(t.short)}</div>
    <div class="player headrow"><span>Joueur</span><span>But</span><span>Passe</span><span>Décisif</span><span>Cote</span></div>
    ${arr.length ? arr.slice(0, 8).map((p) => `<div class="player"><div class="pn"><b>${esc(p.name)}</b> ${p.status !== 'probable' ? `<span class="tag ${p.status === 'titulaire' ? 'win' : p.status === 'absent' ? 'lose' : ''}">${p.status}</span>` : ''}<small>${p.g} but${p.g > 1 ? 's' : ''} · ${p.a} passe${p.a > 1 ? 's' : ''} · ${p.m ?? '?'} matchs</small></div><span class="v">${pct(p.pg)}</span><span class="v">${pct(p.pa)}</span><span class="v">${pct(p.pd)}</span>${oddCell(p)}</div>`).join('') : '<div class="empty">Pas de données joueurs.</div>'}</div>`;
  const sc = m.scorers || [];
  const odds = sc.length ? `<div class="card pad section"><h3 style="margin-top:0">Cotes buteur</h3><p class="note" style="margin-top:0">Estimation France (≈ Betclic), d'après les cotes Bet365.</p>
    <div class="scorers"><span class="mk-head">Joueur</span><span class="mk-head" style="text-align:right">À tout moment</span><span class="mk-head" style="text-align:right">1er buteur</span><span class="mk-head" style="text-align:right">Chances</span>
    ${sc.map((s) => `<span>${esc(s.name)}</span><b style="text-align:right">${odd(s.o)}</b><span class="muted" style="text-align:right">${s.first ? odd(s.first) : '–'}</span><span class="muted" style="text-align:right">${pct(Math.min(0.95, 0.85 / (s.raw || s.o)))}</span>`).join('')}</div>
    <p class="note">Chances = ce que la cote représente, sans la marge du bookmaker (≈15 %).</p></div>` : '<p class="note">Pas encore de cotes buteur pour ce match.</p>';
  const pLegs = m.state === 'pre' ? playerLegs(m) : [];
  const adds = pLegs.length ? `<div class="card pad section"><div class="row-between"><div class="eyebrow">Ajouter un pari joueur à mon combiné</div></div>
    ${Object.entries(PLAYER_TYPES).map(([t, d]) => { const ls = pLegs.filter((l) => l.type === t).sort((a, b) => b.p - a.p); return ls.length ? `<h3>${d.name}</h3><div class="leg-grid">${ls.map((l) => `<button class="leg-btn" data-add="${esc(l.id)}"><span>${esc(l.label.replace(' ' + d.label, ''))} <span class="muted">${pct(l.p)}</span></span><b>${odd(l.odds)}${l.est ? '≈' : ''}</b></button>`).join('')}</div>` : ''; }).join('')}
    <p class="note">Cote buteur = estimation France d'après Bet365. Cotes passeur et décisif ≈ estimées : remplace-les par celles de Betclic dans Mon combiné.</p></div>` : '';
  return list(m.h, m.players.h) + list(m.a, m.players.a) + adds + odds;
}

// ---------- scores en direct ----------
let liveTimer = null;
const utcDay = (d) => new Date(d).toISOString().slice(0, 10).replace(/-/g, '');
function liveCandidates() {
  const now = Date.now();
  return M.matches.filter((m) => m.state === 'in' || (!m.completed && Date.parse(m.date) - now < 15 * 60e3 && now - Date.parse(m.date) < 4 * 3600e3));
}
async function liveTick() {
  clearTimeout(liveTimer);
  if (!M) return;
  if (document.hidden) { liveTimer = setTimeout(liveTick, 60e3); return; }
  const cands = liveCandidates();
  if (cands.length) {
    const keys = [...new Set(cands.map((m) => `${m.slug}|${utcDay(m.date)}`))];
    let changed = false;
    await Promise.all(keys.map(async (k) => {
      const [slug, d] = k.split('|');
      const j = await fetch(`${ESPN}/${slug}/scoreboard?dates=${d}`).then((r) => r.json()).catch(() => null);
      for (const e of j?.events || []) {
        const m = M.matches.find((x) => x.id === e.id); if (!m) continue;
        const c = e.competitions?.[0], st = e.status?.type || {};
        const h = c?.competitors?.find((x) => x.homeAway === 'home'), a = c?.competitors?.find((x) => x.homeAway === 'away');
        const hs = h?.score != null && h.score !== '' ? +h.score : m.hs, as = a?.score != null && a.score !== '' ? +a.score : m.as;
        const detail = st.state === 'in' ? (e.status?.displayClock && st.shortDetail !== 'HT' ? st.shortDetail : st.shortDetail || 'En direct') : st.shortDetail;
        if (m.state !== st.state || m.hs !== hs || m.as !== as || m.detail !== detail) {
          if ((m.hs !== hs || m.as !== as) && m.state === 'in') m._goal = Date.now();
          Object.assign(m, { state: st.state, completed: !!st.completed, hs, as, detail });
          changed = true;
        }
      }
    }));
    if (changed) softRender();
  }
  const nLive = M.matches.filter((m) => m.state === 'in').length;
  const badge = $('#liveBadge'); badge.hidden = !nLive; badge.querySelector('b').textContent = nLive;
  // fiche ouverte sur un match en cours : on rafraîchit aussi le fil du match
  if (modalId && modalDraw && M.matches.find((x) => x.id === modalId)?.state === 'in') modalDraw();
  liveTimer = setTimeout(liveTick, cands.length ? 30e3 : 5 * 60e3);
}
function softRender() {
  if (modalDraw) { const sh = $('.sheet'), top = sh.scrollTop; modalDraw(); sh.scrollTop = top; }
  if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'SELECT') return;
  if (SPORT !== 'bk' && ['matchs', 'combis'].includes(state.tab)) render();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (Date.now() - loadedAt > 10 * 60e3) load().catch(() => {}); else liveTick();
});

// =================== NBA ===================
// Données recalculées par GitHub (data/nba*.json) ; scores et feuilles de match en direct lus chez ESPN.
const NBA_API = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
let SPORT = 'foot';
try { const sp = localStorage.getItem('sport'); SPORT = sp === 'nba' || sp === 'bk' ? sp : 'foot'; } catch (e) {}
let NB = null, NBH = {}, NBC = {}, NBP = null, nbaStand = 'est';
async function loadNba() {
  const get = (f) => fetch(`data/${f}?v=${Math.floor(Date.now() / 6e4)}`).then((r) => r.json());
  const [a, b, c, d] = await Promise.all([get('nba.json'), get('nba-history.json').catch(() => ({})), get('nba-combos.json').catch(() => ({})), get('nba-params.json').catch(() => null)]);
  NB = a; NBH = b || {}; NBC = c || {}; NBP = d;
}
function setSport(s) {
  if (SPORT === s) return;
  SPORT = s; haptic('medium');
  try { localStorage.setItem('sport', s); } catch (e) {}
  document.body.dataset.sport = s;
  updateSportBar();
  if (s === 'nba' && !NB) { view.innerHTML = '<div class="skeleton"><i></i><i></i><i></i></div>'; loadNba().then(() => { render(); nbaLive(); }).catch((err) => { console.error('NBA', err); view.innerHTML = '<div class="card empty">Impossible de charger la NBA.</div>'; }); }
  else render();
  window.scrollTo({ top: 0 });
}
function updateSportBar() {
  const fm = document.getElementById('footModel'); if (fm) fm.textContent = SPORT === 'nba' ? 'Probabilités NBA : modèle Elo (forme, repos, blessés) mélangé aux cotes du bookmaker ; paris joueurs testés sur 2 saisons. Données ESPN.' : 'Probabilités calculées par un modèle statistique (Elo + loi de Poisson) mélangé aux cotes du marché. Données ESPN.';
  const sb = document.querySelector('#tabs [data-tab=semaine]'); if (sb) sb.style.display = SPORT === 'nba' ? 'none' : '';
  const pf = document.querySelector('#tabs [data-tab=perf] span'); if (pf) pf.textContent = SPORT === 'nba' ? 'Bilan' : 'Perf';
  document.querySelectorAll('#sportBar [data-sport]').forEach((b) => b.classList.toggle('active', b.dataset.sport === SPORT));
  const upd = SPORT === 'nba' && NB ? new Date(NB.updatedAt) : M ? new Date(M.updatedAt) : null;
  if (SPORT === 'bk') $('#updated').textContent = 'Suivi de tes paris';
  else if (upd) $('#updated').textContent = `${SPORT === 'nba' ? 'NBA' : 'Pronos'} mis à jour ${fDayShort.format(upd)} à ${fTime.format(upd)}`;
}

// ---------- outils ----------
const nightKeyNba = (d) => dayKey((typeof d === 'number' ? d : Date.parse(d)) - 10 * 3600e3); // un match à 2h du matin appartient à la soirée de la veille
const nightLabel = (k) => { const a = noon(k), b = noon(addDays(k, 1)); return `Nuit du ${fWd.format(a).replace('.', '')} ${a.getUTCDate()} au ${fWd.format(b).replace('.', '')} ${b.getUTCDate()}`; };
const nbaStars = (p) => (p >= 0.8 ? 5 : p >= 0.7 ? 4 : p >= 0.62 ? 3 : p >= 0.55 ? 2 : 1);
const STATUS_FR = { Out: 'Absent', Doubtful: 'Douteux', Questionable: 'Incertain', 'Day-To-Day': 'Incertain', Probable: 'Probable' };
const NBA_TYPES = { ML: 'Vainqueur', TOT: 'Total de points', PROP: 'Pari joueur' };
function nbaTime(g) {
  if (g.state === 'in') return `<span class="lv"><i class="dot-live"></i>${g.period ? 'QT' + g.period : ''} ${esc(g.clock || '')}</span>`;
  if (g.completed) return `<b>Fin</b><small>${fShort.format(new Date(g.date))}</small>`;
  return `<b>${fTime.format(new Date(g.date))}</b><small>${fWd.format(new Date(g.date)).replace('.', '')}</small>`;
}
const nbaVerdict = (g, type) => { const p = g.graded?.find((x) => x.type === type); return !p || p.win == null ? '' : p.win ? '<span class="tag win">✓ Gagné</span>' : '<span class="tag lose">✗ Perdu</span>'; };
const absCountNba = (g) => [...g.injuries.h, ...g.injuries.a].filter((i) => i.status === 'Out' && i.ppg >= 8).length;
// ---------- suivi en direct d'un pari (vainqueur / total) ----------
function nbaElapsed(g) {
  const per = g.period || 1, m = /(\d+):(\d+)/.exec(g.clock || ''), left = m ? +m[1] + m[2] / 60 : parseFloat(g.clock) / 60 || 0;
  return per <= 4 ? (per - 1) * 12 + (12 - left) : 48 + (per - 5) * 5 + (5 - left);
}
function nbaLiveStatus(g, type, key) {
  if (!g || g.state !== 'in' || g.hs == null) return null;
  if (type === 'ML') { const lead = g.hs > g.as ? 'h' : g.as > g.hs ? 'a' : null; return lead == null ? { ok: null, txt: 'égalité' } : { ok: lead === key, txt: lead === key ? 'devant de ' + Math.abs(g.hs - g.as) : 'derrière de ' + Math.abs(g.hs - g.as) }; }
  if (type === 'TOT') { const el = nbaElapsed(g); if (el < 4) return { ok: null, txt: 'trop tôt' }; const proj = Math.round((g.hs + g.as) * Math.max(48, el) / el), L = parseFloat(key.slice(1)); const ok = key[0] === 'o' ? proj > L : proj < L; return { ok, txt: 'rythme ≈ ' + proj + ' pts' }; }
  return null;
}
const liveTag = (st) => (!st ? '' : `<span class="tag ${st.ok === true ? 'win' : st.ok === false ? 'lose' : ''}">${st.ok === true ? '✓ ' : st.ok === false ? '✗ ' : '⏳ '}${esc(st.txt)}</span>`);
// ---------- alertes d'un match : star absente, dos-à-dos, écart de repos ----------
function nbaAlerts(g) {
  const out = [], r = g.pred?.rest || {};
  for (const s of ['h', 'a']) {
    const stars = (g.injuries?.[s] || []).filter((i) => i.status === 'Out' && i.ppg >= 15).sort((a, b) => b.ppg - a.ppg);
    if (stars.length) out.push({ cls: 'lose', t: `🚑 ${g[s].abbr} sans ${stars.slice(0, 2).map((i) => i.name.split(' ').slice(-1)[0]).join(' ni ')}` });
  }
  if (r.b2bH) out.push({ cls: 'big', t: `😴 ${g.h.abbr} 2e match en 2 soirs` });
  if (r.b2bA) out.push({ cls: 'big', t: `😴 ${g.a.abbr} 2e match en 2 soirs` });
  const d = (r.h ?? 0) - (r.a ?? 0);
  if (!r.b2bH && !r.b2bA && Math.abs(d) >= 2) out.push({ cls: '', t: `🔋 ${d > 0 ? g.h.abbr : g.a.abbr} +${Math.abs(d)} j de repos` });
  return out;
}
// carte compacte d'un match : une ligne équipes, une ligne prono, les alertes ; on touche pour le détail
function nbaCard(g) {
  const p = g.pred, mp = g.picks[0], score = g.state !== 'pre' && g.hs != null;
  const team = (s) => `<div class="nc-team ${g.completed && ((s === 'h' && g.hs < g.as) || (s === 'a' && g.as < g.hs)) ? 'lost' : ''}">${img(g[s].logo)}<b>${esc(g[s].abbr)}</b>${score ? `<span class="sc">${g[s === 'h' ? 'hs' : 'as']}</span>` : `<small>${pctN(s === 'h' ? p.pH : 1 - p.pH)} %</small>`}</div>`;
  const st = nbaLiveStatus(g, mp.type, mp.key);
  const alerts = g.state === 'pre' ? nbaAlerts(g) : [];
  return `<article class="card nc" data-nba="${g.id}">
    <div class="nc-row"><div class="nc-time">${nbaTime(g)}</div>${team('a')}<span class="nc-at">@</span>${team('h')}</div>
    <div class="nc-pick"><span class="pick-k">Prono</span><b>${esc(mp.label)}</b><span class="odd">${odd(mp.odds)}${mp.est ? '≈' : ''}</span>${conf(nbaStars(mp.p))}
      ${g.state === 'in' ? liveTag(st) : g.completed ? nbaVerdict(g, 'ML') : `<span class="tag">≈ ${Math.round(p.total)} pts</span>`}${g.cup ? '<span class="tag brand">🏆 Cup</span>' : ''}</div>
    ${alerts.length ? `<div class="nc-alerts">${alerts.map((a) => `<span class="tag ${a.cls}">${esc(a.t)}</span>`).join('')}</div>` : ''}
  </article>`;
}

// ---------- paris NBA à cote 1,20 – 1,80 : vainqueurs et joueurs d'abord ----------
function nbaLegs(g) {
  const legs = g.picks.filter((p) => p.type !== 'TOT').map((p) => ({ id: `nba|${g.id}|${p.type}|${p.key}`, kind: p.type, label: p.label, p: p.p, odds: p.odds, est: p.est }));
  for (const pp of [...g.props, ...(g.soir || [])]) { const id = `nba|${g.id}|PROP|${pp.pid}:${pp.stat}:${pp.line}`; if (!legs.some((l) => l.id === id)) legs.push({ id, kind: 'PROP', label: pp.label, p: pp.p, odds: pp.odds, est: true, head: pp.head }); }
  return legs.map((l) => ({ ...l, g, match: `${g.a.abbr} @ ${g.h.abbr}`, date: g.date }));
}
function nbaSolidHtml(max = 10) {
  const [, , lo, hi] = BANDS.find((b) => b[0] === solidBand) || BANDS[0];
  const bonus = (l) => (l.kind === 'ML' ? 0.08 : l.kind === 'PROP' ? 0.06 : -0.06);
  const all = NB.games.filter((g) => g.state === 'pre').flatMap((g) => nbaLegs(g).filter((l) => l.odds >= lo && l.odds <= hi && l.p >= 0.5).sort((a, b) => (b.p + bonus(b)) - (a.p + bonus(a))).slice(0, 2))
    .sort((a, b) => b.p - a.p);
  const n = {}; const CAP = { TOT: 2, ML: 5, PROP: 5 };
  const list = all.filter((l) => { n[l.kind] = (n[l.kind] || 0) + 1; return n[l.kind] <= CAP[l.kind]; }).slice(0, max);
  let html = '<h2>🎯 Paris NBA à cote 1,20 – 1,80 ' + info('solides') + '</h2><div class="segmented band-seg">' + BANDS.map((b) => '<button class="' + (b[0] === solidBand ? 'active' : '') + '" data-band="' + b[0] + '">' + b[1] + '</button>').join('') + '</div>';
  if (!list.length) return html + '<div class="card empty">Aucun pari dans cette fourchette pour le moment. Les cotes NBA arrivent le jour du match.</div>';
  return html + '<div class="card sure-list">' + list.map((l) => `<div class="mini solid" data-nba="${l.g.id}"><div class="t">${fTime.format(new Date(l.date))}<br><span class="small muted">${fWd.format(new Date(l.date)).replace('.', '')}</span></div>
    <div style="min-width:0"><div class="small muted" style="display:flex;gap:6px;align-items:center">${img(l.g.a.logo, 'logo', 'width:14px;height:14px')}${esc(l.match)}${img(l.g.h.logo, 'logo', 'width:14px;height:14px')}</div><b>${esc(l.label)}</b>
    <div class="solid-meta">${conf(nbaStars(l.p))}<span>10 € → <b>${(10 * l.odds).toFixed(2).replace('.', ',')} €</b></span><span class="muted">${NBA_TYPES[l.kind]}</span></div></div>
    <div style="text-align:right"><b class="sure-p">${pctN(l.p)} %</b><div class="solid-odd">${odd(l.odds)}${l.est ? '≈' : ''}</div><button class="add" data-add="${esc(l.id)}" style="margin-top:6px">+</button></div></div>`).join('') + '</div>';
}

// ---------- combiné NBA du jour ----------
function nbaComboHtml() {
  const keys = Object.keys(NBC).sort(); if (!keys.length) return '';
  const t = nightKeyNba(Date.now());
  const c = NBC[t] || NBC[keys.find((k) => k > t)];
  if (!c) { const last = NBC[keys[keys.length - 1]]; return `<div class="card pad empty">Pas de combiné du jour pour cette nuit (pas assez de paris sûrs).${last?.result ? ` Dernier : ${esc(nightLabel(last.night))}, ${last.result.win ? '✓ gagné' : '✗ perdu'}.` : ''}</div>`; }
  const status = c.result ? (c.result.win ? '<span class="tag win">✓ Combiné gagné</span>' : '<span class="tag lose">✗ Combiné perdu</span>') : '<span class="small muted">Le plus probable pour une cote ≈ 2. Figé au 1er match de la nuit.</span>';
  const legSt = (l) => l.win === true ? '<span class="tag win">✓</span>' : l.win === false ? '<span class="tag lose">✗</span>' : `<span class="o">${odd(l.odds)}${l.est ? '≈' : ''}</span>`;
  const ids = c.legs.map((l) => `nba|${l.gid}|${l.type}|${l.type === 'PROP' ? `${l.pid}:${l.stat}:${l.line}` : l.key}`).join(',');
  return `<div class="card combo daily"><div class="row-between"><div><div class="eyebrow">🏀 Combiné NBA · ${esc(nightLabel(c.night))} ${info('combine')}</div><div class="combo-total">${odd(c.odds)}</div></div>
    <div class="ring" style="--p:${Math.round(c.p * 100)};background:conic-gradient(var(--accent) calc(var(--p)*1%),var(--surface-3) 0)"><span style="background:var(--surface);color:var(--text)">${pctN(c.p)}%</span></div></div>
    <div class="combo-legs">${c.legs.map((l) => `<div class="leg" data-nba="${l.gid}"><div style="min-width:0"><small>${esc(l.match)} · ${fTime.format(new Date(l.date))}</small><b>${esc(l.label)}</b> <span class="small muted">${pct(l.p)}</span></div>${legSt(l)}</div>`).join('')}</div>
    <div class="row-between">${status}${!c.result ? `<button class="btn-sm" data-addall="${esc(ids)}">+ Mon combiné</button>` : ''}</div></div>`;
}

// ---------- résumé de la nuit ----------
function nightHtml() {
  if (!NB.night?.length) return '';
  const pickTag = (n) => { const p = n.picks?.find((x) => x.type === 'ML'); if (!p) return ''; const win = (p.key === 'h' && n.hs > n.as) || (p.key === 'a' && n.as > n.hs); return win ? '<span class="tag win">✓ prono</span>' : '<span class="tag lose">✗ prono</span>'; };
  return `<h2>☀️ Résumé de la nuit</h2><div class="card night">${NB.night.map((n) => `<div class="night-row" data-nba="${n.id}">
    <div class="nr-teams"><span class="${n.as > n.hs ? 'w' : ''}">${img(n.a.logo, 'logo', 'width:20px;height:20px')}${esc(n.a.abbr)} <b>${n.as}</b></span><span class="${n.hs > n.as ? 'w' : ''}">${img(n.h.logo, 'logo', 'width:20px;height:20px')}${esc(n.h.abbr)} <b>${n.hs}</b></span></div>
    <div class="nr-top">${n.top ? `${img(n.top.head, 'logo', 'width:30px;height:30px;border-radius:50%;object-fit:cover;background:var(--surface-2)')}<div><b>${esc(n.top.name)}</b><small>${n.top.pts} pts · ${n.top.reb} reb · ${n.top.ast} pd</small></div>` : ''}</div>${pickTag(n)}</div>`).join('')}</div>`;
}

// ---------- onglets NBA ----------
let nbaNight = null;
const nightShort = (k, cur) => { const d = Math.round((noon(k) - noon(cur)) / 864e5); if (d === 0) return 'Ce soir'; if (d === -1) return 'Hier'; if (d === 1) return 'Demain'; const a = noon(k); return fWd.format(a).replace('.', '') + ' ' + a.getUTCDate(); };
function nbaBestBet(gs) {
  const legs = gs.filter((g) => g.state === 'pre').flatMap((g) => nbaLegs(g).filter((l) => l.odds >= 1.3 && !(l.kind === 'PROP' && g.props.find((x) => l.id.endsWith(x.pid + ':' + x.stat + ':' + x.line))?.injured)));
  return legs.sort((a, b) => b.p - a.p)[0] || null;
}
// ================= NBA · refonte « Ce soir » (noir et orange) =================
// Taux de réussite d'un pari joueur sur les 5 et 10 derniers matchs et sur la saison
const rateCls = (r) => (r == null ? '' : r >= 0.7 ? 'hi' : r >= 0.5 ? 'md' : 'lo');
const propRates = (p) => {
  const v = p.last10 || [], ok = (x) => (p.bool ? !!x : x > p.line), l5 = v.slice(0, 5);
  return { l5: l5.length ? l5.filter(ok).length / l5.length : null, l10: v.length ? v.filter(ok).length / v.length : null, n10: v.length, s: p.sea?.[1] ? p.sea[0] / p.sea[1] : null };
};
const PER_LABEL = { l5: '5 der.', l10: '10 der.', s: 'Saison' };
// 💎 valeur : le joueur passe la ligne bien plus souvent (10 derniers ET saison) que ce que la cote laisse penser
const valueGap = (p) => { const r = propRates(p); if (r.n10 < 8 || r.s == null || !p.odds) return -1; return Math.min(r.l10, r.s) - 1 / p.odds; };
const isValue = (p) => valueGap(p) >= 0.1;
const ratePills = (p, sel) => { const r = propRates(p); return ['l5', 'l10', 's'].map((k) => r[k] == null ? '' : `<span class="nb-r ${rateCls(r[k])}${sel === k ? ' sel' : ''}"><small>${PER_LABEL[k]}</small><b>${Math.round(r[k] * 100)}%</b></span>`).join(''); };
const POS_FR = { G: 'Meneur', F: 'Ailier', C: 'Pivot' };
const posFr = (pos) => POS_FR[(pos || '')[0]] || '';
const STAT_SHORT = { pts: 'pts', reb: 'reb', ast: 'passes', tpm: '3 pts', stl: 'interc.', blk: 'contres', pr: 'pts+reb', pa: 'pts+pas', ra: 'reb+pas', pra: 'pts+reb+pas', dd: '', td: '' };
const STAT_WHAT = { pts: 'points', reb: 'rebonds', ast: 'passes', tpm: 'paniers à 3 points', stl: 'interceptions', blk: 'contres', pr: 'points + rebonds', pa: 'points + passes', ra: 'rebonds + passes', pra: 'points + rebonds + passes' };
const STAT_GROUP = { combo: ['pra', 'pr', 'pa', 'ra'], def: ['stl', 'blk'], dd: ['dd', 'td'] };
const POS_PL = { G: 'meneurs', F: 'ailiers', C: 'pivots' };
const lineTxt = (p) => (p.bool ? (p.stat === 'td' ? 'Triple-double' : 'Double-double') : '+' + String(p.line).replace('.', ',') + ' ' + STAT_SHORT[p.stat]);
// les 10 dernières cases (la plus récente à droite), vertes si la ligne est passée
const l10Cases = (p) => { const v = (p.last10 || []).slice().reverse(), o = (p.l10o || []).slice().reverse(); if (!v.length) return '';
  return '<div class="nb-cases">' + v.map((x, i) => { const ok = p.bool ? !!x : x > p.line; return `<i class="${ok ? 'ok' : ''}" title="${esc(o[i] || '')}">${p.bool ? (ok ? '✓' : '✗') : x}</i>`; }).join('') + '</div>'; };
const propId = (g, p) => `nba|${g.id}|PROP|${p.pid}:${p.stat}:${p.line}`;
const findProp = (g, pid, stat, line) => [...(g.props || []), ...(g.soir || [])].find((q) => q.pid === pid && q.stat === stat && String(q.line) === String(line));

// ---------- suivi en direct d'un pari joueur (feuille de match ESPN) ----------
function propLive(g, pid, stat, line) {
  if (!g || g.state === 'pre') return null;
  const L = g._live; if (!L) return null;
  const pl = [...(L.teams.h || []), ...(L.teams.a || [])].find((x) => x.id === pid);
  const bool = stat === 'dd' || stat === 'td', ln = bool ? (stat === 'dd' ? 1.5 : 2.5) : +line;
  const lv = pl ? { ...pl, pr: pl.pts + pl.reb, pa: pl.pts + pl.ast, ra: pl.reb + pl.ast, pra: pl.pts + pl.reb + pl.ast } : null;
  const v = !pl ? 0 : bool ? [pl.pts, pl.reb, pl.ast].filter((x) => x >= 10).length : lv[stat] || 0;
  const need = Math.floor(ln) + 1;
  return { v, need, ok: v > ln, ko: g.completed && !(v > ln), pct: Math.min(100, (100 * v) / need), bool, absent: !pl };
}
function liveBar(g, pid, stat, line) {
  const s = propLive(g, pid, stat, line); if (!s) return '';
  const txt = s.absent && g.state === 'in' ? 'pas encore entré' : s.bool ? `${s.v}/${s.need} stats à 10+` : `${s.v} / ${s.need}`;
  return `<div class="nb-live ${s.ok ? 'ok' : s.ko ? 'ko' : ''}"><div class="nb-live-bar"><i style="width:${s.pct}%"></i></div><span>${s.ok ? '✓ ' : s.ko ? '✗ ' : g.state === 'in' ? '<i class="dot-live"></i>' : ''}${txt}</span></div>`;
}
let nbaRT = null;
const nbaSoftRender = () => { clearTimeout(nbaRT); nbaRT = setTimeout(() => { if (SPORT === 'nba' && !modalDraw && ['matchs', 'joueurs', 'combis'].includes(state.tab) && !/INPUT|SELECT/.test(document.activeElement?.tagName || '')) render(); }, 400); };

// ---------- « pourquoi ce pari » d'un pari joueur ----------
function nbaWhy(x, g) {
  const L = String(x.line).replace('.', ','), what = STAT_WHAT[x.stat] || '';
  const n = (v) => (Math.round(v * 10) / 10).toString().replace('.', ',');
  const why = [];
  if (!x.bool && x.proj != null) why.push('📈 Projection pour ce soir : <b>' + n(x.proj) + ' ' + what + '</b> (ligne ' + L + ')');
  const r = propRates(x);
  if (x.last10?.length) why.push('🔥 Ligne passée <b>' + x.hits10 + ' fois sur ' + x.last10.length + '</b> sur ses 10 derniers matchs' + (x.sea?.[1] ? ', <b>' + x.sea[0] + '/' + x.sea[1] + '</b> sur la saison' : ''));
  if (isValue(x)) why.push('💎 Passe ' + Math.round(Math.min(r.l10, r.s) * 100) + ' % du temps alors que la cote ne compte que sur ' + Math.round(100 / x.odds) + ' %');
  if (x.h2h?.vals?.length) why.push('🆚 Contre ' + esc(x.opp) + ' : <b>' + x.h2h.hits + '/' + x.h2h.vals.length + '</b> au-dessus' + (x.bool ? '' : ' (' + x.h2h.vals.join(' · ') + ')'));
  if (x.oppRk) why.push('🛡️ Défense ' + esc(x.opp) + ' : ' + (x.oppRk >= 21 ? '<b class="up">' + x.oppRk + 'e sur 30</b>, parmi les plus faibles en ' + what : x.oppRk <= 10 ? '<b class="down">' + x.oppRk + 'e sur 30</b>, parmi les meilleures en ' + what : x.oppRk + 'e sur 30 en ' + what));
  if (x.minT != null && Math.abs(x.minT) >= 1.5) why.push((x.minT > 0 ? '⏱️ Joue plus ces derniers temps : <b>' : '⏱️ Joue moins ces derniers temps : <b>') + Math.round(x.min) + ' min</b> (' + (x.minT > 0 ? '+' : '') + n(x.minT) + ' par rapport à la saison)');
  if (x.mates?.length) why.push('🚑 Sans ' + esc(x.mates.join(' ni ')) + ' : plus de ballons pour lui');
  const dp = x.dpos;
  if (dp?.rk) why.push('🧱 ' + esc(x.opp) + ' face aux ' + POS_PL[dp.g] + ' : ' + (dp.pct >= 5 ? '<b class="up">+' + dp.pct + ' %</b> de ' + what + ' par rapport à leur moyenne (' + dp.rk + 'e sur 30)' : dp.pct <= -5 ? '<b class="down">' + dp.pct + ' %</b> de ' + what + ' par rapport à leur moyenne (' + dp.rk + 'e sur 30)' : 'dans la normale en ' + what + ' (' + (dp.pct > 0 ? '+' : '') + dp.pct + ' %)'));
  if (dp?.hit?.[1] >= 8) { const hp = Math.round(100 * dp.hit[0] / dp.hit[1]); why.push('👥 Les ' + POS_PL[dp.g] + ' contre ' + esc(x.opp) + ' : <b class="' + (dp.lg != null && hp >= dp.lg + 6 ? 'up' : dp.lg != null && hp <= dp.lg - 6 ? 'down' : '') + '">' + dp.hit[0] + '/' + dp.hit[1] + ' (' + hp + ' %)</b> au-dessus de leur moyenne' + (dp.lg != null ? ', contre ' + dp.lg + ' % d’habitude' : '')); }
  const ha = x.ha, side = ha?.now || x.team, cur = ha?.[side];
  if (cur?.[1] >= 3) { const oth = ha[side === 'h' ? 'a' : 'h']; why.push((side === 'h' ? '🏠 À domicile' : '✈️ À l’extérieur') + ' ce soir : ligne passée <b class="' + rateCls(cur[0] / cur[1]) + 'c">' + cur[0] + '/' + cur[1] + '</b>' + (oth?.[1] ? ' (' + (side === 'h' ? 'à l’extérieur' : 'à domicile') + ' : ' + oth[0] + '/' + oth[1] + ')' : '')); }
  else if (g) why.push(x.team === 'h' ? '🏠 Joue à domicile' : '✈️ Joue à l’extérieur');
  return why;
}

// ---------- sélection de la nuit : le coup sûr + 2 paris joueurs du soir ; figée au 1er match ----------
function nbaSelection(night, gs) {
  const KEY = 'nbaSel:' + night;
  const pre = gs.filter((g) => g.state === 'pre');
  if (pre.length === gs.length && pre.length) {
    const out = [], best = nbaBestBet(gs);
    if (best) out.push({ kind: 'sure', id: best.id, gid: best.g.id });
    const c = pre.flatMap((g) => (g.soir || []).map((x) => ({ ...x, g }))).sort((a, b) => b.p - a.p || b.hits10 - a.hits10);
    for (const x of c) { if (out.length >= 3) break; const id = propId(x.g, x); if (out.some((o) => o.id === id || o.pid === x.pid)) continue; out.push({ kind: 'soir', id, gid: x.g.id, pid: x.pid }); }
    try { localStorage.setItem(KEY, JSON.stringify(out)); } catch (e) {}
    return out;
  }
  try { return JSON.parse(localStorage.getItem(KEY) || 'null') || []; } catch (e) { return []; }
}
const nbaUi = { open: {} };
function nbaSelCard(s, i) {
  const g = NB.games.find((x) => x.id === s.gid); if (!g) return '';
  const [, , type, key] = s.id.split('|');
  let x, head, label, why, p, odds, est, live = '';
  if (type === 'PROP') {
    const [pid, stat, line] = key.split(':'); x = findProp(g, pid, stat, line); if (!x) return '';
    head = img(x.head, 'nb-face'); label = x.label; p = x.p; odds = x.odds; est = true; why = nbaWhy(x, g); live = liveBar(g, pid, stat, line);
  } else {
    x = g.picks.find((q) => q.type === type && q.key === key); if (!x) return '';
    head = img(g[key].logo, 'nb-face logo-face'); label = x.label; p = x.p; odds = x.odds; est = x.est; why = [esc(g.why)];
    const st = nbaLiveStatus(g, type, key); live = g.state === 'in' ? liveTag(st) : g.completed ? nbaVerdict(g, 'ML') : '';
  }
  const open = nbaUi.open[s.id];
  return `<div class="card nb-sel" data-nba="${g.id}">
    <div class="nb-sel-top"><span class="nb-kind">${s.kind === 'sure' ? '🔒 Coup sûr' : '🎯 Joueur du soir'}</span><span class="nb-badge${g.state === 'in' ? ' live' : ''}">${g.state === 'in' ? `<i class="dot-live"></i>QT${g.period} ${esc(g.clock || '')}` : g.completed ? `${g.as}-${g.hs}` : fTime.format(new Date(g.date))}</span></div>
    <div class="nb-sel-mid">${head}<div style="min-width:0;flex:1"><b class="nb-pick">${esc(label)}</b><small>${img(g.a.logo, 'logo')} ${esc(g.a.abbr)} @ ${img(g.h.logo, 'logo')} ${esc(g.h.abbr)}${type === 'PROP' && x.last10?.length ? ' · 🔥 ' + x.hits10 + '/' + x.last10.length : ''}</small></div><div class="nb-big">${pctN(p)}<span>%</span></div></div>
    <div class="fs-bar"><i style="width:${pctN(p)}%"></i></div>${live}
    <div class="nb-sel-foot">${confTag(p)}<span class="solid-odd">${odd(odds)}${est ? '≈' : ''}</span><button class="nb-why-btn" data-why="${esc(s.id)}">Pourquoi ${open ? '▴' : '▾'}</button>${g.state === 'pre' ? `<button class="add" data-add="${esc(s.id)}" aria-label="Ajouter">+</button>` : ''}</div>
    ${open ? `<div class="nb-why">${why.map((t) => '<div>' + t + '</div>').join('')}</div>` : ''}</div>`;
}

// ---------- programme : une ligne par match ----------
function nbaRow(g) {
  const mp = g.picks[0], p = g.pred, score = g.state !== 'pre' && g.hs != null;
  const team = (s) => { const lost = g.completed && ((s === 'h' && g.hs < g.as) || (s === 'a' && g.as < g.hs));
    return `<div class="nb-row-team ${lost ? 'lost' : ''}">${img(g[s].logo)}<span>${esc(g[s].short)}</span><small>${esc(g.rec?.[s]?.all || '')}</small>${score ? `<b class="sc">${g[s === 'h' ? 'hs' : 'as']}</b>` : ''}</div>`; };
  const alerts = g.state === 'pre' ? nbaAlerts(g) : [];
  const fav = g[mp.key];
  let pill;
  if (g.state === 'in') { const st = nbaLiveStatus(g, mp.type, mp.key); pill = `<div class="nb-pill live"><small><i class="dot-live"></i>QT${g.period} ${esc(g.clock || '')}</small><b>${esc(fav.abbr)}</b>${st ? `<small class="${st.ok === true ? 'up' : st.ok === false ? 'down' : ''}">${esc(st.txt)}</small>` : ''}</div>`; }
  else if (g.completed) pill = `<div class="nb-pill muted"><small>Prono</small><b>${esc(fav.abbr)}</b>${nbaVerdict(g, 'ML').replace('tag win', 'fs-v ok').replace('tag lose', 'fs-v ko')}</div>`;
  else pill = `<div class="nb-pill"><small>Victoire</small><b>${esc(fav.abbr)} ${pctN(mp.p)} %</b><small>${odd(mp.odds)}${mp.est ? '≈' : ''}</small></div>`;
  const tops = (NB.night || []).find((n) => n.id === g.id)?.top;
  return `<div class="nb-row" data-nba="${g.id}"><div class="nb-row-l"><div class="nb-row-t">${g.state === 'pre' ? fTime.format(new Date(g.date)) : g.completed ? 'Terminé' : '<span style="color:var(--live)">En direct</span>'}${g.cup ? ' · 🏆 Cup' : ''} · ≈ ${Math.round(p.total)} pts</div>${team('a')}${team('h')}
    ${alerts.length ? `<div class="nb-alerts">${alerts.map((a) => `<span class="${a.cls}">${esc(a.t)}</span>`).join('')}</div>` : ''}${g.completed && tops ? `<div class="nb-alerts"><span>⭐ ${esc(tops.name)} ${tops.pts} pts · ${tops.reb} reb · ${tops.ast} pd</span></div>` : ''}</div>${pill}</div>`;
}

function renderNbaMatchs() {
  const cur = nightKeyNba(Date.now());
  const detailed = new Set(NB.games.map((g) => nightKeyNba(g.date)));
  const nights = [...new Set([...detailed, ...(NB.week || []).map((g) => nightKeyNba(g.date))])].filter((k) => k >= addDays(cur, -1)).sort().slice(0, 8);
  if (!nbaNight || !nights.includes(nbaNight)) nbaNight = nights.includes(cur) ? cur : (nights.find((k) => k > cur) || nights[nights.length - 1]);
  let html = '';
  if (detailed.has(nbaNight)) {
    const gs = NB.games.filter((g) => nightKeyNba(g.date) === nbaNight).sort((a, b) => a.date.localeCompare(b.date));
    const live = gs.filter((g) => g.state === 'in').length, done = gs.filter((g) => g.completed).length;
    const props = gs.flatMap((g) => g.props.filter((p) => p.odds >= 1.3 && !p.injured).map((p) => ({ ...p, g })));
    const hot = new Set(props.filter((p) => (p.last10 || []).length >= 10 && p.hits10 >= 8).map((p) => p.pid)).size;
    const vals = new Set(props.filter(isValue).map((p) => p.pid + p.stat)).size;
    const first = gs.find((g) => g.state === 'pre');
    html += `<div class="nb-hero"><div class="nb-hero-k">🏀 ${esc(nightLabel(nbaNight))}</div>
      <h1>${nightShort(nbaNight, cur) === 'Ce soir' ? 'Ce soir' : esc(nightShort(nbaNight, cur))},<br><span>${gs.length} match${gs.length > 1 ? 's' : ''}</span></h1>
      <p>${live ? `<b style="color:var(--live)"><i class="dot-live"></i>${live} en direct</b> · ` : ''}${first ? 'Premier match à ' + fTime.format(new Date(first.date)) : done === gs.length ? 'Tous les matchs sont finis' : 'Matchs en cours'} · heure de Paris</p>
      <div class="nb-hero-btns"><button class="fs-cta" data-goto="joueurs">Voir les paris joueurs</button></div></div>`;
    html += `<div class="fs-tiles nb-tiles"><button class="card" data-scroll="nbProg"><b>${gs.length}</b><small>matchs</small></button><button class="card" data-goto="joueurs" data-jset="hot"><b>${hot}</b><small>joueurs en série 8/10</small></button><button class="card" data-goto="joueurs" data-jset="value"><b>${vals}</b><small>💎 paris valeur</small></button></div>`;
    const sel = nbaSelection(nbaNight, gs).map(nbaSelCard).filter(Boolean);
    if (sel.length) html += `<div class="fs-h2 row-between"><h2>Sélection de la nuit</h2><span class="small muted">${gs.every((g) => g.state === 'pre') ? 'figée au 1er match' : 'suivi en direct'}</span></div>` + sel.join('');
    const combo = nbaComboHtml();
    if (combo && nbaNight === cur) html += '<div class="fs-h2"><h2>Combiné du jour</h2></div>' + combo;
    html += `<div class="fs-h2 row-between" id="nbProg"><h2>Programme</h2><span class="small muted">touche un match</span></div><div class="card fs-prog">${gs.map(nbaRow).join('')}</div>`;
  } else {
    const gs = (NB.week || []).filter((g) => nightKeyNba(g.date) === nbaNight).sort((a, b) => a.date.localeCompare(b.date));
    html += `<div class="nb-hero small-hero"><div class="nb-hero-k">🏀 ${esc(nightLabel(nbaNight))}</div><h1>${esc(nightShort(nbaNight, cur))},<br><span>${gs.length} matchs</span></h1><p>Chances calculées à l'avance. Cotes, blessés et paris joueurs arrivent la veille.</p></div>
      <div class="card fs-prog">${gs.map((g) => { const fav = g.pH >= 0.5 ? g.h : g.a, pf = Math.max(g.pH, 1 - g.pH);
        if (/TBD/.test(g.h.abbr + g.a.abbr)) return `<div class="nb-row"><div class="nb-row-l"><div class="nb-row-t">${fTime.format(new Date(g.date))}</div>🏆 NBA Cup : équipes pas encore connues</div></div>`;
        return `<div class="nb-row"><div class="nb-row-l"><div class="nb-row-t">${fTime.format(new Date(g.date))}${g.cup ? ' · 🏆 Cup' : ''} · ≈ ${g.total} pts</div><div class="nb-row-team">${img(g.a.logo)}<span>${esc(g.a.short || g.a.abbr)}</span></div><div class="nb-row-team">${img(g.h.logo)}<span>${esc(g.h.short || g.h.abbr)}</span></div>${g.b2b.length ? `<div class="nb-alerts"><span class="big">😴 ${esc(g.b2b.join(', '))} 2e match en 2 soirs</span></div>` : ''}</div><div class="nb-pill"><small>Victoire</small><b>${esc(fav.abbr)} ${pctN(pf)} %</b></div></div>`; }).join('')}</div>`;
  }
  // les nuits, en petites pastilles en haut
  html = '<div class="night-scroll">' + nights.map((k) => `<button class="${k === nbaNight ? 'active' : ''}" data-night="${k}"><b>${nightShort(k, cur)}</b><small>${(NB.games.filter((g) => nightKeyNba(g.date) === k).length || (NB.week || []).filter((g) => nightKeyNba(g.date) === k).length)} matchs</small></button>`).join('') + '</div>' + html;
  view.innerHTML = html;
  view.querySelectorAll('[data-night]').forEach((b) => b.onclick = () => { nbaNight = b.dataset.night; haptic('tick'); render(); });
  view.querySelectorAll('[data-why]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); nbaUi.open[b.dataset.why] = !nbaUi.open[b.dataset.why]; haptic('tick'); render(); });
  view.querySelectorAll('[data-goto]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); if (b.dataset.jset === 'hot') Object.assign(jState, { min: '80', per: 'l10', value: false, sort: 'rate' }); if (b.dataset.jset === 'value') Object.assign(jState, { value: true, min: 'all', sort: 'value' }); jState.night = nbaNight; jState.game = 'all'; state.tab = 'joueurs'; render(); window.scrollTo({ top: 0 }); });
  view.querySelectorAll('[data-scroll]').forEach((b) => b.onclick = () => document.getElementById(b.dataset.scroll)?.scrollIntoView({ behavior: 'smooth' }));
  view.querySelector('.night-scroll .active')?.scrollIntoView({ inline: 'center', block: 'nearest' });
}

// ---------- onglet Joueurs : tableau des taux de réussite (5 / 10 derniers matchs, saison) ----------
const jState = { open: null, stat: 'pts', per: 'l10', min: '70', night: null, game: 'all', pos: 'all', band: 'all', sort: 'rate', value: false, abs: false, q: '', max: 30 };
const J_BANDS = { all: ['Toutes les cotes', 1.3, 99], low: ['Cote 1,30 – 1,50', 1.3, 1.5], mid: ['Cote 1,50 – 1,80', 1.5, 1.8], high: ['Cote 1,80 et +', 1.8, 99] };
function nbaPropRow(p, g, sel) {
  const live = liveBar(g, p.pid, p.stat, p.line);
  return `<div class="card nb-prow" data-pp="${g.id}|${p.pid}|${p.stat}|${p.line}">
    <div class="nb-ph">${img(p.head, 'nb-face')}<div class="nb-pn"><b>${esc(p.name)}</b><small>${img(g[p.team].logo, 'logo')} ${esc(g[p.team].abbr)} vs ${esc(p.opp)} · ${g.state === 'pre' ? fTime.format(new Date(g.date)) : g.state === 'in' ? '<span style="color:var(--live)">en direct</span>' : 'fini'}${posFr(p.pos) ? ' · ' + posFr(p.pos) : ''}${p.injured ? ' · <span class="down">⚠️ ' + esc(STATUS_FR[p.injured] || p.injured) + '</span>' : ''}</small></div>
      <div class="nb-pr"><b class="nb-line">${lineTxt(p)}</b><span class="solid-odd">${odd(p.odds)}≈</span></div></div>
    <div class="nb-rates">${ratePills(p, sel)}${isValue(p) ? '<span class="nb-val">💎 Valeur</span>' : ''}${p.mates?.length ? '<span class="nb-abs" title="Coéquipier absent">🚑</span>' : ''}<span class="nb-model">modèle <b>${pctN(p.p)} %</b></span>${g.state === 'pre' ? `<button class="add" data-add="${esc(propId(g, p))}" aria-label="Ajouter">+</button>` : ''}</div>
    ${l10Cases(p)}${live}</div>`;
}
function renderNbaJoueurs() {
  const all = NB.games.slice().sort((a, b) => a.date.localeCompare(b.date));
  const curN = nightKeyNba(Date.now()), nights = [...new Set(all.filter((g) => g.state !== 'post' || nightKeyNba(g.date) >= curN).map((g) => nightKeyNba(g.date)))].filter((k) => k >= curN || all.some((g) => g.state === 'in' && nightKeyNba(g.date) === k)).sort();
  if (!jState.night || !nights.includes(jState.night)) { jState.night = nights.find((k) => all.some((g) => g.state === 'pre' && nightKeyNba(g.date) === k)) || nights[0] || null; jState.game = 'all'; }
  const games = all.filter((g) => nightKeyNba(g.date) === jState.night);
  const [, lo, hi] = J_BANDS[jState.band] || J_BANDS.all;
  const qn = (x) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const rate = (p) => propRates(p)[jState.per] ?? 0;
  // une seule ligne par joueur et par stat : celle qui passe le plus souvent dans la tranche de cote choisie
  const best = new Map();
  for (const g of games) {
    if (jState.game !== 'all' && g.id !== jState.game) continue;
    for (const p of g.props) {
      if (!(p.odds >= lo && p.odds < hi)) continue;
      if (STAT_GROUP[jState.stat] ? !STAT_GROUP[jState.stat].includes(p.stat) : p.stat !== jState.stat) continue;
      const k = p.pid + p.stat, cur = best.get(k), it = { p, g };
      if (!cur || rate(p) > rate(cur.p) || (rate(p) === rate(cur.p) && p.odds > cur.p.odds)) best.set(k, it);
    }
  }
  let list = [...best.values()];
  if (jState.min !== 'all') list = list.filter((x) => rate(x.p) >= +jState.min / 100);
  if (jState.pos !== 'all') list = list.filter((x) => (x.p.pos || '')[0] === jState.pos);
  if (jState.value) list = list.filter((x) => isValue(x.p));
  if (jState.abs) list = list.filter((x) => x.p.mates?.length);
  if (jState.q) list = list.filter((x) => qn(x.p.name).includes(qn(jState.q)));
  const sorters = { rate: (a, b) => rate(b.p) - rate(a.p) || (propRates(b.p).s || 0) - (propRates(a.p).s || 0) || b.p.p - a.p.p, value: (a, b) => valueGap(b.p) - valueGap(a.p), time: (a, b) => a.g.date.localeCompare(b.g.date) || rate(b.p) - rate(a.p), odds: (a, b) => b.p.odds - a.p.odds || rate(b.p) - rate(a.p) };
  list.sort(sorters[jState.sort] || sorters.rate);
  const sel = (id, val, opts, right) => { const cur = opts.find(([v]) => v === String(val)) || opts[0]; return '<div class="fs-dd nb-dd' + (right ? ' r' : '') + '"><button class="fs-dd-btn" data-jdd="' + id + '"><span>' + esc(cur[1]) + '</span><span class="chev">▾</span></button>' + (jState.open === id ? '<div class="fs-dd-menu">' + opts.map(([v, l]) => '<button class="' + (v === String(val) ? 'active' : '') + '" data-jddv="' + id + '|' + v + '">' + esc(l) + '</button>').join('') + '</div>' : '') + '</div>'; };
  const statSeg = [['pts', 'Points'], ['reb', 'Rebonds'], ['ast', 'Passes'], ['tpm', '3 pts'], ['combo', 'Combinés'], ['def', 'Défense'], ['dd', 'Double']];
  view.innerHTML = `<div class="nb-jhead"><h2>Paris joueurs ${info('modele')}</h2><span class="small muted">${list.length} joueur${list.length > 1 ? 's' : ''}</span></div>
    <input id="jSearch" class="nb-search" type="search" placeholder="🔍 Chercher un joueur" value="${esc(jState.q)}">
    <div class="segmented nb-seg nb-seg-grid">${statSeg.map(([k, l]) => `<button class="${jState.stat === k ? 'active' : ''}" data-jstat="${k}">${l}</button>`).join('')}</div>
    <div class="nb-per"><span class="small muted">Réussite sur</span><div class="segmented">${Object.entries(PER_LABEL).map(([k, l]) => `<button class="${jState.per === k ? 'active' : ''}" data-jper="${k}">${l}</button>`).join('')}</div></div>
    <div class="night-scroll">${nights.map((k) => `<button class="${k === jState.night ? 'active' : ''}" data-jnight="${k}"><b>${nightShort(k, curN)}</b><small>${all.filter((g) => nightKeyNba(g.date) === k).length} matchs</small></button>`).join('')}</div>
    <div class="nb-filters">
      ${sel('jGame', jState.game, [['all', 'Tous les matchs'], ...games.map((g) => [g.id, `${g.a.abbr} @ ${g.h.abbr} · ${fTime.format(new Date(g.date))}`])])}
      ${sel('jSort', jState.sort, [['rate', 'Tri : 🔥 réussite'], ['value', 'Tri : 💎 valeur'], ['time', 'Tri : 🕐 heure'], ['odds', 'Tri : 💰 cote']], false)}
      ${sel('jMin', jState.min, [['all', 'Toute réussite'], ['60', '60 % et +'], ['70', '70 % et +'], ['80', '80 % et +']], true)}
      ${sel('jBand', jState.band, Object.entries(J_BANDS).map(([k, v]) => [k, v[0]]), false)}
      ${sel('jPos', jState.pos, [['all', 'Tous les postes'], ['G', 'Meneurs'], ['F', 'Ailiers'], ['C', 'Pivots']], true)}
    </div>
    <div class="nb-togs"><button class="chip ${jState.value ? 'active' : ''}" data-jtog="value">💎 Valeur</button><button class="chip ${jState.abs ? 'active' : ''}" data-jtog="abs">🚑 Coéquipier absent</button></div>
    <p class="note nb-legend"><span class="nb-r hi"><b>70%+</b></span> <span class="nb-r md"><b>50-69%</b></span> <span class="nb-r lo"><b>-50%</b></span> part des matchs où la ligne est passée. Cases : 10 derniers matchs, le plus récent à droite. 💎 = passe bien plus souvent que ne le pense la cote. Cotes estimées (≈).</p>
    ${list.length ? list.slice(0, jState.max).map((x) => nbaPropRow(x.p, x.g, jState.per)).join('') + (list.length > jState.max ? `<button class="btn-sm ghost more-btn" id="jMore">Voir plus (${list.length - jState.max})</button>` : '') : '<div class="card empty">Aucun joueur pour ces filtres. Essaie « Toute réussite » ou une autre cote.</div>'}`;
  const re = () => { jState.max = 30; jState.open = null; haptic('tick'); render(); };
  if (jState.open) view.addEventListener('click', (e) => { if (jState.open && !e.target.closest('.fs-dd')) { jState.open = null; render(); } }, { once: true });
  view.querySelectorAll('[data-jstat]').forEach((b) => b.onclick = () => { jState.stat = b.dataset.jstat; re(); });
  view.querySelectorAll('[data-jper]').forEach((b) => b.onclick = () => { jState.per = b.dataset.jper; re(); });
  view.querySelectorAll('[data-jnight]').forEach((b) => b.onclick = () => { jState.night = b.dataset.jnight; jState.game = 'all'; re(); });
  view.querySelectorAll('[data-jtog]').forEach((b) => b.onclick = () => { jState[b.dataset.jtog] = !jState[b.dataset.jtog]; re(); });
  const JK = { jGame: 'game', jSort: 'sort', jMin: 'min', jBand: 'band', jPos: 'pos' };
  view.querySelectorAll('[data-jdd]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); jState.open = jState.open === b.dataset.jdd ? null : b.dataset.jdd; haptic('tick'); render(); });
  view.querySelectorAll('[data-jddv]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); const [id, v] = b.dataset.jddv.split('|'); jState[JK[id]] = v; jState.open = null; re(); });
  const se = $('#jSearch'); let tmo; se.oninput = () => { clearTimeout(tmo); tmo = setTimeout(() => { jState.q = se.value.trim(); jState.max = 30; render(); const n = $('#jSearch'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250); };
  $('#jMore')?.addEventListener('click', () => { jState.max += 30; render(); });
  view.querySelector('.night-scroll .active')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  for (const g of games) if (g.state !== 'pre') fetchNbaLive(g);
}

// ---------- fiche joueur : graphique des 10 derniers matchs, toutes les lignes du soir, face-à-face ----------
function openNbaPlayer(gid, pid, stat, line) {
  let cur = { stat, line: String(line) };
  modalId = 'nbap:' + gid + ':' + pid;
  const body = $('#modalBody');
  modalDraw = () => {
    const g = NB.games.find((x) => x.id === gid); if (!g) { body.innerHTML = '<div class="fiche-body"><div class="card empty">Joueur introuvable.</div></div>'; return; }
    const mine = [...g.props, ...(g.soir || [])].filter((q) => q.pid === pid);
    const uniq = []; for (const q of mine) if (!uniq.some((u) => u.stat === q.stat && u.line === q.line)) uniq.push(q);
    const ORD = ['pts', 'reb', 'ast', 'tpm', 'pra', 'pr', 'pa', 'ra', 'stl', 'blk', 'dd', 'td'];
    const stats = [...new Set(uniq.map((q) => q.stat))].sort((x, y) => ORD.indexOf(x) - ORD.indexOf(y));
    if (!stats.includes(cur.stat)) cur = { stat: stats[0], line: null };
    const lines = uniq.filter((q) => q.stat === cur.stat).sort((a, b) => a.line - b.line);
    const p = lines.find((q) => String(q.line) === String(cur.line)) || lines[0]; if (!p) return;
    const t = g[p.team], r = propRates(p);
    const v = (p.last10 || []).slice().reverse(), o = (p.l10o || []).slice().reverse(), mx = Math.max(p.bool ? 1 : p.line * 1.4, ...v, 1);
    const chart = p.bool ? l10Cases(p) : `<div class="nb-chart"><span class="nb-chart-line" style="bottom:${(100 * p.line) / mx}%"><em>${String(p.line).replace('.', ',')}</em></span>${v.map((x, i) => `<div class="nb-col"><i class="${x > p.line ? 'ok' : ''}" style="height:${Math.max(4, (100 * x) / mx)}%"><b>${x}</b></i><small>${esc(o[i] || '')}</small></div>`).join('')}</div>`;
    body.innerHTML = `<div class="fiche-head nba-head nb-phead">${img(p.head, 'nb-face big')}<div><div class="comp">${img(t.logo, 'logo')} ${esc(t.short)}${posFr(p.pos) ? ' · ' + posFr(p.pos) : ''}</div><h2>${esc(p.name)}</h2><small>vs ${esc(p.opp)} · ${fDayShort.format(new Date(g.date))} ${fTime.format(new Date(g.date))}${p.min ? ' · ' + Math.round(p.min) + ' min/match' : ''}</small></div></div>
      <div class="fiche-body">
        <div class="segmented nb-seg${stats.length > 5 ? ' nb-seg-grid' : ''}">${stats.map((s) => `<button class="${s === cur.stat ? 'active' : ''}" data-pst="${s}">${STAT_TAB[s] || s}</button>`).join('')}</div>
        ${liveBar(g, p.pid, p.stat, p.line)}
        <div class="card pad section"><div class="nb-phd"><b>${esc(p.short || p.label)}</b><span class="nb-rates">${ratePills(p, 'l10')}</span></div>${chart}<p class="note" style="margin:6px 0 0">10 derniers matchs, le plus récent à droite. En orange : ligne passée.</p></div>
        ${!p.bool && lines.length > 1 ? `<div class="card section nb-ladder"><div class="list-head">Toutes les lignes du soir</div>${lines.map((q) => { const rr = propRates(q); return `<div class="nb-lad ${q === p ? 'on' : ''}" data-pline="${q.line}"><b>${lineTxt(q)}</b><span class="nb-r ${rateCls(rr.l10)}"><b>${Math.round((rr.l10 || 0) * 100)}%</b></span><span class="nb-r ${rateCls(rr.s)}"><b>${rr.s == null ? '–' : Math.round(rr.s * 100) + '%'}</b></span><span class="muted small">${pctN(q.p)} %</span><span class="solid-odd">${odd(q.odds)}≈</span>${g.state === 'pre' ? `<button class="add" data-add="${esc(propId(g, q))}">+</button>` : '<span></span>'}</div>`; }).join('')}<p class="note" style="margin:6px 12px 10px">Colonnes : réussite sur 10 matchs, sur la saison, chance du modèle, cote.</p></div>` : ''}
        ${nbaCtx(p)}
        <div class="card pad section"><div class="eyebrow">Pourquoi ce pari</div><div class="nb-why open">${nbaWhy(p, g).map((x) => '<div>' + x + '</div>').join('')}</div>
          <div class="row-between" style="margin-top:10px">${confTag(p.p)}<span><b class="nb-big sm">${pctN(p.p)}<span>%</span></b> <span class="solid-odd">${odd(p.odds)}≈</span></span>${g.state === 'pre' ? `<button class="add" data-add="${esc(propId(g, p))}">+</button>` : ''}</div></div>
        <button class="btn-sm ghost more-btn" data-nba="${g.id}">Voir le match ${esc(g.a.abbr)} @ ${esc(g.h.abbr)}</button>
      </div>`;
    body.querySelectorAll('[data-pst]').forEach((b) => b.onclick = () => { cur = { stat: b.dataset.pst, line: null }; haptic('tick'); modalDraw(); });
    body.querySelectorAll('[data-pline]').forEach((b) => b.onclick = (e) => { if (e.target.closest('button')) return; cur.line = b.dataset.pline; haptic('tick'); modalDraw(); });
    if (g.state !== 'pre') fetchNbaLive(g);
  };
  modalDraw();
  const modal = $('#modal'); modal.hidden = false; document.body.style.overflow = 'hidden';
  $('.sheet').scrollTop = 0; $('.sheet').style.transform = '';
  try { history.pushState({ fiche: 'p' + pid }, ''); } catch (e) {}
}

function renderNbaSemaine() {
  const week = (NB.week || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  const nights = [...new Set(week.map((g) => nightKeyNba(g.date)))].sort();
  let html = '<h2>🗓️ Les 7 prochaines nuits NBA</h2><p class="note">Heure de Paris. Chances calculées par le modèle (les cotes et les blessés sont ajoutés le jour du match). 😴 = 2e match en 2 soirs.</p>';
  for (const k of nights) {
    const gs = week.filter((g) => nightKeyNba(g.date) === k);
    html += '<div class="day-head">🏀 ' + esc(nightLabel(k)) + ' <span class="small muted">' + gs.length + ' matchs</span></div><div class="card" style="overflow:hidden">'
      + gs.map((g) => { const fav = g.pH >= 0.5 ? g.h : g.a, pf = Math.max(g.pH, 1 - g.pH); const inWin = NB.games.some((x) => x.id === g.id);
        return '<div class="mini nba-mini"' + (inWin ? ' data-nba="' + g.id + '"' : '') + '><div class="t">' + fTime.format(new Date(g.date)) + '</div>'
          + '<div class="n">' + img(g.a.logo) + esc(g.a.abbr) + ' <span class="muted">@</span> ' + img(g.h.logo) + esc(g.h.abbr) + (g.b2b.length ? ' <span class="tag big" style="padding:2px 6px">😴 ' + esc(g.b2b.join(', ')) + '</span>' : '') + (g.cup ? ' 🏆' : '') + '</div>'
          + '<div style="text-align:right"><b>' + esc(fav.abbr) + ' ' + pctN(pf) + ' %</b><div class="small muted">≈ ' + g.total + ' pts</div></div></div>'; }).join('') + '</div>';
  }
  view.innerHTML = nights.length ? html : '<div class="card empty">Pas de match NBA dans les 7 prochains jours.</div>';
}
// trois combinés prêts à jouer : prudent (≈ 2), équilibré (≈ 3), audacieux (≈ 5) ; un pari par match
const NBA_PROFILES = [
  { k: 'prudent', icon: '🛡️', name: 'Prudent', target: 2, lo: 1.15, hi: 1.45 },
  { k: 'equilibre', icon: '⚖️', name: 'Équilibré', target: 3, lo: 1.3, hi: 1.7 },
  { k: 'audacieux', icon: '🚀', name: 'Audacieux', target: 5, lo: 1.5, hi: 2.2 },
];
function nbaBuildCombo(pr, night) {
  const gs = NB.games.filter((g) => g.state === 'pre' && nightKeyNba(g.date) === night);
  const pool = gs.flatMap((g) => nbaLegs(g).filter((l) => l.odds >= pr.lo && l.odds <= pr.hi && l.p >= 0.45 && !(l.kind === 'PROP' && g.props.find((x) => l.id.endsWith(x.pid + ':' + x.stat + ':' + x.line))?.injured)))
    .sort((a, b) => b.p * Math.log(b.odds) - a.p * Math.log(a.odds) || b.p - a.p);
  const legs = [], usedG = new Set(); let odds = 1;
  for (const l of pool) { if (odds >= pr.target * 0.9 || legs.length >= 6) break; if (usedG.has(l.g.id) || odds * l.odds > pr.target * 1.25) continue; legs.push(l); usedG.add(l.g.id); odds *= l.odds; }
  if (odds < pr.target * 0.85 || legs.length < 2) return null;
  return { legs, odds, p: legs.reduce((t, l) => t * l.p, 1) };
}
function shareCombo(title, legs, odds) {
  const txt = `🏀 ${title} · cote ${odd(odds)}\n` + legs.map((l) => `• ${l.label.replace('🏀 ', '')} (${l.match}) ${odd(l.odds)}`).join('\n') + '\n\nLayan Pronos : ' + location.href.split('#')[0];
  haptic('light');
  if (navigator.share) navigator.share({ title, text: txt }).catch(() => {});
  else navigator.clipboard?.writeText(txt).then(() => toast('Combiné copié, colle-le à tes potes'), () => toast('Copie impossible'));
}
let nbaProfile = 'equilibre';
function renderNbaCombis() {
  const cur = nightKeyNba(Date.now());
  const night = [...new Set(NB.games.filter((g) => g.state === 'pre').map((g) => nightKeyNba(g.date)))].sort()[0];
  const pr = NBA_PROFILES.find((x) => x.k === nbaProfile);
  const c = night ? nbaBuildCombo(pr, night) : null;
  let html = `<h2>🏀 Combinés NBA</h2>
    <div class="segmented prof-seg">${NBA_PROFILES.map((x) => `<button class="${x.k === nbaProfile ? 'active' : ''}" data-prof="${x.k}"><b>${x.icon} ${x.name}</b><small>cote ≈ ${x.target}</small></button>`).join('')}</div>`;
  html += c ? `<div class="card combo daily"><div class="row-between"><div><div class="eyebrow">${pr.icon} ${pr.name} · ${esc(nightLabel(night))}</div><div class="combo-total">${odd(c.odds)}</div></div>
      <div class="ring" style="--p:${Math.round(c.p * 100)};background:conic-gradient(var(--accent) calc(var(--p)*1%),var(--surface-3) 0)"><span style="background:var(--surface);color:var(--text)">${pctN(c.p)}%</span></div></div>
      <div class="combo-legs">${c.legs.map((l) => `<div class="leg" data-nba="${l.g.id}"><div style="min-width:0"><small>${esc(l.match)} · ${fTime.format(new Date(l.date))} · ${NBA_TYPES[l.kind]}</small><b>${esc(l.label)}</b> <span class="small muted">${pct(l.p)}</span></div><span class="o">${odd(l.odds)}${l.est ? '≈' : ''}</span></div>`).join('')}</div>
      <div class="row-between"><span class="small muted">10 € → <b>${(10 * c.odds).toFixed(2).replace('.', ',')} €</b></span><span style="display:flex;gap:8px"><button class="btn-sm ghost" id="shareProf">📤 Partager</button><button class="btn-sm" id="addProf">+ Mon combiné</button></span></div></div>`
    : '<div class="card empty">Pas assez de matchs à venir pour ce combiné.</div>';
  html += `<p class="note">${pr.k === 'prudent' ? 'Peu de paris, très probables : passe souvent, rapporte peu.' : pr.k === 'equilibre' ? 'Le bon compromis entre chances et gain.' : 'Plus de risque pour un gros gain : passe rarement.'} Un seul pari par match. Recalculé à chaque mise à jour.</p>`;
  // mon combiné, suivi en direct
  const mine = my.filter((l) => l.id.startsWith('nba|'));
  if (mine.length) {
    const tot = mine.reduce((t, l) => t * l.odds, 1);
    const row = (l) => { const [, gid, type, key] = l.id.split('|'); const g = NB.games.find((x) => x.id === gid);
      let st = '<span class="o">' + odd(l.odds) + (l.est ? '≈' : '') + '</span>';
      if (g?.state === 'in') st = type === 'PROP' ? '' : liveTag(nbaLiveStatus(g, type, key));
      else if (g?.completed) { const gr = g.graded?.find((x) => x.type === type && x.key === key); st = gr?.win === true ? '<span class="tag win">✓</span>' : gr?.win === false ? '<span class="tag lose">✗</span>' : type === 'ML' ? ((key === 'h') === (g.hs > g.as) ? '<span class="tag win">✓</span>' : '<span class="tag lose">✗</span>') : type === 'PROP' && propLive(g, ...key.split(':')) ? '' : '<span class="tag">⏳ corrigé demain</span>'; }
      return `<div class="leg" ${g ? `data-nba="${gid}"` : ''}><div style="min-width:0"><small>${esc(l.match || '')}${g ? ' · ' + (g.state === 'in' ? `<span style="color:var(--live)">QT${g.period} ${esc(g.clock || '')} · ${g.as}-${g.hs}</span>` : g.completed ? `${g.as}-${g.hs}` : fTime.format(new Date(g.date))) : ''}</small><b>${esc(l.label)}</b>${type === 'PROP' && g ? liveBar(g, ...key.split(':')) : ''}</div>${st}</div>`; };
    html += `<h2>🎟️ Mon combiné NBA</h2><div class="card combo"><div class="row-between"><div class="combo-total">${odd(tot)}</div><button class="btn-sm ghost" id="shareMine">📤 Partager</button></div>
      <div class="combo-legs">${mine.map(row).join('')}</div><p class="note" style="margin:6px 0 0">Suivi en direct pendant les matchs (vainqueur et total). Pour modifier, va dans ⚽ Foot → Combinés → Mon combiné.</p></div>`;
  }
  html += '<h2>📅 Le combiné du jour (suivi)</h2>' + nbaComboHtml();
  view.innerHTML = html;
  view.querySelectorAll('[data-prof]').forEach((b) => b.onclick = () => { nbaProfile = b.dataset.prof; haptic('tick'); render(); });
  if (c) {
    $('#addProf').onclick = () => { c.legs.forEach((l) => addLeg(l.id, true)); toast(`${c.legs.length} paris ajoutés à ton combiné`); updateMyCount(); render(); };
    $('#shareProf').onclick = () => shareCombo(`Combiné NBA ${pr.name}`, c.legs, c.odds);
  }
  $('#shareMine')?.addEventListener('click', () => shareCombo('Mon combiné NBA', mine, mine.reduce((t, l) => t * l.odds, 1)));
  view.querySelectorAll('[data-addall]').forEach((b) => b.onclick = () => { const ids = b.dataset.addall.split(','); ids.forEach((id) => addLeg(id, true)); toast(`${ids.length} paris ajoutés à ton combiné`); updateMyCount(); render(); });
}
const STAT_NAME = { pts: 'Points', reb: 'Rebonds', ast: 'Passes', tpm: '3 points', stl: 'Interceptions', blk: 'Contres', pr: 'Points + rebonds', pa: 'Points + passes', ra: 'Rebonds + passes', pra: 'Pts + reb + passes', dd: 'Double-double', td: 'Triple-double' };
const STAT_TAB = { pts: 'Points', reb: 'Rebonds', ast: 'Passes', tpm: '3 pts', stl: 'Interc.', blk: 'Contres', pr: 'P+R', pa: 'P+P', ra: 'R+P', pra: 'P+R+P', dd: 'Double', td: 'Triple' };
// bloc « contexte » de la fiche joueur : domicile/extérieur, défense adverse face à son poste, même poste contre cette équipe
function nbaCtx(p) {
  if (p.bool) return '';
  const tile = (lab, big, cls, sub) => '<div class="nb-ctx-t"><small>' + lab + '</small><b class="' + (cls || '') + '">' + big + '</b><span>' + sub + '</span></div>';
  const out = [], ha = p.ha, side = ha?.now || p.team;
  if (ha?.[side]?.[1]) { const c = ha[side], o = ha[side === 'h' ? 'a' : 'h']; out.push(tile(side === 'h' ? '🏠 À domicile' : '✈️ À l’extérieur', Math.round(100 * c[0] / c[1]) + '%', rateCls(c[0] / c[1]) + 'c', c[0] + '/' + c[1] + (o?.[1] ? ' · ' + (side === 'h' ? 'ext.' : 'dom.') + ' ' + Math.round(100 * o[0] / o[1]) + '%' : ''))); }
  const dp = p.dpos;
  if (dp?.rk) out.push(tile('🧱 ' + esc(p.opp) + ' vs ' + POS_PL[dp.g], (dp.pct > 0 ? '+' : '') + dp.pct + '%', dp.pct >= 5 ? 'hic' : dp.pct <= -5 ? 'loc' : '', dp.rk + 'e défense sur 30'));
  if (dp?.hit?.[1] >= 8) { const hp = Math.round(100 * dp.hit[0] / dp.hit[1]); out.push(tile('👥 Les ' + POS_PL[dp.g] + ' vs ' + esc(p.opp), hp + '%', dp.lg != null && hp >= dp.lg + 6 ? 'hic' : dp.lg != null && hp <= dp.lg - 6 ? 'loc' : '', 'au-dessus de leur moy.' + (dp.lg != null ? ' (ligue ' + dp.lg + '%)' : ''))); }
  return out.length ? '<div class="card pad section"><div class="eyebrow">Contexte du match</div><div class="nb-ctx">' + out.join('') + '</div></div>' : '';
}
let nbaDefStat = 'pts', nbaDefPos = 'all';
function renderNbaClassements() {
  const seg = (k, l) => `<button class="${nbaStand === k ? 'active' : ''}" data-nbst="${k}">${l}</button>`;
  const allRows = NB.standings.flatMap((s) => s.rows);
  let body = '';
  if (nbaStand === 'est' || nbaStand === 'ouest') {
    const cf = NB.standings.find((s) => (nbaStand === 'est' ? /Est/ : /Ouest/).test(s.name));
    const zc = (seed) => (seed <= 6 ? 'var(--win)' : seed <= 10 ? 'var(--gold)' : 'var(--lose)');
    body = cf ? `<div class="card table-wrap"><table><thead><tr><th class="zone"></th><th>#</th><th class="l">Équipe</th><th>V-D</th><th>%</th><th>Écart</th><th>Série</th><th>10 der.</th><th>Dom.</th><th>Ext.</th></tr></thead><tbody>
      ${cf.rows.map((r) => `<tr class="${r.seed === 6 || r.seed === 10 ? 'cut' : ''}"><td class="zone" style="background:${zc(r.seed)}"></td><td><span class="pos">${r.seed}</span></td><td class="l"><div class="team">${img(r.logo)}<span>${esc(r.short)}</span></div></td><td><b>${r.w}-${r.l}</b></td><td>${esc(r.pct)}</td><td>${esc(r.gb)}</td><td>${esc(r.streak)}</td><td>${esc(r.l10)}</td><td>${esc(r.home)}</td><td>${esc(r.road)}</td></tr>`).join('')}</tbody></table></div>
      <div class="note legend"><span><i style="background:var(--win)"></i>Playoffs (1 à 6)</span><span><i style="background:var(--gold)"></i>Play-in (7 à 10)</span><span><i style="background:var(--lose)"></i>Éliminé (11 à 15)</span></div>` : '';
  } else if (nbaStand === 'forme') {
    const w10 = (r) => +(String(r.l10 || '0-0').split('-')[0]);
    const strk = (r) => { const m = /([WL])(\d+)/.exec(r.streak || ''); return m ? (m[1] === 'W' ? +m[2] : -m[2]) : 0; };
    const rows = allRows.slice().sort((a, b) => w10(b) - w10(a) || strk(b) - strk(a));
    body = `<p class="note">Victoires sur les 10 derniers matchs, toutes conférences. 🔥 = au moins 3 victoires de suite, 🧊 = au moins 3 défaites de suite.</p><div class="card" style="overflow:hidden">${rows.map((r, i) => `<div class="rank-row form-row"><span class="pos">${i + 1}</span><div class="who" style="display:flex;gap:8px;align-items:center">${img(r.logo)}<b>${esc(r.short)}</b></div>
      <div class="f-bar"><i style="width:${w10(r) * 10}%;background:${w10(r) >= 7 ? 'var(--win)' : w10(r) >= 4 ? 'var(--gold)' : 'var(--lose)'}"></i></div><span class="big">${w10(r)}/10 ${strk(r) >= 3 ? '🔥' : strk(r) <= -3 ? '🧊' : ''}</span></div>`).join('')}</div>`;
  } else if (nbaStand === 'def') {
    const lab = { pts: 'points', reb: 'rebonds', ast: 'passes', tpm: 'paniers à 3 pts', stl: 'interceptions', blk: 'contres' };
    const P = nbaDefPos, DP = NB.defPos || {};
    // toutes positions : ce que l'équipe concède par match ; par poste : écart avec la moyenne habituelle des joueurs de ce poste
    const rows = P === 'all'
      ? (() => { const r = Object.entries(NB.defense || {}).map(([id, d]) => ({ t: NB.teams[id] || {}, v: d[nbaDefStat] })).filter((x) => x.t.abbr && x.v != null); const avg = r.reduce((t, x) => t + x.v, 0) / (r.length || 1); return r.map((x) => ({ ...x, d: Math.round((x.v / avg - 1) * 100) })); })()
      : Object.entries(DP).map(([id, d]) => ({ t: NB.teams[id] || {}, d: d[P]?.[nbaDefStat] })).filter((x) => x.t.abbr && x.d != null);
    rows.sort((a, b) => (P === 'all' ? a.v - b.v : a.d - b.d));
    body = `<div class="segmented nb-seg" style="margin-top:6px">${[['all', 'Tous'], ['G', 'Meneurs'], ['F', 'Ailiers'], ['C', 'Pivots']].map(([k, l]) => `<button class="${P === k ? 'active' : ''}" data-defpos="${k}">${l}</button>`).join('')}</div>
      <div class="chips" style="margin:0 0 10px">${Object.entries({ pts: 'Points', reb: 'Rebonds', ast: 'Passes', tpm: '3 points', stl: 'Interc.', blk: 'Contres' }).map(([k, l]) => `<button class="chip ${nbaDefStat === k ? 'active' : ''}" data-defst="${k}">${l}</button>`).join('')}</div>
      <p class="note">${P === 'all' ? 'Ce que chaque équipe laisse à ses adversaires par match (' + lab[nbaDefStat] + ').' : 'Ce que les ' + POS_PL[P] + ' adverses font en ' + lab[nbaDefStat] + ' contre cette équipe, comparé à leur moyenne habituelle.'} En haut, les meilleures défenses. En bas, les plus faibles : bon pour les paris joueurs <b>plus de</b>.</p>
      <div class="card" style="overflow:hidden">${rows.map((x, i) => `<div class="rank-row"><span class="pos">${i + 1}</span><div class="who" style="display:flex;gap:8px;align-items:center">${img(x.t.logo)}<b>${esc(x.t.short)}</b></div><span class="${x.d > 3 ? 'down' : x.d < -3 ? 'up' : 'muted'} small">${x.d > 0 ? '+' : ''}${x.d} %</span>${P === 'all' ? `<span class="big">${String(x.v.toFixed(1)).replace('.', ',')}</span>` : ''}</div>`).join('') || '<div class="empty">Pas encore assez de matchs.</div>'}</div>`;
  } else if (nbaStand === 'lead') {
    const L = NB.leaders, team = (id) => NB.teams[id] || {};
    body = ['pts', 'reb', 'ast'].map((k) => '<h3>' + { pts: 'Meilleurs marqueurs', reb: 'Meilleurs rebondeurs', ast: 'Meilleurs passeurs' }[k] + '</h3><div class="card" style="overflow:hidden">' + (L[k] || []).slice(0, 10).map((p, i) => '<div class="rank-row"><span class="pos">' + (i + 1) + '</span><div class="who" style="display:flex;gap:10px;align-items:center">' + img(p.head, 'logo', 'width:34px;height:34px;border-radius:50%;object-fit:cover;background:var(--surface-2)') + '<div style="min-width:0"><b>' + esc(p.name) + '</b><small>' + img(team(p.team).logo, '') + esc(team(p.team).short || '') + '</small></div></div><span></span><span class="big">' + String(p.v).replace('.', ',') + '</span></div>').join('') + '</div>').join('');
  } else if (nbaStand === 'cup') {
    const cup = NB.cup.slice().sort((a, b) => b.date.localeCompare(a.date));
    body = cup.length ? `<p class="note">La NBA Cup se joue pendant la saison : phase de groupes en novembre, puis quarts, demies et finale en décembre.</p><div class="card" style="overflow:hidden">${cup.map((g) => `<div class="mini" data-nba="${g.id}"><div class="t">${g.completed ? 'Fin' : fTime.format(new Date(g.date))}<br><span class="small muted">${fShort.format(new Date(g.date))}</span></div><div class="n">${img(g.a.logo)}${esc(g.a.abbr)} ${g.completed ? `<b>${g.as}</b>` : ''} <span class="muted">@</span> ${img(g.h.logo)}${esc(g.h.abbr)} ${g.completed ? `<b>${g.hs}</b>` : ''}</div><span class="tag">${esc((g.note || '').replace('NBA Cup - ', '').replace('Group Play', 'Groupes').replace('Quarterfinal', 'Quart').replace('Semifinal', 'Demi').replace('Championship', 'Finale'))}</span></div>`).join('')}</div>` : '<div class="card empty">Pas de match de NBA Cup cette saison pour le moment.</div>';
  } else if (nbaStand === 'po') {
    const bySeries = new Map();
    for (const g of NB.playoffs || []) { const k = [g.h.id, g.a.id].sort().join('-'); if (!bySeries.has(k)) bySeries.set(k, []); bySeries.get(k).push(g); }
    body = bySeries.size ? [...bySeries.values()].map((gs) => { const l = gs[gs.length - 1]; return `<div class="card pad section"><div class="row-between"><b style="display:flex;gap:8px;align-items:center">${img(l.h.logo)}${esc(l.h.short)} – ${esc(l.a.short)}${img(l.a.logo)}</b><span class="tag brand">${esc(l.series?.summary || '')}</span></div><div class="small muted" style="margin-top:6px">${gs.map((g) => g.completed ? `${g.a.abbr} ${g.as}-${g.hs} ${g.h.abbr}` : fDayShort.format(new Date(g.date))).join(' · ')}</div></div>`; }).join('') : '<div class="card empty">🏆 Les playoffs commencent mi-avril. Le tableau des séries s\'affichera ici.</div>';
  }
  view.innerHTML = `<h2>🏆 Classements NBA</h2><div class="filters"><div class="seg-scroll segmented">${seg('est', 'Est')}${seg('ouest', 'Ouest')}${seg('forme', 'Forme')}${seg('def', 'Défenses')}${seg('lead', 'Joueurs')}${seg('cup', 'NBA Cup')}${seg('po', 'Playoffs')}</div></div>${body}`;
  view.querySelectorAll('[data-nbst]').forEach((b) => b.onclick = () => { nbaStand = b.dataset.nbst; haptic('tick'); render(); });
  view.querySelectorAll('[data-defst]').forEach((b) => b.onclick = () => { nbaDefStat = b.dataset.defst; render(); });
  view.querySelectorAll('[data-defpos]').forEach((b) => b.onclick = () => { nbaDefPos = b.dataset.defpos; haptic('tick'); render(); });
}
function renderNbaPerf() {
  const done = Object.values(NBH).filter((h) => h.result).sort((a, b) => a.date.localeCompare(b.date));
  const picks = done.flatMap((h) => h.picks.filter((p) => p.win != null).map((p) => ({ ...p, date: h.date })));
  const props = done.flatMap((h) => (h.props || []).filter((p) => p.win != null).map((p) => ({ ...p, date: h.date })));
  const agg = (arr) => ({ n: arr.length, w: arr.filter((p) => p.win).length, ann: arr.reduce((t, p) => t + p.p, 0) / (arr.length || 1), gain: arr.reduce((t, p) => t + (p.win ? 10 * p.odds - 10 : -10), 0) });
  const types = [['🏆 Vainqueur', picks.filter((p) => p.type === 'ML')], ['🔢 Total de points (retiré)', picks.filter((p) => p.type === 'TOT')],
    ['⛹️ Points', props.filter((p) => p.stat === 'pts')], ['🙌 Rebonds', props.filter((p) => p.stat === 'reb')], ['🎯 Passes', props.filter((p) => p.stat === 'ast')], ['👌 3 points', props.filter((p) => p.stat === 'tpm')], ['➕ Combinés', props.filter((p) => ['pr', 'pa', 'ra', 'pra'].includes(p.stat))], ['🖐️ Interceptions · contres', props.filter((p) => p.stat === 'stl' || p.stat === 'blk')], ['✌️ Double-double', props.filter((p) => p.stat === 'dd' || p.stat === 'td')]]
    .map(([l, a]) => [l, agg(a)]).filter(([, a]) => a.n);
  const cb = Object.values(NBC).filter((c) => c.result), cbw = cb.filter((c) => c.result.win).length;
  const cbGain = cb.reduce((t, c) => t + (c.result.win ? 10 * c.odds - 10 : -10), 0), mlGain = agg(picks.filter((p) => p.type === 'ML')).gain;
  const eur = (v) => `<b class="${v >= 0 ? 'up' : 'down'}">${v >= 0 ? '+' : ''}${v.toFixed(2).replace('.', ',')} €</b>`;
  // réussite semaine par semaine (vainqueurs + totaux + joueurs)
  const weeks = new Map(); for (const p of [...picks, ...props]) { const k = isoWeek(p.date); const w = weeks.get(k) || { n: 0, w: 0 }; w.n++; if (p.win) w.w++; weeks.set(k, w); }
  const wk = [...weeks].sort((a, b) => a[0].localeCompare(b[0])).slice(-12);
  const chart = wk.length ? `<div class="card pad"><div class="wk-chart">${wk.map(([k, w]) => `<div class="wk"><span class="wk-v">${Math.round(100 * w.w / w.n)}%</span><i style="height:${Math.max(6, 100 * w.w / w.n)}%;background:${w.w / w.n >= 0.6 ? 'var(--win)' : w.w / w.n >= 0.5 ? 'var(--gold)' : 'var(--lose)'}"></i><small>S${k.split('-S')[1]}</small></div>`).join('')}</div><p class="note" style="margin:8px 0 0">Part des pronos gagnés chaque semaine (tous types).</p></div>` : '';
  const cal = NBP?.calibration ? Object.entries(NBP.calibration).sort().map(([k, c]) => `<tr><td class="l">${pct(c.announced)}</td><td><b>${pct(c.real)}</b></td><td>${c.n}</td></tr>`).join('') : '';
  view.innerHTML = `<h2>📈 Bilan NBA</h2>
    <div class="kpis"><div class="card kpi"><div><div class="v">${eur(cbGain)}</div><div class="l">Si tu avais misé 10 € sur chaque combiné du jour (${cbw}/${cb.length} gagnés)</div></div></div>
      <div class="card kpi"><div><div class="v">${eur(mlGain)}</div><div class="l">Si tu avais misé 10 € sur chaque prono vainqueur</div></div></div></div>
    <h3>Réussite par type de pari</h3>
    ${types.length ? `<div class="card table-wrap"><table><thead><tr><th class="l">Type</th><th>Gagnés</th><th>Réussite</th><th>Annoncé</th><th>10 €/pari</th></tr></thead><tbody>${types.map(([l, a]) => `<tr><td class="l">${l}</td><td>${a.w}/${a.n}</td><td><b>${pct(a.w / a.n)}</b></td><td class="muted">${pct(a.ann)}</td><td>${eur(a.gain)}</td></tr>`).join('')}</tbody></table></div>
      <p class="note">« Annoncé » = la proba moyenne donnée avant les matchs. Si « Réussite » est proche, le modèle est honnête. Les paris joueurs sont suivis depuis le 1er décembre.</p>` : '<p class="note">Le suivi démarre : les pronos sont enregistrés avant chaque match et corrigés le matin.</p>'}
    ${chart ? '<h3>Semaine par semaine</h3>' + chart : ''}
    ${cal ? `<h3>Test sur les saisons passées (${NBP.after?.n || ''} matchs)</h3><div class="card table-wrap"><table><thead><tr><th class="l">Annoncé</th><th>Réellement passé</th><th>Matchs</th></tr></thead><tbody>${cal}</tbody></table></div>
    <p class="note">Sur 2 saisons, le modèle trouve le bon vainqueur ${NBP.after?.acc ?? '?'} % du temps, et ses pourcentages sont fiables. Les paris joueurs ont été testés sur 550 000 paris passés. Réglé automatiquement chaque lundi.</p>` : ''}`;
}

// ---------- fiche d'un match NBA ----------
function openNbaGame(id) {
  const g0 = NB.games.find((x) => x.id === id) || null;
  let sub = g0 && g0.state !== 'pre' ? 'live' : 'pronos';
  modalId = 'nba:' + id;
  const body = $('#modalBody');
  modalDraw = () => {
    const g = NB.games.find((x) => x.id === id);
    if (!g) { body.innerHTML = '<div class="fiche-body"><div class="card empty">Match introuvable.</div></div>'; if (!g0) fetchNbaLive({ id }).then(() => {}); return; }
    const tabs = [...(g.state !== 'pre' ? [['live', g.state === 'in' ? '● Direct' : 'Feuille de match']] : []), ['pronos', 'Vainqueur'], ['joueurs', 'Joueurs'], ['duel', 'Duel'], ['infos', 'Blessés & cinq']];
    const mid = g.state === 'pre' ? `<b>${fTime.format(new Date(g.date))}</b><small>${fDayShort.format(new Date(g.date))}</small>` : `<b>${g.hs} - ${g.as}</b><small>${g.state === 'in' ? `<i class="dot-live"></i> QT${g.period} ${esc(g.clock || '')}` : esc(g.detail || 'Terminé')}</small>`;
    body.innerHTML = `<div class="fiche-head nba-head"><div class="comp">🏀 NBA${g.cup ? ' · NBA Cup' : ''} · ${fDay.format(new Date(g.date))}</div><div class="head-fav"></div>
      <div class="fiche-teams"><div class="t"><span class="crest">${img(g.h.logo, '')}</span>${esc(g.h.short)}<small style="opacity:.85">${esc(g.rec?.h?.all || '')} · dom. ${esc(g.rec?.h?.home || '')}</small></div><div class="mid">${mid}</div><div class="t"><span class="crest">${img(g.a.logo, '')}</span>${esc(g.a.short)}<small style="opacity:.85">${esc(g.rec?.a?.all || '')} · ext. ${esc(g.rec?.a?.road || '')}</small></div></div></div>
      <div class="fiche-body"><div class="subtabs">${tabs.map(([k, l]) => `<button data-sub="${k}" class="${k === sub ? 'active' : ''}">${l}</button>`).join('')}</div>
      <div>${({ live: nbaFicheLive, pronos: nbaFichePronos, duel: nbaFicheDuel, joueurs: nbaFicheJoueurs, infos: nbaFicheInfos })[sub](g)}</div></div>`;
    body.querySelectorAll('[data-sub]').forEach((b) => b.onclick = () => { sub = b.dataset.sub; modalDraw(); });
    if (sub === 'live') fetchNbaLive(g);
  };
  modalDraw();
  const modal = $('#modal'); modal.hidden = false; document.body.style.overflow = 'hidden';
  $('.sheet').scrollTop = 0; $('.sheet').style.transform = '';
  try { history.pushState({ fiche: id }, ''); } catch (e) {}
}
function nbaFichePronos(g) {
  const p = g.pred, add = (id) => (g.state === 'pre' ? `<button class="add" data-add="${esc(id)}">+</button>` : '');
  const pickLine = (x) => `<div class="pick-card"><div><div class="k">${NBA_TYPES[x.type]}</div><b>${esc(x.label)}</b></div><div style="display:flex;align-items:center;gap:10px"><div style="text-align:right">${conf(nbaStars(x.p))}<div class="small" style="margin-top:3px"><b>${pct(x.p)}</b> · ${odd(x.odds)}${x.est ? '≈' : ''}</div>${nbaVerdict(g, x.type)}</div>${add(`nba|${g.id}|${x.type}|${x.key}`)}</div></div>`;
  const mp = g.picks[0];
  return `<div class="card pad section nb-verdict"><div class="eyebrow">Notre prono</div><div class="row-between"><div><b class="nb-pick">${esc(mp.label)}</b><div style="margin-top:6px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">${confTag(mp.p)}<span class="solid-odd">${odd(mp.odds)}${mp.est ? '≈' : ''}</span>${nbaVerdict(g, 'ML')}</div></div><div class="nb-big">${pctN(mp.p)}<span>%</span></div></div><div class="fs-bar"><i style="width:${pctN(mp.p)}%"></i></div><p style="margin:0">${esc(g.why)}</p></div>
        <div class="card pad section"><h3 style="margin-top:0">Vainqueur (prolongation incluse)</h3><div class="mk">${mkRow(esc(g.h.short), p.pH, g.oddsFr?.ml?.[0], '', 'var(--home)')}${mkRow(esc(g.a.short), 1 - p.pH, g.oddsFr?.ml?.[1], '', 'var(--away)')}</div>
      <p class="note">Écart prévu : ${esc(p.margin >= 0 ? g.h.short : g.a.short)} de ${Math.abs(p.margin).toFixed(1).replace('.', ',')} points · calcul : ${esc(p.src)}${p.espn ? ` · prédiction ESPN : ${pct(p.espn.h)} / ${pct(p.espn.a)}` : ''}</p>
      <h3>Total de points <span class="small muted">(info, plus proposé en pari)</span></h3><div class="mk">${mkRow(`Plus de ${String(p.tLine).replace('.', ',')}`, p.pOver, g.oddsFr?.total?.[0])}${mkRow(`Moins de ${String(p.tLine).replace('.', ',')}`, 1 - p.pOver, g.oddsFr?.total?.[1], '', 'var(--draw)')}</div>
      <p class="note">Total attendu ≈ ${Math.round(p.total)} points${g.odds?.total ? ` · ligne du bookmaker ${String(g.odds.total.line).replace('.', ',')}` : ''}. Cotes : estimation France${g.odds?.src ? ` d'après ${esc(g.odds.src)}` : ' (pas encore de cotes : elles arrivent le jour du match)'}.</p></div>`;
}
// duel : les deux équipes côte à côte (forme, attaque, défense, repos)
function nbaFicheDuel(g) {
  const f = (s) => { const l = (g.form[s] || []).slice(0, 10); const sc = l.map((x) => String(x.s).split('-').map(Number)); const n = sc.length || 1;
    return { w: l.filter((x) => x.w).length, n: l.length, pf: sc.reduce((t, x) => t + x[0], 0) / n, pa: sc.reduce((t, x) => t + x[1], 0) / n }; };
  const H = f('h'), A = f('a'), D = NB.defense || {};
  const rank = (id, k) => { const arr = Object.values(D).map((d) => d[k]).sort((a, b) => a - b); return D[id] ? arr.indexOf(D[id][k]) + 1 : null; };
  const row = (label, a, b, fmtv = (v) => v, better = 'high') => { const na = +a, nb = +b, tot = Math.abs(na) + Math.abs(nb) || 1; const la = better === 'high' ? na > nb : na < nb, lb = better === 'high' ? nb > na : nb < na;
    return `<div class="st-row"><div class="st-v ${la ? 'lead' : ''}">${fmtv(a)}</div><div class="st-mid"><div class="st-lab">${label}</div><div class="st-bar"><i style="width:${(Math.abs(na) / tot) * 100}%"></i><i style="width:${(Math.abs(nb) / tot) * 100}%"></i></div></div><div class="st-v ${lb ? 'lead' : ''}">${fmtv(b)}</div></div>`; };
  const f1 = (v) => String((+v).toFixed(1)).replace('.', ',');
  const r = g.pred.rest;
  const rk = (k) => { const a = rank(g.h.id, k), b = rank(g.a.id, k); return a && b ? row('Défense ' + { pts: 'points', reb: 'rebonds', ast: 'passes', tpm: '3 pts' }[k] + ' (rang)', a, b, (v) => v + 'e', 'low') : ''; };
  return `<div class="card pad section"><div class="row-between duel-head"><span>${img(g.h.logo, 'logo', 'width:22px;height:22px')} <b>${esc(g.h.abbr)}</b></span><span class="small muted">10 derniers matchs</span><span><b>${esc(g.a.abbr)}</b> ${img(g.a.logo, 'logo', 'width:22px;height:22px')}</span></div>
    ${row('Victoires', H.w, A.w, (v) => v + '/10')}
    ${row('Points marqués', H.pf, A.pf, f1)}
    ${row('Points encaissés', H.pa, A.pa, f1, 'low')}
    ${row('Écart moyen', H.pf - H.pa, A.pf - A.pa, (v) => (v > 0 ? '+' : '') + f1(v))}
    ${row('Force (Elo)', g.pred.elo[0], g.pred.elo[1])}
    ${row('Jours de repos', r.h ?? 0, r.a ?? 0, (v) => (v >= 3 ? '3+' : v))}</div>
    <div class="card pad section"><h3 style="margin-top:0">🛡️ Défenses cette saison</h3>${rk('pts')}${rk('reb')}${rk('ast')}${rk('tpm')}
    <p class="note" style="margin-bottom:0">1er = meilleure défense de la NBA, 30e = la plus faible. Une défense faible fait monter les stats des joueurs adverses.</p></div>`;
}
function nbaFicheJoueurs(g) {
  const side = (s) => { const best = new Map();
    for (const p of g.props) { if (p.team !== s || p.odds < 1.3) continue; const k = p.pid + p.stat, c = best.get(k), r = propRates(p).l10 || 0; if (!c || r > (propRates(c).l10 || 0) || (r === (propRates(c).l10 || 0) && p.odds > c.odds)) best.set(k, p); }
    const list = [...best.values()].sort((a, b) => (propRates(b).l10 || 0) - (propRates(a).l10 || 0) || b.p - a.p).slice(0, 12);
    return '<div class="list-head nb-team-h">' + img(g[s].logo, '') + esc(g[s].short) + '</div>' + (list.length ? list.map((p) => nbaPropRow(p, g, 'l10')).join('') : '<div class="card empty">Pas de paris joueurs.</div>'); };
  if (g.state !== 'pre') fetchNbaLive(g);
  return side('a') + side('h') + '<p class="note">Pour chaque joueur et chaque stat, la ligne (cote 1,30 minimum) qui passe le plus souvent sur ses 10 derniers matchs. Touche un joueur pour sa fiche. Cotes ≈ estimées.</p>';
}
function nbaFicheInfos(g) {
  const r = g.pred.rest;
  const restTxt = (s) => { const d = r[s], b2b = r[s === 'h' ? 'b2bH' : 'b2bA']; return b2b ? '<span class="tag big">😴 2e match en 2 soirs</span>' : `<span class="tag">${d >= 3 ? '3 jours ou plus' : d + ' jour' + (d > 1 ? 's' : '')} de repos</span>`; };
  const inj = (s) => g.injuries[s].length ? g.injuries[s].map((i) => `<div class="abs-row"><span class="tag ${i.status === 'Out' ? 'lose' : 'big'}">${esc(STATUS_FR[i.status] || i.status)}</span><div><b>${esc(i.name)}</b><div class="small muted">${i.ppg ? String(i.ppg).replace('.', ',') + ' pts/match' : ''}${i.info ? ' · ' + esc(i.info) : ''}</div></div></div>`).join('') : '<div class="small muted">Aucun blessé signalé.</div>';
  const form = (s) => `<div class="form">${(g.form[s] || []).slice(0, 10).map((x) => `<b class="${x.w ? 'W' : 'L'}" title="${x.home ? 'vs' : '@'} ${esc(x.opp)} ${esc(x.s)}">${x.w ? 'V' : 'D'}</b>`).join('')}</div>`;
  const five = (s) => (g.starters?.[s] || []).map((p) => '<div class="five">' + img(p.head, 'logo', 'width:30px;height:30px;border-radius:50%;object-fit:cover;background:var(--surface-2)') + '<div><b>' + esc(p.name) + '</b><small>' + esc(p.pos || '') + ' · ' + String(p.pts).replace('.', ',') + ' pts' + (p.changed ? ' · <span class="up">nouveau</span>' : '') + '</small></div></div>').join('') || '<div class="small muted">Non disponible.</div>';
  const startersHtml = g.state === 'pre' && g.starters ? '<div class="card pad section"><h3 style="margin-top:0">🏀 Cinq de départ probable</h3><div class="five-grid"><div><div class="five-team">' + img(g.h.logo, 'logo', 'width:18px;height:18px') + esc(g.h.abbr) + '</div>' + five('h') + '</div><div><div class="five-team">' + img(g.a.logo, 'logo', 'width:18px;height:18px') + esc(g.a.abbr) + '</div>' + five('a') + '</div></div><p class="note" style="margin-bottom:0">Selon les titulaires du dernier match, sans les absents. Le cinq officiel est connu au début du match (onglet Direct).</p></div>' : '';
  return startersHtml + `<div class="card pad section"><h3 style="margin-top:0">😴 Repos ${info('repos')}</h3>
      <div class="row-between" style="margin:6px 0"><span style="display:flex;gap:8px;align-items:center;font-weight:600">${img(g.h.logo, 'logo', 'width:20px;height:20px')}${esc(g.h.short)}</span>${restTxt('h')}</div>
      <div class="row-between" style="margin:6px 0"><span style="display:flex;gap:8px;align-items:center;font-weight:600">${img(g.a.logo, 'logo', 'width:20px;height:20px')}${esc(g.a.short)}</span>${restTxt('a')}</div></div>
    <div class="card pad section"><h3 style="margin-top:0">🚑 Blessés (officiel)</h3><div style="margin:8px 0 4px"><b>${esc(g.h.short)}</b></div>${inj('h')}<div style="margin:12px 0 4px"><b>${esc(g.a.short)}</b></div>${inj('a')}</div>
    <div class="card pad section"><h3 style="margin-top:0">Forme (10 derniers matchs)</h3>
      <div class="row-between" style="margin:8px 0"><span style="font-weight:600">${esc(g.h.short)}</span>${form('h')}</div><div class="row-between" style="margin:8px 0"><span style="font-weight:600">${esc(g.a.short)}</span>${form('a')}</div></div>
    <div class="card section table-wrap"><table><thead><tr><th class="l">Bilan</th><th>${esc(g.h.abbr)}</th><th>${esc(g.a.abbr)}</th></tr></thead><tbody>
      <tr><td class="l">Saison</td><td>${esc(g.rec?.h?.all || '–')}</td><td>${esc(g.rec?.a?.all || '–')}</td></tr>
      <tr><td class="l">À domicile</td><td>${esc(g.rec?.h?.home || '–')}</td><td>${esc(g.rec?.a?.home || '–')}</td></tr>
      <tr><td class="l">À l'extérieur</td><td>${esc(g.rec?.h?.road || '–')}</td><td>${esc(g.rec?.a?.road || '–')}</td></tr>
      <tr><td class="l">Force (Elo)</td><td><b>${g.pred.elo[0]}</b></td><td><b>${g.pred.elo[1]}</b></td></tr></tbody></table></div>
    <div class="card pad section"><h3 style="margin-top:0">Confrontations cette saison</h3>${g.h2h.length ? g.h2h.map((x) => `<div class="row-between" style="padding:5px 0"><span class="small muted">${fShort.format(new Date(x.d))}</span><span>${esc(x.a)} <b>${x.as}-${x.hs}</b> ${esc(x.h)}</span></div>`).join('') : '<span class="small muted">Pas encore de confrontation.</span>'}</div>`;
}
// Feuille de match en direct (quart-temps, joueurs, stats d'équipe)
async function fetchNbaLive(g) {
  if (g._busy || (g._live && Date.now() - g._live.ts < 25e3)) return;
  g._busy = true;
  try {
    const s = await fetch(`${NBA_API}/summary?event=${g.id}`).then((r) => r.json());
    const comp = s.header?.competitions?.[0];
    const q = {}; for (const c of comp?.competitors || []) q[c.homeAway === 'home' ? 'h' : 'a'] = (c.linescores || []).map((x) => x.displayValue ?? x.value);
    const teams = {}; for (const tp of s.boxscore?.players || []) { const side = tp.team.id === g.h.id ? 'h' : 'a'; const st = tp.statistics?.[0]; if (!st) continue; const ix = (n) => st.names.indexOf(n); teams[side] = (st.athletes || []).filter((a) => !a.didNotPlay && a.stats?.length).map((a) => ({ id: a.athlete.id, tpm: parseInt(a.stats[ix('3PT')]) || 0, name: a.athlete.shortName || a.athlete.displayName, head: a.athlete.headshot?.href, starter: a.starter, min: a.stats[ix('MIN')], pts: +a.stats[ix('PTS')], reb: +a.stats[ix('REB')], ast: +a.stats[ix('AST')], stl: +a.stats[ix('STL')] || 0, blk: +a.stats[ix('BLK')] || 0, fg: a.stats[ix('FG')], tp: a.stats[ix('3PT')] })).sort((x, y) => y.pts - x.pts); }
    const ts = {}; for (const t of s.boxscore?.teams || []) { const side = t.team.id === g.h.id ? 'h' : 'a'; ts[side] = Object.fromEntries((t.statistics || []).map((x) => [x.name, x.displayValue])); }
    g._live = { ts: Date.now(), q, teams, stats: ts };
  } catch (e) { g._live = g._live || { ts: Date.now(), q: {}, teams: {}, stats: {} }; }
  g._busy = false;
  if (modalDraw && (modalId === 'nba:' + g.id || String(modalId).startsWith('nbap:' + g.id + ':'))) { const sh = $('.sheet'), top = sh.scrollTop; modalDraw(); sh.scrollTop = top; }
  else nbaSoftRender();
}
function nbaFicheLive(g) {
  const L = g._live; if (!L) return '<div class="card pad empty"><div class="spinner"></div>Chargement de la feuille de match…</div>';
  const nQ = Math.max(L.q.h?.length || 0, L.q.a?.length || 0, 4);
  const qh = Array.from({ length: nQ }, (_, i) => i < 4 ? 'QT' + (i + 1) : 'Prol.' + (i - 3));
  const statRow = (k, label) => { const a = parseFloat(L.stats.h?.[k]), b = parseFloat(L.stats.a?.[k]); if (isNaN(a) && isNaN(b)) return ''; const tot = (a || 0) + (b || 0) || 1; return `<div class="st-row"><div class="st-v ${a > b ? 'lead' : ''}">${esc(L.stats.h?.[k] ?? '–')}</div><div class="st-mid"><div class="st-lab">${label}</div><div class="st-bar"><i style="width:${(a / tot) * 100}%"></i><i style="width:${(b / tot) * 100}%"></i></div></div><div class="st-v ${b > a ? 'lead' : ''}">${esc(L.stats.a?.[k] ?? '–')}</div></div>`; };
  const players = (s) => `<div class="card section" style="overflow:hidden"><div class="list-head">${img(g[s].logo, '')}${esc(g[s].short)}</div><div class="player headrow" style="grid-template-columns:minmax(0,1fr) repeat(4,auto)"><span>Joueur</span><span>MIN</span><span>PTS</span><span>REB</span><span>PD</span></div>
    ${(L.teams[s] || []).slice(0, 10).map((p) => `<div class="player" style="grid-template-columns:minmax(0,1fr) repeat(4,auto)"><div class="pn"><b>${esc(p.name)}</b>${p.starter ? '' : ' <small style="display:inline" class="muted">(remp.)</small>'}<small>Tirs ${esc(p.fg || '')} · 3 pts ${esc(p.tp || '')}</small></div><span class="o">${esc(p.min || '')}</span><span class="v">${p.pts}</span><span class="o">${p.reb}</span><span class="o">${p.ast}</span></div>`).join('') || '<div class="empty">Pas encore de stats.</div>'}</div>`;
  return `${g.state === 'in' ? '<p class="note"><i class="dot-live"></i> Mis à jour automatiquement toutes les 30 secondes.</p>' : ''}
    <div class="card section table-wrap"><table><thead><tr><th class="l">Équipe</th>${qh.map((x) => `<th>${x}</th>`).join('')}<th>Total</th></tr></thead><tbody>
      ${['h', 'a'].map((s) => `<tr><td class="l"><div class="team">${img(g[s].logo)}<span>${esc(g[s].abbr)}</span></div></td>${Array.from({ length: nQ }, (_, i) => `<td>${esc(L.q[s]?.[i] ?? '')}</td>`).join('')}<td><b>${s === 'h' ? g.hs ?? '' : g.as ?? ''}</b></td></tr>`).join('')}</tbody></table></div>
    <div class="card pad section"><h3 style="margin-top:0">Stats d'équipe</h3>${statRow('fieldGoalPct', 'Tirs réussis %')}${statRow('threePointFieldGoalPct', '3 points %')}${statRow('totalRebounds', 'Rebonds')}${statRow('assists', 'Passes décisives')}${statRow('turnovers', 'Balles perdues')}${statRow('steals', 'Interceptions')}</div>
    ${players('h')}${players('a')}`;
}

// ---------- scores NBA en direct (toutes les 30 s quand des matchs sont en cours ou proches) ----------
let nbaTimer = null;
const etDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(d)).replace(/-/g, '');
async function nbaLive() {
  clearTimeout(nbaTimer);
  if (!NB || document.hidden) { nbaTimer = setTimeout(nbaLive, 60e3); return; }
  const now = Date.now();
  const cands = NB.games.filter((g) => g.state === 'in' || (!g.completed && Date.parse(g.date) - now < 15 * 60e3 && now - Date.parse(g.date) < 4 * 3600e3));
  if (cands.length) {
    let changed = false;
    for (const d of new Set(cands.map((g) => etDay(g.date)))) {
      const j = await fetch(`${NBA_API}/scoreboard?dates=${d}`).then((r) => r.json()).catch(() => null);
      for (const e of j?.events || []) {
        const g = NB.games.find((x) => x.id === e.id); if (!g) continue;
        const c = e.competitions?.[0], h = c?.competitors?.find((x) => x.homeAway === 'home'), a = c?.competitors?.find((x) => x.homeAway === 'away'), st = e.status?.type || {};
        const upd = { state: st.state, completed: !!st.completed, detail: st.shortDetail, period: e.status?.period, clock: e.status?.displayClock, hs: h?.score != null ? +h.score : g.hs, as: a?.score != null ? +a.score : g.as };
        if (JSON.stringify(upd) !== JSON.stringify({ state: g.state, completed: g.completed, detail: g.detail, period: g.period, clock: g.clock, hs: g.hs, as: g.as })) { Object.assign(g, upd); changed = true; }
      }
    }
    if (changed && SPORT === 'nba') {
      if (modalDraw && String(modalId).startsWith('nba:')) { const g = NB.games.find((x) => 'nba:' + x.id === modalId); if (g) { g._live = null; fetchNbaLive(g); } }
      if (!document.activeElement || !/INPUT|SELECT/.test(document.activeElement.tagName)) { if (['matchs', 'semaine'].includes(state.tab)) render(); }
    }
  }
  for (const g of NB.games) if (g.state === 'in' || (g.completed && !g._live && now - Date.parse(g.date) < 14 * 3600e3)) fetchNbaLive(g);
  nbaTimer = setTimeout(nbaLive, cands.length ? 30e3 : 5 * 60e3);
}

function renderNba() {
  if (!NB) { view.innerHTML = '<div class="skeleton"><i></i><i></i><i></i></div>'; return; }
  if (state.tab === 'semaine') { state.tab = 'matchs'; document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === 'matchs')); }
  ({ matchs: renderNbaMatchs, semaine: renderNbaSemaine, combis: renderNbaCombis, joueurs: renderNbaJoueurs, classements: renderNbaClassements, perf: renderNbaPerf })[state.tab]();
}

// ---------- navigation ----------
function render() {
  updatePill();
  if (!M) return;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
  if (SPORT === 'bk') { BETS.render(); updateMyCount(); return; }
  if (SPORT === 'nba') { renderNba(); updateMyCount(); return; }
  ({ matchs: renderMatchs, semaine: renderSemaine, combis: renderCombis, joueurs: renderJoueurs, classements: renderClassements, perf: renderPerf })[state.tab]();
  updateMyCount();
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-sport]'); if (b) setSport(b.dataset.sport); });
$('#tabs').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; state.tab = b.dataset.tab; render(); window.scrollTo({ top: 0 }); };
view.addEventListener('click', (e) => {
  const ad = e.target.closest('[data-add]');
  if (ad) { addLeg(ad.dataset.add); ad.classList.add('added'); return; }
  const pp = e.target.closest('[data-pp]');
  if (pp && !e.target.closest('button,select,input')) { const [gid, pid, st, ln] = pp.dataset.pp.split('|'); openNbaPlayer(gid, pid, st, ln); return; }
  const nb = e.target.closest('[data-nba]');
  if (nb && !e.target.closest('button:not([data-nba])')) { openNbaGame(nb.dataset.nba); return; }
  const band = e.target.closest('[data-band]');
  if (band) { solidBand = band.dataset.band; render(); return; }
  const fv = e.target.closest('[data-fav]');
  if (fv) { e.stopPropagation(); toggleFav(fv.dataset.fav); render(); return; }
  // bouton « + Mon combiné » du combiné du jour (onglet Matchs ; l'onglet Combinés gère le sien)
  const add = e.target.closest('[data-addall]');
  if (add && state.tab !== 'combis') { const ids = add.dataset.addall.split(','); ids.forEach((id) => addLeg(id, true)); toast(`${ids.length} paris ajoutés à ton combiné`); updateMyCount(); return; }
  const c = e.target.closest('[data-id]'); if (c && !e.target.closest('input,select,button,label')) openMatch(c.dataset.id); });
$('#closeModal').onclick = () => animateClose();
$('#modalBody').addEventListener('click', (e) => {
  const fv = e.target.closest('[data-fav]');
  if (fv) { toggleFav(fv.dataset.fav); if (modalDraw) modalDraw(); render(); return; } const b = e.target.closest('[data-add]'); if (b) { addLeg(b.dataset.add); b.classList.add('added'); return; }
  const pp = e.target.closest('[data-pp]'); if (pp && !e.target.closest('button')) { const [gid, pid, st, ln] = pp.dataset.pp.split('|'); openNbaPlayer(gid, pid, st, ln); return; }
  const nb = e.target.closest('[data-nba]'); if (nb && String(modalId).startsWith('nbap:')) { openNbaGame(nb.dataset.nba); } });
$('#modal').onclick = (e) => { if (e.target.id === 'modal') animateClose(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
$('#themeBtn').onclick = () => {
  const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('theme', document.documentElement.dataset.theme); } catch (e) {}
};
// nouvelle version en ligne : le téléphone la prend tout seul (vérifie à chaque retour sur l’appli, puis recharge une fois)
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadSw = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadSw && !reloaded) { reloaded = true; location.reload(); } });
}


// =================== Aide, explications, gestes ===================
const buzz = (ms = 12) => haptic(ms >= 15 ? 'medium' : ms <= 8 ? 'tick' : 'light');

// Lexique : chaque terme a une explication courte (bouton « ? » et page Aide)
const GLOSSARY = {
  '1n2': ['Résultat 1N2', "Qui gagne le match : 1 = l'équipe à domicile, N = match nul, 2 = l'équipe à l'extérieur. Les % sont les chances calculées par le site."],
  dc: ['Double chance', "Tu gagnes sur 2 des 3 issues. Ex. « PSG ou nul » : gagné si PSG gagne OU fait match nul. Plus sûr, mais la cote est plus basse."],
  buts: ['Plus / moins de buts', "On compte les buts des deux équipes. « Plus de 2,5 buts » = au moins 3 buts dans le match. « Moins de 2,5 » = 0, 1 ou 2 buts."],
  btts: ['Les deux équipes marquent', "Gagné si chaque équipe marque au moins un but, quel que soit le score final."],
  cote: ['La cote', "Ce que te rapporte 1 € misé si tu gagnes. Cote 2,00 → 10 € misés rapportent 20 € (dont 10 € de gain). Plus la cote est basse, plus le pari est probable."],
  cotest: ['Cote ≈ (estimée)', "Quand le bookmaker ne donne pas la cote d'un pari, le site l'estime à partir de nos chances. Mets la vraie cote Betclic dans « Mon combiné » pour être exact."],
  confiance: ['Barres de confiance', "De 1 à 5 barres : notre niveau de confiance dans le prono. Vert vif = très sûr, vert clair = sûr, jaune = moyen, orange = risqué, rouge = très risqué."],
  combine: ['Combiné', "Plusieurs paris réunis : les cotes se multiplient, mais il faut que TOUS les paris passent. Le combiné du jour est le plus probable possible pour une cote d'environ 2."],
  solides: ['Paris à cote 1,20 – 1,80', "Pour chaque match, le pari le plus probable dont la cote est entre 1,20 et 1,80 : assez sûr, mais qui rapporte quand même. « 10 € → » = ce que tu touches si tu gagnes. « passé » = combien de fois ce genre de pari est vraiment passé sur les saisons précédentes."],
  quasi: ['Les quasi-sûrs', "Les paris annoncés à 80 % de chances ou plus. Le % « passé » montre combien de fois ce genre de pari est vraiment passé sur les saisons précédentes."],
  generateur: ['Générateur de combiné', "Choisis la cote que tu vises (curseur) et le nombre de paris (− / +) : le site cherche les paris les plus probables pour l'atteindre."],
  modele: ['Comment le site calcule', "Le site mélange les cotes des bookmakers (90 %) et notre modèle (10 %) : force des équipes (Elo), buts, tirs cadrés, forme. Il se règle tout seul chaque lundi."],
  forme: ['Forme V / N / D', "Les 5 derniers matchs de l'équipe : V = victoire, N = nul, D = défaite. Le plus récent est à gauche."],
  elo: ['Note de force (Elo)', "Un score de niveau mis à jour après chaque match : on gagne des points en battant des équipes fortes. 1500 = moyen, 1900+ = très fort."],
  repos: ['Repos et back-to-back', "En NBA, une équipe qui joue son 2e match en 2 soirs (back-to-back) est un peu moins forte. Sur 2 saisons, elle a gagné 46 % de ces matchs au lieu de 50 %. Le site compare aussi les jours de repos des deux équipes."],
  favoris: ['Favoris', "Touche ☆ sur un match pour le suivre : il apparaît en haut de l'onglet Matchs. Les favoris restent sur ton téléphone."],
};
const info = (key) => '<button class="info" data-info="' + key + '" aria-label="Explication">?</button>';
function showTip(key) {
  const g = GLOSSARY[key]; if (!g) return;
  let t = $('#tip');
  if (!t) { t = document.createElement('div'); t.id = 'tip'; t.className = 'tip-wrap'; document.body.appendChild(t); t.addEventListener('click', (e) => { if (e.target === t || e.target.closest('.tip-close')) t.classList.remove('show'); }); }
  t.innerHTML = '<div class="tip"><div class="tip-title">' + esc(g[0]) + '</div><p>' + esc(g[1]) + '</p><button class="btn-sm tip-close">Compris</button></div>';
  t.classList.add('show'); buzz(8);
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-info]'); if (b) { e.stopPropagation(); e.preventDefault(); showTip(b.dataset.info); } }, true);

// Page Aide : comment lire l'appli + lexique complet
function showHelp() {
  const body = $('#modalBody');
  modalDraw = null; modalId = null;
  body.innerHTML = '<div class="fiche-head help-head"><div class="comp">Aide</div><div style="font-size:22px;font-weight:900;margin-top:8px">Comment utiliser Layan Pronos</div></div>'
    + '<div class="fiche-body">'
    + '<div class="card pad section"><h3 style="margin-top:0">📱 L\'appli en 30 secondes</h3><ol class="help-steps">'
    + '<li><b>Matchs</b> : choisis un jour (ou glisse l\'écran à gauche / à droite). Chaque carte montre les chances de chaque équipe et notre prono.</li>'
    + '<li>Touche un match pour voir <b>la fiche</b> : pourquoi ce prono, stats, compos, buteurs, et le direct pendant le match.</li>'
    + '<li><b>🎯 Combiné du jour</b> et <b>paris à cote 1,20 – 1,80</b> en haut : nos paris les plus solides.</li>'
    + '<li><b>Combinés</b> : fabrique ton combiné (curseur de cote, nombre de paris) et garde-le dans « Mon combiné ».</li>'
    + '<li><b>Perf</b> : la réussite réelle du site, vérifiée match après match.</li>'
    + '<li>Tire l\'écran vers le bas pour actualiser. Glisse une fiche vers le bas pour la fermer.</li></ol></div>'
    + '<div class="card pad section"><h3 style="margin-top:0">📖 Lexique</h3>' + Object.values(GLOSSARY).map((g) => '<div class="gloss"><b>' + esc(g[0]) + '</b><p>' + esc(g[1]) + '</p></div>').join('') + '</div>'
    + '<div class="card pad section"><h3 style="margin-top:0">⚠️ Jouer responsable</h3><p class="small">Aucun prono n\'est sûr à 100 %. Ne mise que ce que tu peux perdre. 18+ · Joueurs Info Service : 09 74 75 13 13.</p>'
    + '<button class="btn-sm ghost" id="replayTour">Revoir la visite guidée</button></div></div>';
  $('#replayTour').onclick = () => { closeModal(); setTimeout(startTour, 250); };
  $('#modal').hidden = false; document.body.style.overflow = 'hidden'; $('.sheet').scrollTop = 0;
  try { history.pushState({ fiche: 'aide' }, ''); } catch (e) {}
}

// Visite guidée au premier lancement
const TOUR = [
  ['👋', 'Bienvenue sur Layan Pronos', "Le site calcule les chances de chaque match de foot à partir des cotes des bookmakers et de nos statistiques. Tout se met à jour tout seul."],
  ['📊', 'Lire un match', "Les 3 cases donnent les chances de victoire de chaque équipe et du nul. La case verte = l'issue la plus probable. Les petites barres = notre confiance : vert = sûr, rouge = risqué."],
  ['🎯', 'Nos meilleurs paris', "En haut de l'écran : le combiné du jour (le plus probable pour une cote d'environ 2) et les paris à cote 1,20 – 1,80, les plus probables qui rapportent quelque chose. Touche ☆ pour mettre un match en favori."],
  ['🧾', 'Ton combiné', "Ajoute des paris avec « + », remplace les cotes par celles de Betclic et vois tes gains possibles. Un « ? » à côté d'un mot = son explication. Bon match !"],
];
function startTour(i = 0) {
  let t = $('#tour');
  if (!t) { t = document.createElement('div'); t.id = 'tour'; t.className = 'tour-wrap'; document.body.appendChild(t); }
  const [ico, title, text] = TOUR[i], last = i === TOUR.length - 1;
  t.innerHTML = '<div class="tour"><div class="tour-ico">' + ico + '</div><h2>' + esc(title) + '</h2><p>' + esc(text) + '</p>'
    + '<div class="tour-dots">' + TOUR.map((_, k) => '<i class="' + (k === i ? 'on' : '') + '"></i>').join('') + '</div>'
    + '<div class="tour-btns"><button class="btn-sm ghost" id="tourSkip">' + (last ? 'Fermer' : 'Passer') + '</button><button class="btn-sm" id="tourNext">' + (last ? "C'est parti !" : 'Suivant') + '</button></div></div>';
  t.classList.add('show');
  const end = () => { t.classList.remove('show'); try { localStorage.setItem('tourVu', '1'); } catch (e) {} };
  $('#tourSkip').onclick = end;
  $('#tourNext').onclick = () => { buzz(8); if (last) end(); else startTour(i + 1); };
}

// Bulle flottante « Mon combiné » (accès rapide depuis tous les onglets)
function updatePill() {
  let p = $('#myPill');
  if (!p) { p = document.createElement('button'); p.id = 'myPill'; p.className = 'my-pill'; document.body.appendChild(p); p.onclick = () => { buzz(); if (SPORT === 'nba') setSport('foot'); state.tab = 'combis'; render(); setTimeout(() => { const h = [...document.querySelectorAll('h2')].find((x) => /Mon combiné/.test(x.textContent)); h?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60); }; }
  if (!my.length || state.tab === 'combis' || SPORT === 'bk' || !M) { p.hidden = true; return; }
  const total = my.reduce((t, x) => t * (Number(x.odds) || 1), 1);
  p.hidden = false; p.innerHTML = '🧾 <b>' + my.length + '</b> pari' + (my.length > 1 ? 's' : '') + ' · cote <b>' + odd(total) + '</b>';
}

// Gestes : glisser à gauche/droite = changer de jour (onglet Matchs) ; tirer vers le bas = actualiser
(() => {
  let x0 = null, y0 = 0, pull = 0;
  const ind = document.createElement('div'); ind.className = 'ptr'; ind.innerHTML = '<span>↓</span>'; document.body.appendChild(ind);
  view.addEventListener('touchstart', (e) => { if (e.touches.length !== 1) { x0 = null; return; } x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; pull = 0; }, { passive: true });
  view.addEventListener('touchmove', (e) => {
    if (x0 == null) return;
    const dy = e.touches[0].clientY - y0;
    if (window.scrollY <= 0 && dy > 0 && Math.abs(e.touches[0].clientX - x0) < 40) { pull = dy; ind.style.transform = 'translate(-50%,' + Math.min(70, dy / 2) + 'px)'; ind.style.opacity = Math.min(1, dy / 120); if ((dy > 120) !== ind.classList.contains('ready')) haptic(dy > 120 ? 'medium' : 'tick'); ind.classList.toggle('ready', dy > 120); }
  }, { passive: true });
  view.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
    ind.style.transform = ''; ind.style.opacity = 0; ind.classList.remove('ready');
    if (pull > 120) { buzz(15); toast('Actualisation…'); load().then(() => toast('À jour ✓')).catch(() => toast('Pas de connexion')); x0 = null; return; }
    // changement de jour : geste horizontal net, pas dans une zone qui défile déjà horizontalement
    if (SPORT !== 'bk' && state.tab === 'matchs' && !state.q && Math.abs(dx) > 70 && Math.abs(dy) < 50 && !e.target.closest('.days, .chips, .table-wrap, input, select')) {
      const days = [...new Set(M.matches.map((m) => dayKey(m.date)))].sort();
      const i = days.indexOf(state.day), j = i + (dx < 0 ? 1 : -1);
      if (j >= 0 && j < days.length) { state.day = days[j]; buzz(8); render(); window.scrollTo({ top: 0 }); view.classList.remove('slide-l', 'slide-r'); void view.offsetWidth; view.classList.add(dx < 0 ? 'slide-l' : 'slide-r'); }
    }
    x0 = null;
  });
})();

load().then(() => { try { if (!localStorage.getItem('tourVu')) setTimeout(startTour, 600); } catch (e) {} }).catch((e) => { view.innerHTML = `<div class="card empty">Impossible de charger les données (${esc(e.message)}).</div>`; });
$('#helpBtn').onclick = () => showHelp();
