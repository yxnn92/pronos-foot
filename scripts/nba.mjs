// Mise à jour NBA : matchs de la nuit, pronos (vainqueur, total, joueurs), blessés, combiné du jour,
// résumé de la nuit, classements, NBA Cup / playoffs. Lancé par GitHub (aucune IA, 0 crédit).
import path from 'node:path';
import { NBA, CACHE, ROOT, NBA_PARAMS as P, getJSON, readJSON, writeJSON, loadGames, runModel, phi, overProb, r3 } from './nba-lib.mjs';
import { collectBoxes } from './nba-box.mjs';
import { findBetclic } from './betclic-lib.mjs';

const DATA = path.join(ROOT, 'data');
const NOW = Date.now(), H = 3600e3, D = 24 * H;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), '[NBA]', ...a);
const r2 = (x) => Math.round(x * 100) / 100;
const FR_PAYOUT = 0.91; // taux de retour des bookmakers français
const FR_PROP = 0.85; // paris joueurs : les bookmakers français prennent une marge plus forte (≈ 15 %) qu'au vainqueur
const propOdds = (p) => r2(Math.max(1.01, FR_PROP / Math.max(0.01, p)));
const frOdds = (p) => r2(Math.max(1.01, FR_PAYOUT / Math.max(0.01, p)));
const amToDec = (s) => { if (s == null || s === '') return null; if (s === 'EVEN') return 2; const v = parseFloat(String(s).replace('+', '')); return isFinite(v) && v ? (v > 0 ? 1 + v / 100 : 1 + 100 / -v) : null; };
const fair2 = (a, b) => { const x = 1 / a, y = 1 / b; return [x / (x + y), y / (x + y)]; };
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; await fn(items[k]); } })); }
const parisDay = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(t));
const nightKey = (date) => parisDay(Date.parse(date) - 10 * H); // un match à 2h du matin appartient à la soirée de la veille
// Réglages mesurés sur les matchs passés (scripts/nba-props-backtest.mjs → data/nba-props-params.json)
const PP = readJSON(path.join(ROOT, 'data', 'nba-props-params.json'), {});
const PROPS0 = { w10: 0.3, sdMult: { pts: 0.75, reb: 0.55, ast: 0.55, tpm: 0.55, stl: 1, blk: 1, pr: 1, pa: 1, ra: 1, pra: 1 }, shift: { pts: 0.3, reb: 0.4, ast: 0.5, tpm: 0.6, stl: 0.2, blk: 0.2, pr: 0.2, pa: 0.2, ra: 0.2, pra: 0.2 }, map: {} };
const PROPS = { ...PROPS0, ...(PP.props || {}), sdMult: { ...PROPS0.sdMult, ...(PP.props?.sdMult || {}) }, shift: { ...PROPS0.shift, ...(PP.props?.shift || {}) }, map: { ...(PP.props?.map || {}) } };
// toutes les stats : simples, combinées (P+R, P+P, R+P, P+R+P) et défensives (interceptions, contres)
const ALLK = ['pts', 'reb', 'ast', 'tpm', 'stl', 'blk', 'pr', 'pa', 'ra', 'pra'];
const rowStats = (r) => ({ pts: r[4], reb: r[5], ast: r[6], tpm: r[9] || 0, stl: r[10], blk: r[11], pr: r[4] + r[5], pa: r[4] + r[6], ra: r[5] + r[6], pra: r[4] + r[5] + r[6] });
const posG = (pos) => (/C/.test(pos || '') ? 'C' : /G/.test(pos || '') ? 'G' : 'F'); // meneurs/arrières · ailiers · pivots
const FEAT = readJSON(path.join(ROOT, 'data', 'nba-props-features.json'), null)?.byStat || null;
const INJ_MARGIN = PP.injuries?.margin ?? 0.108; // point d'écart perdu par point/match du joueur absent (mesuré : 0,108)
const interp = (pts, p) => { if (!pts?.length) return p; if (p <= pts[0][0]) return pts[0][1]; for (let i = 1; i < pts.length; i++) if (p <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + (y1 - y0) * (p - x0) / (x1 - x0); } return pts[pts.length - 1][1]; };
const INJ_W = { Out: 1, Doubtful: 0.75, Questionable: 0.4, 'Day-To-Day': 0.4, Probable: 0.1 };

async function main() {
  const games = await loadGames(NOW);
  const season = Math.max(...games.filter((g) => g.stype !== 1).map((g) => g.season));
  log('matchs :', games.length, '· saison', season);

  // 1. Feuilles de match de la saison en cours (moyennes des joueurs, résumé de la nuit, correction des paris joueurs)
  const { box, fetched } = await collectBoxes(path.join(CACHE, 'nba-box.json'), games.filter((g) => g.season === season && g.stype !== 1));
  log('feuilles de match :', Object.keys(box).length, '(', fetched, 'nouvelles )');

  // moyennes des joueurs (saison + 10 derniers matchs)
  const players = new Map(); // id → {name, team, pos, head, games:[{d,min,pts,reb,ast}]}
  const teamGames = new Map();
  const homeOf = new Map(games.map((g) => [g.id, g.h.id]));
  for (const [gid, b] of Object.entries(box).sort((x, y) => x[1].d.localeCompare(y[1].d))) {
    const tids = Object.keys(b.t);
    for (const [tid, list] of Object.entries(b.t)) {
      teamGames.set(tid, (teamGames.get(tid) || 0) + 1);
      const oppId = tids.find((x) => x !== tid);
      for (const r of list) {
        const [id, name, pos, min, , , , starter, head] = r;
        const p = players.get(id) || { id, name, pos, head, team: tid, g: [] };
        p.team = tid; p.name = name; p.pos = pos || p.pos; p.head = head || p.head; p.g.push({ d: b.d, min, ...rowStats(r), starter, gid, opp: oppId, home: homeOf.get(gid) === tid });
        players.set(id, p);
      }
    }
  }
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  // ce que chaque équipe concède par match (somme des stats des joueurs adverses), comparé à la moyenne de la ligue
  const allowed = new Map(); // équipe → {pts, reb, ast, tpm, n}
  for (const b of Object.values(box)) {
    const tids = Object.keys(b.t); if (tids.length !== 2) continue;
    for (const tid of tids) {
      const opp = tids.find((x) => x !== tid), a = allowed.get(tid) || { ...Object.fromEntries(ALLK.map((k) => [k, 0])), n: 0 };
      for (const r of b.t[opp]) { const v = rowStats(r); for (const k of ALLK) a[k] += v[k] || 0; }
      a.n++; allowed.set(tid, a);
    }
  }
  const lgAllowed = {}; for (const k of ALLK) lgAllowed[k] = mean([...allowed.values()].map((a) => a[k] / a.n));
  const oppFactor = (tid, k) => { const a = allowed.get(tid); if (!a || a.n < 5 || !lgAllowed[k]) return 1; return (a[k] / a.n) / lgAllowed[k]; };
  const defRank = {}; for (const k of ALLK) { const arr = [...allowed.entries()].filter(([, a]) => a.n >= 5).map(([t, a]) => [t, a[k] / a.n]).sort((x, y) => x[1] - y[1]); defRank[k] = new Map(arr.map(([t], i) => [t, i + 1])); }
  const abbrOf = new Map(); for (const g of games) { abbrOf.set(g.h.id, g.h.abbr); abbrOf.set(g.a.id, g.a.abbr); }
  // matchs passés de chaque joueur contre chaque adversaire (saison en cours + précédente)
  const h2hOf = new Map();
  for (const bx of [readJSON(path.join(CACHE, `nba-box-${season - 1}.json`), {}), box]) for (const b of Object.values(bx)) {
    const tids = Object.keys(b.t); if (tids.length !== 2) continue;
    for (const tid of tids) for (const r of b.t[tid]) { const k = r[0] + '|' + tids.find((x) => x !== tid); const l = h2hOf.get(k) || []; l.push({ d: b.d, ...rowStats(r) }); h2hOf.set(k, l); }
  }
  const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
  for (const p of players.values()) {
    const all = p.g, l10 = all.slice(-10);
    p.gp = all.length; p.min = mean(all.map((x) => x.min)); p.min10 = mean(l10.map((x) => x.min));
    for (const k of ALLK) { const v = all.map((x) => x[k]).filter((x) => x != null), v10 = l10.map((x) => x[k]).filter((x) => x != null); p[k] = mean(v); p[k + '10'] = mean(v10); p[k + 'Sd'] = sd(v); }
    // fréquence (pondérée vers le récent) de 10+ dans chaque stat, double-double et triple-double
    let w = 0; const c = { pts: 0, reb: 0, ast: 0, dd: 0, td: 0 };
    all.forEach((x, i) => { const wt = Math.pow(0.95, all.length - 1 - i); w += wt; let n = 0; for (const k of ['pts', 'reb', 'ast']) if (x[k] >= 10) { c[k] += wt; n++; } if (n >= 2) c.dd += wt; if (n >= 3) c.td += wt; });
    const f10 = (k) => (c[k] + 0.5) / (w + 1);
    const pInd = f10('pts') * f10('reb') + f10('pts') * f10('ast') + f10('reb') * f10('ast') - 2 * f10('pts') * f10('reb') * f10('ast');
    p.pDD = 0.88 * (c.dd + 3 * pInd) / (w + 3); // corrigé : surestimé d'environ 12 % sur les saisons passées
    p.pTD = 0.8 * (c.td + 3 * f10('pts') * f10('reb') * f10('ast')) / (w + 3);
  }
  // défense par poste : ce que chaque équipe concède aux meneurs (G), ailiers (F) et pivots (C),
  // mesuré par rapport à la moyenne habituelle de chaque joueur (20+ min, 5+ matchs)
  const dpAcc = new Map(); // équipe|poste|stat → {r: somme des rapports, h: au-dessus de sa moyenne, n}
  const lgPos = {}; // poste|stat → {h, n} : part de la ligue au-dessus de sa moyenne
  for (const p of players.values()) {
    if (p.gp < 5) continue; const G = posG(p.pos);
    for (const x of p.g) {
      if (x.min < 20) continue;
      for (const k of ALLK) {
        const v = x[k], m = p[k]; if (v == null || !(m > 0.3)) continue;
        const key = x.opp + '|' + G + '|' + k, a = dpAcc.get(key) || { r: 0, h: 0, n: 0 };
        a.r += v / m; a.h += v > m ? 1 : 0; a.n++; dpAcc.set(key, a);
        const L = (lgPos[G + '|' + k] ||= { h: 0, n: 0, r: 0 }); L.h += v > m ? 1 : 0; L.r += v / m; L.n++;
      }
    }
  }
  const dpRank = new Map(); // poste|stat → Map(équipe → rang 1-30, 1 = concède le moins)
  for (const G of ['G', 'F', 'C']) for (const k of ALLK) {
    const arr = [...dpAcc.entries()].filter(([key, a]) => key.endsWith('|' + G + '|' + k) && a.n >= 8).map(([key, a]) => [key.split('|')[0], a.r / a.n]).sort((x, y) => x[1] - y[1]);
    dpRank.set(G + '|' + k, new Map(arr.map(([t], i) => [t, i + 1])));
  }
  const defPos = (tid, pos, k) => {
    const G = posG(pos), a = dpAcc.get(tid + '|' + G + '|' + k), L = lgPos[G + '|' + k]; if (!a || a.n < 8) return null;
    return { g: G, pct: Math.round(((a.r / a.n) / (L.r / L.n) - 1) * 100), rk: dpRank.get(G + '|' + k)?.get(tid) || null, hit: [a.h, a.n], lg: L?.n ? Math.round(100 * L.h / L.n) : null };
  };

  // 2. Modèle : on rejoue tous les matchs, on garde les prédictions des matchs à afficher
  const winFrom = NOW - 30 * H, winTo = NOW + 48 * H;
  const window = games.filter((g) => Date.parse(g.date) >= winFrom && Date.parse(g.date) <= winTo && g.stype !== 1);
  const preds = new Map();
  const weekPred = new Map();
  const st = runModel(games, P, (g, pr) => { if (Date.parse(g.date) >= winFrom && Date.parse(g.date) <= winTo) preds.set(g.id, pr); if (g.state === 'pre' && Date.parse(g.date) > NOW && Date.parse(g.date) < NOW + 8 * D) weekPred.set(g.id, pr); });

  // 3. Détails des matchs à afficher : blessés, cotes, prédiction ESPN (mis en cache quelques heures)
  const sumFile = path.join(CACHE, 'nba-sum.json');
  const sum = readJSON(sumFile, {});
  await pool(window, 5, async (g) => {
    const c = sum[g.id], kick = Date.parse(g.date) - NOW;
    const maxAge = g.state !== 'pre' ? (g.completed && c?.final ? Infinity : 0) : kick < 6 * H ? 0 : 3 * H;
    if (c && NOW - c.ts < maxAge) return;
    const s = await getJSON(`${NBA}/summary?event=${g.id}`); if (!s) return;
    const injuries = {};
    for (const t of s.injuries || []) injuries[t.team?.id] = (t.injuries || []).map((i) => ({ id: i.athlete?.id, name: i.athlete?.displayName, status: i.status, info: i.details?.type || i.type?.description || '' }));
    const pc = (s.pickcenter || [])[0];
    let odds = null;
    if (pc) {
      const ml = [amToDec(pc.moneyline?.home?.close?.odds ?? pc.homeTeamOdds?.moneyLine), amToDec(pc.moneyline?.away?.close?.odds ?? pc.awayTeamOdds?.moneyLine)];
      const line = parseFloat(String(pc.total?.over?.close?.line || pc.overUnder || '').replace(/[ou]/, ''));
      const ou = [amToDec(pc.total?.over?.close?.odds), amToDec(pc.total?.under?.close?.odds)];
      odds = { ml: ml.every(Boolean) ? ml : null, total: isFinite(line) ? { line, over: ou[0], under: ou[1] } : null, spread: pc.details || null, src: pc.provider?.name || 'DraftKings' };
    }
    const pred = s.predictor ? { h: parseFloat(s.predictor.homeTeam?.gameProjection) / 100, a: parseFloat(s.predictor.awayTeam?.gameProjection) / 100 } : null;
    sum[g.id] = { ts: NOW, final: g.completed, injuries, odds, espn: pred && isFinite(pred.h) ? pred : null };
  });
  for (const id of Object.keys(sum)) if (!window.find((g) => g.id === id)) delete sum[id];
  writeJSON(sumFile, sum);

  // 4. Pronos de chaque match
  const history = readJSON(path.join(DATA, 'nba-history.json'), {});
  // correction par notre propre bilan (recalculée à chaque mise à jour) : vainqueur moins sûr si les favoris passent
  // moins souvent qu'annoncé, et petit ajustement de chaque stat des paris joueurs. Prudente tant qu'il y a peu de matchs.
  const CAL = nbaCalib(history);
  log('correction par le bilan : vainqueur ×' + CAL.k + ' (' + CAL.nML + ' matchs) ·', Object.entries(CAL.adj).map(([k, v]) => k + ' ' + (v >= 0 ? '+' : '') + Math.round(v * 1000) / 10).join(' · '));
  const calProp = (x) => { x.pRaw = x.p; x.p = r3(Math.min(0.97, Math.max(0.01, x.p + (CAL.adj['PROP ' + x.stat] || 0)))); return x; };
  const outGames = window.map((g) => {
    const pr = preds.get(g.id); const s = sum[g.id] || {};
    const inj = s.injuries || {};
    // blessés : une star absente coûte ~3 à 5 points d'écart (≈ 15 % de ses points ; le reste est compensé par les remplaçants)
    // mesuré sur 1 592 matchs : un absent coûte 0,11 point d'écart par point qu'il marque en moyenne, et ne change pas le total
    const injImpact = (tid) => Math.min(7, (inj[tid] || []).reduce((t, i) => { const p = players.get(i.id); return t + (INJ_W[i.status] ?? 0.3) * (p?.pts || 0) * (p && p.team === tid ? INJ_MARGIN : 0); }, 0));
    const ih = injImpact(g.h.id), ia = injImpact(g.a.id);
    let margin = pr.margin - ih + ia, total = pr.total; // les remplaçants marquent autant : pas d'effet mesuré sur le total
    const pModel = phi(margin / P.sigma);
    let pH = pModel, src = 'modèle';
    if (s.odds?.ml) { const [mh] = fair2(s.odds.ml[0], s.odds.ml[1]); pH = 0.2 * pModel + 0.8 * mh; src = 'modèle + cotes'; }
    else if (s.espn) { pH = 0.6 * pModel + 0.4 * s.espn.h; src = 'modèle + ESPN'; }
    if (s.odds?.total?.line) total = 0.4 * total + 0.6 * s.odds.total.line;
    const tLine = s.odds?.total?.line || Math.round(total) + 0.5;
    const pOver = overProb(total, tLine, P.sigmaT);

    // paris joueurs : projection = 55 % forme (10 derniers) + 45 % saison, ajustée à la défense adverse et aux absents
    const props = [], starters = {}, soirC = []; // soirC : candidats « pari joueur du soir » (cote 1,70 – 1,80)
    for (const side of ['h', 'a']) {
      const tid = g[side].id, opp = side === 'h' ? g.a : g.h;
      const out = new Set((inj[tid] || []).filter((i) => i.status === 'Out' || i.status === 'Doubtful').map((i) => i.id));
      const roster = [...players.values()].filter((p) => p.team === tid && p.gp >= 3 && p.g[p.g.length - 1].d > new Date(NOW - 25 * D).toISOString());
      const teamPts = roster.reduce((t, p) => t + p.pts * Math.min(1, p.gp / (teamGames.get(tid) || 1)), 0) || 110;
      const outShare = Math.min(0.4, roster.filter((p) => out.has(p.id)).reduce((t, p) => t + p.pts, 0) / teamPts);
      const mates = roster.filter((p) => out.has(p.id) && p.pts >= 10).sort((a, b) => b.pts - a.pts).map((p) => p.name);
      const defF = (st.def.get(opp.id)?.n ? (st.def.get(opp.id).s / st.def.get(opp.id).n) / st.lg : 1);
      for (const p of roster.filter((p) => !out.has(p.id) && p.min >= 20).sort((a, b) => b.min - a.min).slice(0, 6)) {
        const injSt = (inj[tid] || []).find((i) => i.id === p.id)?.status || null;
        const boost = 1 + 0.5 * outShare;
        // projection = 30 % forme récente + 70 % saison ; centre décalé (la médiane est sous la moyenne) ;
        // puis table de correction : la probabilité affichée = réussite réelle observée sur ~50 000 paris passés
        const recent = p.g.slice(-10).reverse(); // 10 derniers matchs, du plus récent au plus ancien
        const h2h = (h2hOf.get(p.id + '|' + opp.id) || []).sort((x, y) => y.d.localeCompare(x.d)).slice(0, 6);
        const extra = (stat, line) => {
          const v10 = recent.map((x) => x[stat]), vh = h2h.map((x) => x[stat]).filter((v) => v != null), sv = p.g.map((x) => x[stat]).filter((v) => v != null);
          const gH = p.g.filter((x) => x.home && x[stat] != null), gA = p.g.filter((x) => !x.home && x[stat] != null);
          return { sea: [sv.filter((v) => v > line).length, sv.length], ha: { h: [gH.filter((x) => x[stat] > line).length, gH.length], a: [gA.filter((x) => x[stat] > line).length, gA.length], now: side }, dpos: defPos(opp.id, p.pos, stat), pos: p.pos || '', minT: r2(p.min10 - p.min), min: r2(p.min10), oppRk: defRank[stat]?.get(opp.id) || null, l10o: recent.map((x) => abbrOf.get(x.opp) || ''), last10: v10, hits10: v10.filter((v) => v > line).length, h2h: { vals: vh, hits: vh.filter((v) => v > line).length }, oppF: r2(oppFactor(opp.id, stat)), opp: opp.abbr, oppLogo: opp.logo, ...(mates.length ? { mates: mates.slice(0, 2) } : {}) };
        };
        const mk = (stat, label, proj, sdv) => {
          const sd0 = Math.max({ pts: 4.5, reb: 2.2, ast: 1.8, tpm: 1.1, stl: 0.8, blk: 0.8, pr: 5, pa: 5, ra: 3, pra: 6 }[stat], sdv);
          const sdx = sd0 * PROPS.sdMult[stat], center = proj - PROPS.shift[stat] * sd0;
          const MIN_LINE = { pts: 9.5, reb: 3.5, ast: 2.5, tpm: 1.5, stl: 0.5, blk: 0.5, pr: 14.5, pa: 14.5, ra: 6.5, pra: 19.5 }[stat]; // pas de paris trop faciles
          // une ligne par tranche de cote (≈1,20 · 1,30-1,50 · 1,50-1,80 · 1,80-2,10) : on essaie toutes les lignes possibles
          const cands = [];
          for (let line = MIN_LINE; line <= proj + 2 * sd0; line += 1) {
            const raw = 1 - phi((line - center) / sdx); if (raw < 0.03 || raw > 0.93) continue;
            cands.push({ line, p1: interp(PROPS.map?.[stat], raw) });
          }
          const picked = new Set();
          for (const [lo, hi, target] of [[1.1, 1.3, 1.22], [1.3, 1.5, 1.4], [1.5, 1.8, 1.65], [1.8, 2.1, 1.92]]) {
            const inBand = cands.filter((c) => { const o = propOdds(c.p1); return o >= lo && o < hi; });
            inBand.sort((x, y) => Math.abs(propOdds(x.p1) - target) - Math.abs(propOdds(y.p1) - target));
            if (inBand[0]) picked.add(inBand[0]);
          }
          // pari du soir : la ligne dont la cote tombe entre 1,70 et 1,80 (la plus proche de 1,75)
          const s75 = cands.filter((c) => { const o = propOdds(c.p1); return o >= 1.7 && o <= 1.8; }).sort((x, y) => Math.abs(propOdds(x.p1) - 1.75) - Math.abs(propOdds(y.p1) - 1.75))[0];
          if (s75 && !injSt && ['pts', 'reb', 'ast', 'pr', 'pa', 'ra', 'pra'].includes(stat)) soirC.push({ pid: p.id, name: p.name, head: p.head, team: side, stat, label: `${p.name} : plus de ${String(s75.line).replace('.', ',')} ${label}`, short: `Plus de ${String(s75.line).replace('.', ',')} ${label}`, line: s75.line, proj: r2(proj), p: r3(s75.p1), odds: propOdds(s75.p1), est: true, home: side === 'h', season: r2(p[stat]), ...extra(stat, s75.line) });
          for (const { line, p1 } of picked) {
            props.push({ pid: p.id, name: p.name, head: p.head, team: side, stat, label: `${p.name} : plus de ${String(line).replace('.', ',')} ${label}`, short: `Plus de ${String(line).replace('.', ',')} ${label}`, line, proj: r2(proj), p: r3(p1 * (injSt ? 0.85 : 1)), odds: propOdds(p1), est: true, injured: injSt, ...extra(stat, line) });
          }
        };
        const w = PROPS.w10;
        // projection testée sur 2 saisons : forme récente, défense adverse, coéquipiers absents, domicile (réglages par stat)
        const proj = (k) => { const F = FEAT?.[k]; if (!F) return w * p[k + '10'] + (1 - w) * p[k];
          let v = F.w10 * p[k + '10'] + (1 - F.w10) * p[k];
          v *= 1 - F.opp + F.opp * oppFactor(opp.id, k); v *= 1 + (k === 'pts' ? F.miss : F.missO) * outShare; v *= 1 + (side === 'h' ? F.home : -F.home); return v; };
        mk('pts', 'points', FEAT ? proj('pts') : (w * p.pts10 + (1 - w) * p.pts) * boost * (0.5 + 0.5 * defF), p.ptsSd);
        mk('reb', 'rebonds', FEAT ? proj('reb') : (w * p.reb10 + (1 - w) * p.reb) * (1 + 0.3 * outShare) * (0.5 + 0.5 * oppFactor(opp.id, 'reb')), p.rebSd);
        mk('ast', 'passes', FEAT ? proj('ast') : (w * p.ast10 + (1 - w) * p.ast) * (1 + 0.3 * outShare) * (0.5 + 0.5 * oppFactor(opp.id, 'ast')), p.astSd);
        if (p.tpm >= 1.2) mk('tpm', 'paniers à 3 points', FEAT ? proj('tpm') : (w * p.tpm10 + (1 - w) * p.tpm) * (0.5 + 0.5 * oppFactor(opp.id, 'tpm')), p.tpmSd);
        // combinés : somme des projections de chaque stat (chacune ajustée comme ci-dessus)
        const cproj = (ks) => ks.reduce((t, k) => t + (FEAT ? proj(k) : w * p[k + '10'] + (1 - w) * p[k]), 0);
        mk('pra', 'points + rebonds + passes', cproj(['pts', 'reb', 'ast']), p.praSd);
        mk('pr', 'points + rebonds', cproj(['pts', 'reb']), p.prSd);
        mk('pa', 'points + passes', cproj(['pts', 'ast']), p.paSd);
        mk('ra', 'rebonds + passes', cproj(['reb', 'ast']), p.raSd);
        const dproj = (k) => (w * p[k + '10'] + (1 - w) * p[k]) * (0.75 + 0.25 * oppFactor(opp.id, k));
        if (p.stl >= 1) mk('stl', 'interceptions', dproj('stl'), p.stlSd);
        if (p.blk >= 0.9) mk('blk', 'contres', dproj('blk'), p.blkSd);
        if (p.pDD >= 0.3) props.push({ pid: p.id, name: p.name, head: p.head, team: side, stat: 'dd', label: `${p.name} : double-double`, short: 'Double-double', line: 0, proj: r2(p.pDD), p: r3(p.pDD * (injSt ? 0.85 : 1)), odds: propOdds(p.pDD), est: true, injured: injSt, last10: recent.map((x) => +((x.pts >= 10) + (x.reb >= 10) + (x.ast >= 10) >= 2)), hits10: recent.filter((x) => (x.pts >= 10) + (x.reb >= 10) + (x.ast >= 10) >= 2).length, h2h: { vals: h2h.map((x) => +((x.pts >= 10) + (x.reb >= 10) + (x.ast >= 10) >= 2)), hits: h2h.filter((x) => (x.pts >= 10) + (x.reb >= 10) + (x.ast >= 10) >= 2).length }, opp: opp.abbr, oppLogo: opp.logo, bool: true, pos: p.pos || '', minT: r2(p.min10 - p.min), min: r2(p.min10), l10o: recent.map((x) => abbrOf.get(x.opp) || ''), sea: [p.g.filter((x) => (x.pts >= 10) + (x.reb >= 10) + (x.ast >= 10) >= 2).length, p.g.length] });
        if (p.pTD >= 0.15) props.push({ pid: p.id, name: p.name, head: p.head, team: side, stat: 'td', label: `${p.name} : triple-double`, short: 'Triple-double', line: 0, proj: r2(p.pTD), p: r3(p.pTD * (injSt ? 0.85 : 1)), odds: propOdds(p.pTD), est: true, injured: injSt, last10: recent.map((x) => +((x.pts >= 10) + (x.reb >= 10) + (x.ast >= 10) >= 3)), hits10: recent.filter((x) => (x.pts >= 10) + (x.reb >= 10) + (x.ast >= 10) >= 3).length, h2h: { vals: h2h.map((x) => +((x.pts >= 10) + (x.reb >= 10) + (x.ast >= 10) >= 3)), hits: h2h.filter((x) => (x.pts >= 10) + (x.reb >= 10) + (x.ast >= 10) >= 3).length }, opp: opp.abbr, oppLogo: opp.logo, bool: true, pos: p.pos || '', minT: r2(p.min10 - p.min), min: r2(p.min10), l10o: recent.map((x) => abbrOf.get(x.opp) || ''), sea: [p.g.filter((x) => (x.pts >= 10) + (x.reb >= 10) + (x.ast >= 10) >= 3).length, p.g.length] });
      }
      // cinq de départ probable : titulaires du dernier match, sans les absents ; complété par les plus gros temps de jeu
      const last = [...players.values()].filter((p) => p.team === tid).map((p) => p.g[p.g.length - 1]).filter(Boolean).sort((x, y) => y.d.localeCompare(x.d))[0];
      const lastStarters = last ? [...players.values()].filter((p) => p.team === tid && p.g.some((x) => x.gid === last.gid && x.starter)) : [];
      const five = lastStarters.filter((p) => !out.has(p.id));
      for (const p of roster.filter((p) => !out.has(p.id) && !five.includes(p)).sort((a, b) => b.min - a.min)) { if (five.length >= 5) break; five.push(p); }
      starters[side] = five.slice(0, 5).map((p) => ({ id: p.id, name: p.name, pos: p.pos, head: p.head, pts: r2(p.pts), changed: !lastStarters.includes(p) }));
    }

    for (const x of [...props, ...soirC]) calProp(x);
    const pHRaw = pH; pH = 0.5 + (pH - 0.5) * CAL.k;
    const fav = pH >= 0.5 ? 'h' : 'a', pFav = Math.max(pH, 1 - pH), pFavRaw = Math.max(pHRaw, 1 - pHRaw);
    const bc = g.state === 'pre' ? findBetclic('nba', g.date, [g.h.name, g.h.short, g.h.abbr], [g.a.name, g.a.short, g.a.abbr]) : null;
    const mlFr = bc?.h2h?.every((x) => x > 1) ? bc.h2h : s.odds?.ml ? (() => { const [mh, ma] = fair2(s.odds.ml[0], s.odds.ml[1]); return [frOdds(mh), frOdds(ma)]; })() : null;
    const totFr = s.odds?.total?.over && s.odds?.total?.under ? (() => { const [po, pu] = fair2(s.odds.total.over, s.odds.total.under); return [frOdds(po), frOdds(pu)]; })() : null;
    const picksAll = [
      { type: 'ML', key: fav, label: `Victoire ${g[fav].short}`, p: r3(pFav), pRaw: r3(pFavRaw), odds: mlFr ? mlFr[fav === 'h' ? 0 : 1] : frOdds(pFav), est: !mlFr },
      pOver >= 0.5
        ? { type: 'TOT', key: 'o' + tLine, label: `Plus de ${String(tLine).replace('.', ',')} points`, p: r3(pOver), odds: totFr ? totFr[0] : frOdds(pOver), est: !totFr }
        : { type: 'TOT', key: 'u' + tLine, label: `Moins de ${String(tLine).replace('.', ',')} points`, p: r3(1 - pOver), odds: totFr ? totFr[1] : frOdds(1 - pOver), est: !totFr },
    ];
    // le total n'est plus proposé comme pari : ligne du bookmaker = 50/50 à cote ≈ 1,80 → perd à la longue (14/33 en suivi réel)
    const picks = picksAll.filter((x) => x.type !== 'TOT');
    const stars = pFav >= 0.8 ? 5 : pFav >= 0.7 ? 4 : pFav >= 0.62 ? 3 : pFav >= 0.55 ? 2 : 1;
    picks[0].stars = stars;
    // pourquoi ce prono
    const why = [];
    const favT = g[fav], oppT = g[fav === 'h' ? 'a' : 'h'];
    why.push(`${favT.short} ${pFav >= 0.7 ? 'nettement favori' : pFav >= 0.58 ? 'favori' : 'légèrement favori'} (${Math.round(pFav * 100)} %)`);
    const reasons = [];
    const eloF = pr.elo[fav === 'h' ? 0 : 1], eloO = pr.elo[fav === 'h' ? 1 : 0];
    if (eloF - eloO > 60) reasons.push(`plus fort cette saison (note ${eloF} contre ${eloO})`);
    if (fav === 'h' && !g.neutral) reasons.push('à domicile');
    if (pr.rest[fav === 'h' ? 'b2bA' : 'b2bH']) reasons.push(`${oppT.short} joue son 2e match en 2 soirs`);
    if (pr.rest[fav === 'h' ? 'b2bH' : 'b2bA']) reasons.push(`malgré un back-to-back`);
    const restDiff = (pr.rest.h - pr.rest.a) * (fav === 'h' ? 1 : -1);
    if (restDiff >= 2) reasons.push(`${restDiff} jours de repos de plus`);
    const injOpp = (inj[oppT.id] || []).filter((i) => i.status === 'Out' && (players.get(i.id)?.pts || 0) >= 12).map((i) => i.name);
    if (injOpp.length) reasons.push(`${oppT.short} sans ${injOpp.slice(0, 2).join(' ni ')}`);
    const injFav = (inj[favT.id] || []).filter((i) => i.status === 'Out' && (players.get(i.id)?.pts || 0) >= 12).map((i) => i.name);
    if (injFav.length) reasons.push(`mais privé de ${injFav.slice(0, 2).join(' et ')}`);
    const recF = st.recent.get(favT.id) || [], wF = recF.filter((x) => x.w).length;
    if (recF.length >= 8 && wF >= 7) reasons.push(`en forme (${wF} victoires sur ${recF.length})`);
    const whyTxt = why[0] + (reasons.length ? ' : ' + reasons.slice(0, 3).join(', ') : '') + `. Total attendu ≈ ${Math.round(total)} points.`;

    // historique : figé au coup d'envoi, corrigé ensuite
    let hist = history[g.id];
    if (g.state === 'pre') history[g.id] = hist = { id: g.id, date: g.date, h: g.h.abbr, a: g.a.abbr, hLogo: g.h.logo, aLogo: g.a.logo, picks: picks.map(({ type, key, label, p, pRaw, odds, est }) => ({ type, key, label, p, pRaw, odds, est })), props: props.filter((x) => x.odds >= 1.3).sort((a, b) => b.p - a.p).slice(0, 12).map(({ pid, stat, line, label, p, pRaw, odds }) => ({ type: 'PROP', pid, stat, line, label, p, pRaw, odds })) };
    if (hist && g.completed && !hist.result && g.hs != null) {
      hist.result = { hs: g.hs, as: g.as };
      for (const pk of hist.picks) pk.win = gradeNba(pk, g, box[g.id]);
    }
    if (hist?.result && hist.props && box[g.id]) for (const pk of hist.props) if (pk.win == null) pk.win = gradeNba(pk, g, box[g.id]);
    return {
      id: g.id, date: g.date, state: g.state, completed: g.completed, detail: g.detail, period: g.period, clock: g.clock,
      h: g.h, a: g.a, hs: g.hs, as: g.as, lines: g.lines, rec: g.rec, cup: g.cup, note: g.note, series: g.series, stype: g.stype,
      pred: { pH: r3(pH), pRaw: r3(pHRaw), pModel: r3(pModel), margin: r2(margin), total: r2(total), tLine, pOver: r3(pOver), src, elo: pr.elo, rest: pr.rest, espn: s.espn || null },
      odds: s.odds || null, oddsFr: { ml: mlFr, total: totFr, betclic: !!bc?.h2h }, soir: soirC.sort((x, y) => y.p - x.p || y.hits10 - x.hits10).slice(0, 4), picks, why: whyTxt,
      injuries: { h: (inj[g.h.id] || []).map((i) => ({ ...i, ppg: r2(players.get(i.id)?.pts || 0) })), a: (inj[g.a.id] || []).map((i) => ({ ...i, ppg: r2(players.get(i.id)?.pts || 0) })) },
      form: { h: st.recent.get(g.h.id) || [], a: st.recent.get(g.a.id) || [] },
      h2h: games.filter((x) => x.completed && x.season === season && x.id !== g.id && ((x.h.id === g.h.id && x.a.id === g.a.id) || (x.h.id === g.a.id && x.a.id === g.h.id))).map((x) => ({ d: x.date, h: x.h.abbr, a: x.a.abbr, hs: x.hs, as: x.as })),
      props: props.sort((a, b) => b.p - a.p).slice(0, 450), starters,
      result: hist?.result || null, graded: hist?.result ? hist.picks : null,
    };
  });

  // 5. Combiné NBA du jour (figé au 1er match de la nuit)
  const combos = readJSON(path.join(DATA, 'nba-combos.json'), {});
  const upcoming = outGames.filter((g) => g.state === 'pre' && Date.parse(g.date) > NOW + 10 * 60e3);
  const night = [...new Set(upcoming.map((g) => nightKey(g.date)))].sort()[0];
  if (night) {
    const ms = upcoming.filter((g) => nightKey(g.date) === night);
    const locked = combos[night] && combos[night].legs.some((l) => { const g = outGames.find((x) => x.id === l.gid); return !g || g.state !== 'pre'; });
    if (ms.length >= 2 && !locked) { const c = nbaCombo(ms, history); if (c) combos[night] = { night, ...c, createdAt: new Date(NOW).toISOString() }; }
  }
  for (const c of Object.values(combos)) {
    if (c.result) continue;
    let pending = false, lost = false;
    for (const l of c.legs) {
      const g = games.find((x) => x.id === l.gid);
      if (!g?.completed) { pending = true; continue; }
      l.win = gradeNba(l, g, box[g.id]); l.score = `${g.as}-${g.hs}`;
      if (l.win === false) lost = true; if (l.win == null) pending = true;
    }
    if (lost) c.result = { win: false }; else if (!pending) c.result = { win: true };
  }

  // 6. Résumé de la nuit : matchs terminés depuis 20 h
  const nightGames = games.filter((g) => g.completed && NOW - Date.parse(g.date) < 20 * H && NOW - Date.parse(g.date) > 0).map((g) => {
    const b = box[g.id]; let top = null;
    if (b) for (const [tid, list] of Object.entries(b.t)) for (const r of list) if (!top || r[4] > top.pts) top = { name: r[1], pts: r[4], reb: r[5], ast: r[6], team: tid === g.h.id ? g.h.abbr : g.a.abbr, head: r[8] };
    return { id: g.id, h: g.h, a: g.a, hs: g.hs, as: g.as, detail: g.detail, top, picks: history[g.id]?.picks || null };
  });

  // 7. Classements, meilleurs joueurs, NBA Cup, playoffs
  const sj = await getJSON('https://site.api.espn.com/apis/v2/sports/basketball/nba/standings');
  const standings = (sj?.children || []).map((c) => ({
    name: c.name.replace('Eastern Conference', 'Conférence Est').replace('Western Conference', 'Conférence Ouest'),
    rows: c.standings.entries.map((e) => { const x = Object.fromEntries(e.stats.map((s) => [s.name, s.displayValue])); return { id: e.team.id, name: e.team.displayName, short: e.team.shortDisplayName, abbr: e.team.abbreviation, logo: e.team.logos?.[0]?.href, seed: +x.playoffSeed, w: +x.wins, l: +x.losses, pct: x.winPercent, gb: x.gamesBehind, streak: x.streak, l10: x['Last Ten Games'], home: x.Home, road: x.Road, diff: x.differential }; }).sort((a, b) => a.seed - b.seed),
  }));
  const tg = (p) => teamGames.get(p.team) || 1;
  const qual = [...players.values()].filter((p) => p.gp >= Math.max(3, 0.6 * tg(p)));
  const leaders = Object.fromEntries(['pts', 'reb', 'ast'].map((k) => [k, qual.sort((a, b) => b[k] - a[k]).slice(0, 15).map((p) => ({ id: p.id, name: p.name, head: p.head, team: p.team, v: r2(p[k]), gp: p.gp }))]));
  const teamsById = {}; for (const g of games) { teamsById[g.h.id] = g.h; teamsById[g.a.id] = g.a; }
  const cup = games.filter((g) => g.cup && g.season === season).map((g) => ({ id: g.id, date: g.date, note: g.note, h: g.h, a: g.a, hs: g.hs, as: g.as, state: g.state, completed: g.completed, detail: g.detail }));
  const playoffs = games.filter((g) => g.stype === 3 && g.season === season).map((g) => ({ id: g.id, date: g.date, h: g.h, a: g.a, hs: g.hs, as: g.as, completed: g.completed, series: g.series, note: g.note }));

  const week = games.filter((g) => weekPred.has(g.id)).map((g) => { const pr = weekPred.get(g.id); return { id: g.id, date: g.date, h: g.h, a: g.a, cup: g.cup, pH: r3(pr.pH), total: Math.round(pr.total), b2b: [pr.rest.b2bH ? g.h.abbr : null, pr.rest.b2bA ? g.a.abbr : null].filter(Boolean) }; });
  const defense = Object.fromEntries([...allowed].filter(([, a]) => a.n >= 5).map(([tid, a]) => [tid, { ...Object.fromEntries(ALLK.map((k) => [k, r2(a[k] / a.n)])), n: a.n }]));
  // défense par poste de chaque équipe : écart (en %) avec la moyenne habituelle des joueurs adverses
  const defPosAll = {};
  for (const tid of Object.keys(defense)) for (const G of ['G', 'F', 'C']) for (const k of ['pts', 'reb', 'ast', 'tpm', 'stl', 'blk']) {
    const a = dpAcc.get(tid + '|' + G + '|' + k); if (!a || a.n < 8) continue;
    const L = lgPos[G + '|' + k]; ((defPosAll[tid] ||= {})[G] ||= {})[k] = Math.round(((a.r / a.n) / (L.r / L.n) - 1) * 100);
  }
  writeJSON(path.join(DATA, 'nba.json'), { updatedAt: new Date(NOW).toISOString(), season, week, games: outGames, night: nightGames, standings, leaders, teams: teamsById, cup, playoffs, defense, defPos: defPosAll });
  writeJSON(path.join(DATA, 'nba-history.json'), history);
  writeJSON(path.join(DATA, 'nba-combos.json'), combos);
  log(`terminé : ${outGames.length} matchs affichés, ${nightGames.length} dans le résumé de la nuit`);
}

// Correction d'un pari NBA
function gradeNba(pk, g, b) {
  if (pk.type === 'ML') return pk.key === 'h' ? g.hs > g.as : g.as > g.hs;
  if (pk.type === 'TOT') { const L = parseFloat(pk.key.slice(1)), t = g.hs + g.as; return pk.key[0] === 'o' ? t > L : t < L; }
  if (pk.type === 'PROP') {
    if (!b) return null;
    for (const list of Object.values(b.t)) for (const r of list) if (r[0] === pk.pid) {
      const n10 = (r[4] >= 10) + (r[5] >= 10) + (r[6] >= 10);
      if (pk.stat === 'dd') return n10 >= 2; if (pk.stat === 'td') return n10 >= 3;
      const v = rowStats(r)[pk.stat]; return v == null ? null : v > pk.line;
    }
    return false; // joueur absent de la feuille : pari perdu (chez la plupart des bookmakers il serait remboursé)
  }
  return null;
}

// Combiné NBA du jour : 2 paris sur 2 matchs différents, cote totale ≈ 2 (1,85 à 2,30).
// Probas corrigées par notre historique réel (le vainqueur passait moins souvent qu'annoncé),
// paris joueurs seulement s'ils ont passé la ligne au moins 8 fois sur leurs 10 derniers matchs.
// Correction par le bilan réel (probabilités d'origine « pRaw », avant correction).
// Vainqueur : p corrigée = 50 % + (p − 50 %) × k ; k mesuré sur nos matchs, rapproché de 1 (le test sur 2 500 matchs passés
// est bien calibré) avec le poids de 200 matchs : plus le bilan grossit, plus il compte.
// Paris joueurs : écart moyen (réussite − annoncé) par stat, avec 80 paris fictifs « justes » pour rester prudent.
function nbaCalib(history) {
  const g = {}, ml = [];
  for (const h of Object.values(history)) if (h.result) for (const p of [...(h.picks || []), ...(h.props || [])]) {
    if (p.win == null) continue; const p0 = p.pRaw ?? p.p;
    if (p.type === 'ML') { ml.push({ p: p0, win: p.win }); continue; }
    if (p.type !== 'PROP') continue;
    const k = 'PROP ' + p.stat; g[k] ??= { n: 0, w: 0, sp: 0 }; g[k].n++; g[k].w += p.win ? 1 : 0; g[k].sp += p0;
  }
  const adj = {}; for (const [k, x] of Object.entries(g)) adj[k] = Math.max(-0.06, Math.min(0.06, (x.w - x.sp) / (x.n + 80)));
  let kLive = 1, best = Infinity;
  for (let k = 0.4; k <= 1.2001; k += 0.02) { const L = ml.reduce((t, o) => { const q = 0.5 + (o.p - 0.5) * k; return t - Math.log(o.win ? q : 1 - q); }, 0); if (L < best) { best = L; kLive = k; } }
  const k = Math.max(0.6, Math.min(1, 1 - (1 - kLive) * ml.length / (ml.length + 200)));
  return { k: Math.round(k * 1000) / 1000, nML: ml.length, adj };
}
function nbaCombo(ms, history = {}) {
  const legs = [];
  const fix = (k, p) => p; // probas déjà corrigées par le bilan (nbaCalib, au calcul de chaque match)
  for (const g of ms) {
    const match = `${g.a.abbr} @ ${g.h.abbr}`;
    for (const p of g.picks) if (p.type === 'ML' && p.odds >= 1.12 && p.p >= 0.6) legs.push({ gid: g.id, type: p.type, key: p.key, label: p.label, p: p.p, pc: fix('ML', p.p), odds: p.odds, est: p.est, match, date: g.date });
    const pp = g.props.filter((x) => !x.injured && x.odds >= 1.25 && x.p >= 0.62 && (x.last10 || []).length >= 10 && x.hits10 >= 8 && !['dd', 'td', 'stl', 'blk'].includes(x.stat))
      .map((x) => ({ x, pc: fix('PROP ' + x.stat, x.p) + 0.01 })).sort((u, v) => v.pc - u.pc).slice(0, 3);
    for (const { x, pc } of pp) legs.push({ gid: g.id, type: 'PROP', key: x.stat + x.line, pid: x.pid, stat: x.stat, line: x.line, label: x.label, p: x.p, pc, odds: x.odds, est: true, match, date: g.date });
  }
  let best = null;
  for (let i = 0; i < legs.length; i++) for (let j = i + 1; j < legs.length; j++) {
    const x = legs[i], y = legs[j]; if (x.gid === y.gid) continue;
    const o = x.odds * y.odds; if (o < 1.85 || o > 2.3) continue;
    const pc = x.pc * y.pc;
    if (!best || pc > best.pc + 1e-9 || (Math.abs(pc - best.pc) < 1e-9 && Math.abs(o - 2) < Math.abs(best.odds - 2))) best = { legs: [x, y], odds: o, pc };
  }
  if (!best) return null;
  best.legs.sort((a, b) => a.date.localeCompare(b.date));
  return { legs: best.legs.map(({ pc, ...l }) => l), odds: r2(best.odds), p: r3(best.legs[0].p * best.legs[1].p), pc: r3(best.pc) };
}

main().catch((e) => { console.error(e); process.exit(1); });
