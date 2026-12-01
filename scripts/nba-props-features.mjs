// Test des ajustements des paris joueurs sur 2 saisons : défense adverse, coéquipiers absents, domicile, dos-à-dos.
// Chaque ajustement n'est gardé que s'il améliore vraiment la précision. Usage : node scripts/nba-props-features.mjs
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadGames, phi } from './nba-lib.mjs';
import { boxFile } from './nba-box.mjs';

const games = await loadGames();
const seasons = [...new Set(games.filter((g) => g.stype !== 1).map((g) => g.season))].sort();
const cur = seasons[seasons.length - 1];
const boxes = {};
for (const s of seasons.slice(-2)) Object.assign(boxes, JSON.parse(fs.readFileSync(boxFile(s, s === cur), 'utf8')).box || JSON.parse(fs.readFileSync(boxFile(s, s === cur), 'utf8')));
const PP = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'nba-props-params.json'), 'utf8')).props;
const evalGames = games.filter((g) => g.completed && boxes[g.id]?.t && g.stype !== 1 && g.season >= seasons[seasons.length - 2]).sort((a, b) => a.date.localeCompare(b.date));
const STATS = { pts: 4, reb: 5, ast: 6, tpm: 9 }, FLOOR = { pts: 4.5, reb: 2.2, ast: 1.8, tpm: 1.1 }, MINL = { pts: 9.5, reb: 3.5, ast: 2.5, tpm: 1.5 };

// 1. on prépare une fois pour toutes chaque pari possible avec ses caractéristiques (sans regarder le futur)
const rows = [];
const hist = new Map(), allowed = new Map(), teamLast = new Map(); // allowed : équipe → stats concédées
let season = null;
for (const g of evalGames) {
  if (g.season !== season) { season = g.season; hist.clear(); allowed.clear(); teamLast.clear(); }
  const b = boxes[g.id], tids = Object.keys(b.t); if (tids.length !== 2) continue;
  const lg = {}; for (const k of Object.keys(STATS)) { const v = [...allowed.values()].filter((a) => a.n >= 5).map((a) => a[k] / a.n); lg[k] = v.length ? v.reduce((t, x) => t + x, 0) / v.length : 0; }
  for (const tid of tids) {
    const opp = tids.find((x) => x !== tid), A = allowed.get(opp), home = tid === g.h.id;
    const played = new Set(b.t[tid].map((r) => r[0]));
    // habitués de l'équipe : ≥ 20 min de moyenne et vus dans les 10 derniers jours
    const regs = [...hist.values()].filter((h) => h.team === tid && h.g.length >= 3 && h.avgMin >= 20 && Date.parse(g.date) - Date.parse(h.g[h.g.length - 1].d) < 10 * 864e5);
    const teamPts = regs.reduce((t, h) => t + h.ptsAvg, 0) || 100;
    const missShare = Math.min(0.4, regs.filter((h) => !played.has(h.id)).reduce((t, h) => t + h.ptsAvg, 0) / teamPts);
    for (const r of b.t[tid]) {
      const h = hist.get(r[0]);
      if (!h || h.g.length < 5 || h.avgMin < 20) continue;
      const b2b = Date.parse(g.date) - Date.parse(h.g[h.g.length - 1].d) < 1.5 * 864e5;
      for (const [k, ix] of Object.entries(STATS)) {
        const vals = h.g.map((x) => x[k]), l10 = vals.slice(-10);
        const mAll = vals.reduce((a, c) => a + c, 0) / vals.length, m10 = l10.reduce((a, c) => a + c, 0) / l10.length;
        const sd0 = Math.max(FLOOR[k], Math.sqrt(vals.reduce((a, c) => a + (c - mAll) ** 2, 0) / vals.length));
        const oppF = A && A.n >= 5 && lg[k] ? (A[k] / A.n) / lg[k] : 1;
        rows.push({ k, m10, mAll, sd0, oppF, missShare, home, b2b, actual: r[ix] });
      }
    }
  }
  // mise à jour APRÈS le match
  for (const tid of tids) {
    const opp = tids.find((x) => x !== tid), a = allowed.get(tid) || { pts: 0, reb: 0, ast: 0, tpm: 0, n: 0 };
    for (const r of b.t[opp]) { a.pts += r[4]; a.reb += r[5]; a.ast += r[6]; a.tpm += r[9] || 0; } a.n++; allowed.set(tid, a);
    for (const r of b.t[tid]) {
      const e = hist.get(r[0]) || { id: r[0], team: tid, g: [] }; e.team = tid;
      e.g.push({ d: g.date, min: r[3], pts: r[4], reb: r[5], ast: r[6], tpm: r[9] || 0 });
      e.avgMin = e.g.reduce((t, x) => t + x.min, 0) / e.g.length; e.ptsAvg = e.g.reduce((t, x) => t + x.pts, 0) / e.g.length; hist.set(r[0], e);
    }
  }
}
console.log('paris possibles préparés :', rows.length);

// 2. précision (perte logarithmique) d'un réglage, sur toutes les lignes de très sûr à risqué
function score(Q, onlyK) {
  let L = 0, n = 0;
  for (const x of rows) {
    if (onlyK && x.k !== onlyK) continue;
    let proj = Q.w10 * x.m10 + (1 - Q.w10) * x.mAll;
    proj *= 1 - Q.opp + Q.opp * x.oppF;
    proj *= 1 + (x.k === 'pts' ? Q.miss : Q.missO) * x.missShare;
    proj *= 1 + (x.home ? Q.home : -Q.home);
    proj *= 1 + (x.b2b ? Q.b2b : 0);
    const sd = x.sd0 * PP.sdMult[x.k], center = proj - PP.shift[x.k] * x.sd0;
    for (let line = Math.max(MINL[x.k], Math.floor(proj - 1.2 * x.sd0) + 0.5); line <= proj + 1.5 * x.sd0; line += 2) {
      const p = Math.min(0.97, Math.max(0.03, 1 - phi((line - center) / sd)));
      L -= Math.log(x.actual > line ? p : 1 - p); n++;
    }
  }
  return L / n;
}
const base = { w10: PP.w10, opp: 0, miss: 0, missO: 0, home: 0, b2b: 0 };
const now = { w10: PP.w10, opp: 0.5, miss: 0.5, missO: 0.3, home: 0, b2b: 0 }; // ce qui tourne aujourd'hui sur le site
const res = {};
for (const k of Object.keys(STATS)) {
  const s0 = score(base, k), sNow = score(now, k);
  let best = { ...base }, bS = s0;
  const GRID = { w10: [0.15, 0.3, 0.45], opp: [0, 0.25, 0.5, 0.75, 1], miss: [0, 0.25, 0.5, 0.75], missO: [0, 0.15, 0.3, 0.5], home: [0, 0.01, 0.02, 0.03], b2b: [0, -0.02, -0.04, -0.06] };
  for (let pass = 0; pass < 2; pass++) for (const [p, vals] of Object.entries(GRID)) for (const v of vals) { const q = { ...best, [p]: v }; const s = score(q, k); if (s < bS - 1e-5) { best = q; bS = s; } }
  res[k] = best;
  console.log(`${k} : sans ajustement ${s0.toFixed(4)} · réglage actuel du site ${sNow.toFixed(4)} · meilleur ${bS.toFixed(4)} →`, JSON.stringify(best));
}
fs.writeFileSync(path.join(ROOT, 'data', 'nba-props-features.json'), JSON.stringify({ updatedAt: new Date().toISOString(), byStat: res }, null, 2));
