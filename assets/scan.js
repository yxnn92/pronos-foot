// =================== Lecture d'une capture de pari (gratuit, sur le téléphone) ===================
// 1) on prépare l'image (texte clair sur fond sombre → texte noir sur fond blanc)
// 2) Tesseract (reconnaissance de texte, fichiers dans assets/ocr, rien n'est envoyé sur internet)
// 3) on reconnaît la mise en page des tickets Winamax : match, pari, cote, mise, gains.
// Marche aussi avec du texte collé (iPhone : appui long sur la capture → « Copier le texte »).

let workerP = null;
function loadScript(src) {
  return new Promise((ok, ko) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => ko(new Error('Chargement impossible')); document.head.appendChild(s); });
}
async function getWorker(onProgress) {
  if (!workerP) {
    workerP = (async () => {
      const base = new URL('./ocr/', import.meta.url).href;
      if (!window.Tesseract) await loadScript(base + 'tesseract.min.js');
      const w = await window.Tesseract.createWorker('fra', 1, {
        workerPath: base + 'worker.min.js', corePath: base, langPath: base, gzip: true,
        logger: (m) => onProgress?.(m),
      });
      await w.setParameters({ preserve_interword_spaces: '1' });
      return w;
    })();
    workerP.catch(() => { workerP = null; });
  }
  return workerP;
}

// ---------- préparation de l'image ----------
// Binarisation « locale » : un pixel devient noir s'il s'écarte nettement de la moyenne de son voisinage.
// Ça marche pour le texte blanc sur fond sombre ET pour le texte sombre sur fond clair (cote dans un cadre blanc).
async function prepare(file) {
  const bmp = await createImageBitmap(file);
  const W = Math.min(1400, Math.max(1000, bmp.width)), scale = W / bmp.width, H = Math.round(bmp.height * scale);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, W, H);
  const im = g.getImageData(0, 0, W, H), d = im.data, n = W * H;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) lum[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  // image intégrale pour la moyenne locale
  const S = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += lum[y * W + x]; S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + row; } }
  // grand voisinage : on sait si le fond autour est sombre ou clair, puis on remet tout en « texte foncé sur fond blanc »
  const r = Math.round(W / 14);
  for (let y = 0; y < H; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(H, y + r + 1);
    for (let x = 0; x < W; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(W, x + r + 1);
      const mean = (S[y1 * (W + 1) + x1] - S[y0 * (W + 1) + x1] - S[y1 * (W + 1) + x0] + S[y0 * (W + 1) + x0]) / ((y1 - y0) * (x1 - x0));
      const L = lum[y * W + x], diff = mean < 128 ? L - mean : mean - L;
      const v = diff > 45 ? 0 : diff > 25 ? 128 : 255, k = (y * W + x) * 4;
      d[k] = d[k + 1] = d[k + 2] = v; d[k + 3] = 255;
    }
  }
  g.putImageData(im, 0, 0);
  return c;
}

export async function readImage(file, onProgress) {
  const w = await getWorker(onProgress);
  const canvas = await prepare(file);
  const { data } = await w.recognize(canvas);
  return data.text || '';
}

// ---------- compréhension du texte ----------
const num = (s) => parseFloat(String(s).replace(/\s/g, '').replace(',', '.'));
const ODDS_END = /(\d{1,3}[,.]\d{2})\s*$/;
const MONEY = /(\d{1,6}(?:[,.]\d{1,2})?)\s*€/g;
const clean = (s) => s.replace(/[|«»“”"‘’`~_]/g, ' ').replace(/^[^A-Za-zÀ-ÿ0-9]+/, '').replace(/\s+[xX×✕]$/, '').replace(/\s{2,}/g, ' ').trim();
const isEvent = (s) => /^[A-Za-zÀ-ÿ0-9.'’ ]{2,40}\s[-–]\s[A-Za-zÀ-ÿ0-9.'’ ]{2,40}$/.test(s) && !ODDS_END.test(s);
const NOISE = /parieur|joueurs-info|gouvernement|combo booster|ajoute une|appel non|^simple|^combin|all-in|gains potentiels|^parier|^\d{1,2}:\d{2}/i;

export function parseSlip(text) {
  const lines = String(text).split(/\n+/).map(clean).filter((l) => l.length > 1);
  const legs = []; let ev = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (NOISE.test(l)) continue;
    if (isEvent(l)) { ev = l.replace(/\s[-–]\s/, ' - '); continue; }
    const m = l.match(ODDS_END);
    if (m && ev) {
      const odds = num(m[1]);
      if (odds < 1.01 || odds > 500) continue;
      let body = l.slice(0, m.index).trim();
      // le texte du pari est parfois coupé sur la ligne du dessus (ou lu deux fois)
      const prev = lines[i - 1];
      if (prev && prev !== ev && !isEvent(prev) && !ODDS_END.test(prev) && !NOISE.test(prev) && / - /.test(prev) && !/ - /.test(body)) body = prev;
      else if (prev && prev !== ev && !isEvent(prev) && !ODDS_END.test(prev) && !NOISE.test(prev) && body.length < 4) body = prev + ' ' + body;
      const [market, ...rest] = body.split(/\s[-–]\s/);
      const sel = rest.join(' - ').trim();
      legs.push({ ev, market: sel ? market.trim() : '', sel: sel || market.trim(), odds });
      ev = null;
    }
  }
  const all = lines.join('\n');
  const money = (re) => { const m = all.match(re); return m ? num(m[1]) : null; };
  let stake = money(/parier\s+(\d{1,6}(?:[,.]\d{1,2})?)\s*€/i) ?? money(/mise[^\d\n]{0,12}(\d{1,6}(?:[,.]\d{1,2})?)\s*€/i);
  const gain = money(/gains?\b[^\d\n]{0,40}(\d{1,7}(?:[,.]\d{1,2})?)\s*€/i);
  let odds = money(/cote(?:\s+totale)?[^\d\n]{0,10}(\d{1,3}[,.]\d{2})/i);
  if (stake == null) { // champ de mise seul sur sa ligne (ex. « 9,8 € »), en ignorant les boutons 10/20/50/100 €
    for (const l of lines) { const m = l.match(/^(\d{1,6}(?:[,.]\d{1,2})?)\s*€?\s*(\d{1,3}[,.]\d{2})?$/); if (m && l.includes('€') && ![10, 20, 50, 100].includes(num(m[1]))) { stake = num(m[1]); if (m[2]) odds = odds ?? num(m[2]); break; } }
  }
  const prod = legs.length ? Math.round(legs.reduce((t, l) => t * l.odds, 1) * 100) / 100 : null;
  if (odds == null && stake && gain) odds = Math.round((gain / stake) * 100) / 100;
  if (odds == null) odds = prod;
  let status = 'pending';
  if (/\b(gagn[ée]|remport[ée])\b/i.test(all) && !/gains? potentiels?/i.test(all)) status = 'won';
  if (/\bperdu\b/i.test(all)) status = 'lost';
  if (/rembours[ée]|annul[ée]/i.test(all)) status = 'void';
  if (/cash.?out/i.test(all) && /encaiss/i.test(all)) status = 'cashout';
  const bm = /winamax/i.test(all) ? 'Winamax' : /betclic/i.test(all) ? 'Betclic' : /unibet/i.test(all) ? 'Unibet' : /parions/i.test(all) ? 'Parions Sport' : 'Winamax';
  return { legs, stake, odds, gain, status, bm, raw: text };
}

// ---------- rattacher les paris aux matchs du site (pour le réglage automatique) ----------
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(fc|ac|as|sc|cf|rc|ss|ssc|afc|us|ogc|olympique|de|le|la|club)\b/g, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const ALIAS = { 'come': 'como', 'milan': 'milan', 'inter': 'internazionale', 'om': 'marseille', 'psg': 'paris saint germain', 'ol': 'lyon', 'bayern munich': 'bayern', 'naples': 'napoli', 'rome': 'roma', 'turin': 'torino', 'leipzig': 'rb leipzig', 'borussia dortmund': 'dortmund', 'betis seville': 'real betis', 'seville': 'sevilla', 'atletico madrid': 'atletico', 'manchester utd': 'manchester united', 'man united': 'manchester united', 'man city': 'manchester city', 'tottenham': 'tottenham hotspur', 'wolverhampton': 'wolves' };
function teamScore(a, t) {
  const x = norm(ALIAS[norm(a)] || a), names = [t.name, t.short, t.abbr, t.display].filter(Boolean).map(norm);
  let best = 0;
  for (const y of names) {
    if (!y) continue;
    if (x === y) return 1;
    if (y.includes(x) || x.includes(y)) best = Math.max(best, 0.85);
    const wx = x.split(' ').filter((w) => w.length > 2), wy = new Set(y.split(' '));
    const common = wx.filter((w) => wy.has(w)).length;
    if (common) best = Math.max(best, 0.5 + 0.3 * (common / wx.length));
  }
  return best;
}
export function findMatch(ev, matches) {
  const [a, b] = String(ev).split(/\s[-–]\s/); if (!a || !b) return null;
  let best = null, bs = 0;
  for (const m of matches || []) {
    if (!m.h || !m.a || m.completed) continue;
    const s = Math.min(teamScore(a, m.h), teamScore(b, m.a));
    if (s > bs) { bs = s; best = m; }
  }
  return bs >= 0.6 ? best : null;
}
// Traduit le pari Winamax en pari du site (type|clé), quand c'est un marché qu'on sait corriger.
export function legRef(leg, m) {
  const mk = norm(leg.market), sel = norm(leg.sel), h = (t) => teamScore(leg.sel, t) >= 0.6;
  const said = (t) => sel.includes(norm(t.short || '')) || sel.includes(norm(t.name || '')) || teamScore(sel.replace(/ ou .*| match nul.*/, ''), t) >= 0.6;
  if (/2 equipes marquent|deux equipes marquent/.test(mk)) return `${m.id}|BTTS|${/oui/.test(sel) ? 'yes' : 'no'}`;
  if (/double chance/.test(mk)) {
    const nul = /nul/.test(sel), hs = said(m.h), as = said(m.a);
    if (nul && hs) return `${m.id}|DC|1N`; if (nul && as) return `${m.id}|DC|N2`; if (hs && as) return `${m.id}|DC|12`;
  }
  if (/resultat|vainqueur|1n2|issue du match/.test(mk) || (!mk && (h(m.h) || h(m.a) || /nul/.test(sel)))) {
    if (/nul/.test(sel)) return `${m.id}|1N2|d`; if (h(m.h)) return `${m.id}|1N2|h`; if (h(m.a)) return `${m.id}|1N2|a`;
  }
  if (/nombre de buts|total de buts|buts? total|plus moins/.test(mk) || /^(plus|moins) de \d/.test(sel)) {
    const g = sel.match(/(plus|moins) de (\d+)[ ,.]?(\d)?/); if (g) return `${m.id}|Buts|${g[1] === 'plus' ? 'o' : 'u'}${g[2]}.${g[3] || 5}`;
  }
  return null;
}
