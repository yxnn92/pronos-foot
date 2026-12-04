// Retrouve les cotes Betclic d'un match (noms d'équipes différents entre ESPN et The Odds API).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'betclic.json');
const STOP = new Set(['fc', 'cf', 'ac', 'as', 'sc', 'afc', 'ssc', 'sv', 'vfb', 'vfl', 'tsg', 'fsv', 'rc', 'og', 'cd', 'ud', 'rcd', 'ca', 'club', 'de', 'la', 'le', 'the', 'calcio', '1899', '1900', '1846', '1907', '1909', '04', '05', '1', 'and', 'hotspur', 'albion', 'wanderers', 'city', 'united', 'utd']);
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ');
const toks = (s) => norm(s).split(/\s+/).filter((t) => t && !STOP.has(t));
function sim(names, b) {
  const nb = norm(b).replace(/\s+/g, ''), tb = toks(b);
  let best = 0;
  for (const a of names.filter(Boolean)) {
    const na = norm(a).replace(/\s+/g, '');
    if (na === nb) return 1;
    const ta = toks(a), inter = ta.filter((t) => tb.some((u) => u === t || (t.length >= 4 && u.length >= 4 && (u.startsWith(t) || t.startsWith(u))))).length;
    const s = inter / Math.max(1, Math.min(ta.length, tb.length));
    if (s > best) best = s;
    if ((na.length >= 5 && nb.includes(na)) || (nb.length >= 5 && na.includes(nb))) best = Math.max(best, 0.9);
  }
  return best;
}
let DB = null;
export function betclicData() {
  if (!DB) { try { DB = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { DB = { events: [] }; } }
  return DB;
}
// slug : 'eng.1'… ou 'nba' ; hNames / aNames : les noms possibles de chaque équipe chez ESPN
export function findBetclic(slug, date, hNames, aNames) {
  const t = Date.parse(date); let best = null;
  for (const e of betclicData().events || []) {
    if (e.slug !== slug || Math.abs(Date.parse(e.date) - t) > 3 * 3600e3) continue;
    const s = Math.min(sim(hNames, e.home), sim(aNames, e.away));
    if (s >= 0.5 && (!best || s > best.s)) best = { s, e };
  }
  return best?.e || null;
}
