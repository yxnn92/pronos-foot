// Vraies cotes Betclic (France) via The Odds API, offre gratuite : 500 crédits par mois.
// 1 crédit par compétition et par type de pari → on relève les cotes UNE fois par jour (≈ 20 h d'écart),
// et seulement pour les compétitions qui ont un match dans les 36 h. Clé dans le secret GitHub ODDS_API_KEY. (ajoutée le 05/12/2026)
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const OUT = path.join(DATA, 'betclic.json');
const KEY = process.env.ODDS_API_KEY;
const NOW = Date.now(), H = 3600e3;
const SPORTS = {
  'eng.1': 'soccer_epl', 'esp.1': 'soccer_spain_la_liga', 'ita.1': 'soccer_italy_serie_a', 'ger.1': 'soccer_germany_bundesliga',
  'fra.1': 'soccer_france_ligue_one', 'uefa.champions': 'soccer_uefa_champs_league', 'uefa.europa': 'soccer_uefa_europa_league',
  'uefa.europa.conf': 'soccer_uefa_europa_conference_league', nba: 'basketball_nba',
};
const readJSON = async (f, d) => { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch { return d; } };

async function main() {
  const prev = await readJSON(OUT, { fetchedAt: null, events: [] });
  if (!KEY) { console.log('[Betclic] pas de clé ODDS_API_KEY : on garde les cotes estimées'); return; }
  const force = process.argv.includes('--force');
  if (!force && prev.fetchedAt && NOW - Date.parse(prev.fetchedAt) < 20 * H) { console.log('[Betclic] cotes déjà relevées il y a moins de 20 h'); return; }
  // compétitions avec un match dans les 36 prochaines heures (d'après la dernière mise à jour)
  const M = await readJSON(path.join(DATA, 'matches.json'), { matches: [] }), NB = await readJSON(path.join(DATA, 'nba.json'), { games: [] });
  const soon = (d) => { const t = Date.parse(d) - NOW; return t > 0 && t < 36 * H; };
  const wanted = new Set(M.matches.filter((m) => m.state === 'pre' && soon(m.date)).map((m) => m.slug).filter((s) => SPORTS[s]));
  if ((NB.games || []).some((g) => g.state === 'pre' && soon(g.date))) wanted.add('nba');
  if (!wanted.size) { console.log('[Betclic] aucun match dans les 36 h : rien à relever'); return; }
  const events = [...prev.events.filter((e) => Date.parse(e.date) > NOW - 6 * H)];
  let remaining = prev.remaining ?? null, used = 0, ok = 0;
  for (const slug of wanted) {
    const markets = slug === 'nba' ? 'h2h' : 'h2h,totals';
    const url = `https://api.the-odds-api.com/v4/sports/${SPORTS[slug]}/odds?apiKey=${KEY}&bookmakers=betclic_fr&markets=${markets}&oddsFormat=decimal&dateFormat=iso`;
    const r = await fetch(url).catch(() => null);
    if (!r?.ok) { console.log('[Betclic]', slug, 'erreur', r?.status, r ? (await r.text()).slice(0, 200) : ''); if (r?.status === 401 || r?.status === 429) break; continue; }
    remaining = +(r.headers.get('x-requests-remaining') ?? remaining); used += +(r.headers.get('x-requests-last') || 0);
    const list = await r.json(); ok++;
    for (const ev of list) {
      const bk = ev.bookmakers?.find((b) => b.key === 'betclic_fr'); if (!bk) continue;
      const h2h = bk.markets.find((m) => m.key === 'h2h'), tot = bk.markets.find((m) => m.key === 'totals');
      const pr = (name) => h2h?.outcomes.find((o) => o.name === name)?.price ?? null;
      const x = { slug, id: ev.id, date: ev.commence_time, home: ev.home_team, away: ev.away_team, at: bk.last_update || new Date(NOW).toISOString() };
      if (h2h) x.h2h = slug === 'nba' ? [pr(ev.home_team), pr(ev.away_team)] : [pr(ev.home_team), pr('Draw'), pr(ev.away_team)];
      if (tot) {
        const lines = [...new Set(tot.outcomes.map((o) => o.point))];
        const line = lines.includes(2.5) ? 2.5 : lines[0];
        const ov = tot.outcomes.find((o) => o.name === 'Over' && o.point === line), un = tot.outcomes.find((o) => o.name === 'Under' && o.point === line);
        if (ov && un) x.totals = { line, over: ov.price, under: un.price };
      }
      const i = events.findIndex((e) => e.id === ev.id); if (i >= 0) events[i] = x; else events.push(x);
    }
    console.log('[Betclic]', slug, list.length, 'matchs');
  }
  if (!ok) { console.log('[Betclic] aucune réponse valide : on réessaiera au prochain passage'); return; }
  await fs.writeFile(OUT, JSON.stringify({ fetchedAt: new Date(NOW).toISOString(), remaining, used, events }, null, 1));
  console.log('[Betclic] crédits utilisés', used, '· restants ce mois', remaining);
}
main().catch((e) => { console.error('[Betclic] échec', e.message); });
