// Vérifie la fiabilité des probabilités foot calculées par le modèle seul (sans cotes du bookmaker) :
// les deux équipes marquent, plus de 0,5 / 1,5 / 3,5 buts. Écrit data/foot-calib.json (table de correction).
// Usage : node scripts/foot-calib.mjs
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadData, simulate } from './lib-sim.mjs';
import { PARAMS } from './config.mjs';

const ctx = await loadData();
const from = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
const out = simulate(ctx, { ...PARAMS, from: from < '2025-09-01' ? '2025-09-01' : from });
const MARKETS = { btts: (r) => r.hs > 0 && r.as > 0, o05: (r) => r.hs + r.as > 0, o15: (r) => r.hs + r.as > 1, o25: (r) => r.hs + r.as > 2, o35: (r) => r.hs + r.as > 3 };
const map = {}, report = {};
for (const [k, f] of Object.entries(MARKETS)) {
  const arr = out.filter((o) => o.p[k] != null).map((o) => ({ p: o.p[k], win: f(o.r) })).sort((a, b) => a.p - b.p);
  if (!arr.length) continue;
  // tranches d'au moins 150 matchs, la réussite doit monter avec la proba
  const pts = []; for (let i = 0; i < arr.length; i += 150) { const s = arr.slice(i, i + 150); if (s.length < 80) break; pts.push([+(s.reduce((t, x) => t + x.p, 0) / s.length).toFixed(3), +(s.filter((x) => x.win).length / s.length).toFixed(3)]); }
  for (let it = 0; it < 5; it++) for (let i = 1; i < pts.length; i++) if (pts[i][1] < pts[i - 1][1]) pts[i][1] = pts[i - 1][1] = +((pts[i][1] + pts[i - 1][1]) / 2).toFixed(3);
  map[k] = pts;
  const ll = (g) => arr.reduce((t, x) => t - Math.log(Math.max(1e-6, x.win ? g(x.p) : 1 - g(x.p))), 0) / arr.length;
  const interp = (p) => { if (p <= pts[0][0]) return pts[0][1]; for (let i = 1; i < pts.length; i++) if (p <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + (y1 - y0) * (p - x0) / (x1 - x0); } return pts[pts.length - 1][1]; };
  report[k] = { n: arr.length, avant: +ll((p) => p).toFixed(4), apres: +ll(interp).toFixed(4) };
  console.log(k.padEnd(5), arr.length, 'matchs · perte avant', report[k].avant, '→ après correction', report[k].apres, '·', pts.map(([a, b]) => Math.round(a * 100) + '→' + Math.round(b * 100)).join(' '));
}
fs.writeFileSync(path.join(ROOT, 'data', 'foot-calib.json'), JSON.stringify({ updatedAt: new Date().toISOString(), map, report }, null, 2));
