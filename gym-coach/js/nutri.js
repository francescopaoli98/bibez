// Nutrizionista: menu settimanale (4 pasti al giorno) scritto dal Coach, lista della spesa con prezzi per supermercato.
// Tutto resta sul telefono (cifrato come il resto). kcal e prezzi sono STIME: i prezzi veri li metti tu dallo scontrino.
import { S, save } from './store.js';
import { h, tile, toast, openSheet, closeSheet, icon } from './ui.js';
import { gemini, aiReady } from './ai.js';
import { targets } from './nutrition.js';
import { addMeal, key, eaten } from './diario.js';

/* ---------- costanti ---------- */
const PASTI = [['colazione', 'Colazione', 'oggi'], ['pranzo', 'Pranzo', 'cibo'], ['spuntino', 'Spuntino', 'kcal'], ['cena', 'Cena', 'cibo']];
const QUOTA = { colazione: .2, pranzo: .33, spuntino: .12, cena: .35 };      // come si divide la giornata
const GG = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'], GL = ['L', 'M', 'M', 'G', 'V', 'S', 'D'];
const SEMPL = [['facile', 'Facilissimo', 'molto semplice: massimo 5 ingredienti, niente tecniche, tanti piatti pronti in pochi minuti'], ['normale', 'Normale', 'semplice, ricette di casa'], ['cucina', 'Mi piace cucinare', 'anche ricette più elaborate']];
const BUDGET = [['basso', 'Basso', 'basso: ingredienti economici (legumi, uova, pasta, riso, verdure di stagione, tonno, pollo)'], ['medio', 'Medio', 'medio'], ['libero', 'Libero', 'senza limiti di spesa']];
const EVITA = ['Lattosio', 'Glutine', 'Uova', 'Frutta secca', 'Pesce', 'Carne', 'Vegetariano'];
const CATENE = ['Lidl', 'Eurospin', 'Aldi', 'MD', 'Penny', 'Conad', 'Coop', 'Carrefour', 'Esselunga', 'Pam'];
const MODI = [['misto', 'Misto (dove costa meno)'], ['uno', 'Un solo negozio'], ['alcuni', 'Alcuni scelti da me']];
const REP = ['frutta e verdura', 'carne e pesce', 'latticini e uova', 'dispensa', 'surgelati', 'altro'];
const DEF = { sempl: 'facile', min: 20, budget: 'basso', evita: [], nonpiace: '', persone: 1, fuori: 'mai', citta: '', modo: 'misto', negozi: ['Lidl', 'Conad'] };

const fmt = (n) => Math.round(n).toLocaleString('it-IT');
const eur = (n) => '€' + n.toFixed(2).replace('.', ',');
const st = () => (S.nutri ||= { prefs: null, piano: null, done: {}, mio: {}, cat: {}, mai: [] });
const fotoCache = () => (st().foto ||= {});
const prefs = () => ({ ...DEF, ...(st().prefs || {}) });
const norm = (n) => String(n).toLowerCase().replace(/\s+/g, ' ').trim();
const num = (v, d = 0) => Math.max(0, Math.round(+v || d));
const todayIdx = () => (new Date().getDay() + 6) % 7;                        // 0 = lunedì
const nomePasto = (v) => PASTI.find(x => x[0] === v)?.[1] || v;
const piano = () => st().piano;

// kcal al giorno: dall'obiettivo del profilo, mai sotto il minimo di sicurezza
function kcalGiorno() {
  const t = targets(S.profile), min = S.profile?.sesso === 'uomo' ? 1500 : 1200;
  return { kcal: Math.max(t?.kcal || 2000, min), prot: t?.prot || Math.round((S.profile?.peso || 70) * 1.6), min, noTarget: !t };
}

/* ---------- Gemini ---------- */
const SYS = `Sei un nutrizionista italiano pratico e prudente. Scrivi menu semplici con cibi comuni dei supermercati italiani. Mai diete estreme, mai digiuni. Le kcal sono stime. Rispetta SEMPRE le intolleranze e i cibi da evitare. Rispondi SOLO con JSON valido, senza testo extra.`;
const PIATTO = `{"pasto":"colazione|pranzo|spuntino|cena","nome":"nome breve del piatto","en":"nome del piatto in inglese, semplice e generico (serve per cercare una foto), es. tuna pasta","min":minuti di preparazione,"kcal":intero,"p":g proteine,"c":g carboidrati,"g":g grassi,"ing":[{"n":"nome ingrediente","q":quantità per UNA persona,"u":"g|ml|pz"}]}`;
const UNITA = `Ingredienti: "q" è la quantità per UNA persona, "u" è "g" (solidi), "ml" (liquidi come latte, olio, passata) o "pz" (uova, frutti, lattine, vasetti). Per lo stesso alimento usa SEMPRE lo stesso nome in tutta la settimana (minuscolo, es. "petto di pollo", "pasta integrale"). Non scrivere sale, pepe, spezie, acqua.`;

function jparse(raw) { try { return JSON.parse(raw); } catch { const m = String(raw).match(/[\[{][\s\S]*[\]}]/); return m ? JSON.parse(m[0]) : null; } }
async function chiedi(system, text, ms = 90000) {
  const raw = await gemini({ system, contents: [{ role: 'user', parts: [{ text }] }], json: true, temperature: .6, ms });
  const o = jparse(raw); if (!o) throw new Error('Risposta non valida dal Coach. Riprova.'); return o;
}
function pulisci(o, pasto) {                       // controlla e ripulisce un piatto arrivato da Gemini
  const ing = (Array.isArray(o?.ing) ? o.ing : []).map(i => ({ n: String(i?.n || '').trim().slice(0, 40), q: Math.round((+i?.q || 0) * 10) / 10, u: ['g', 'ml', 'pz'].includes(i?.u) ? i.u : 'g' })).filter(i => i.n && i.q > 0).slice(0, 12);
  const kcal = num(o?.kcal); if (!o?.nome || kcal <= 0 || !ing.length) return null;
  return { id: 'd' + Math.random().toString(36).slice(2, 9), pasto, nome: String(o.nome).slice(0, 70), en: String(o.en || '').replace(/[^A-Za-z ,'-]/g, '').slice(0, 60), tag: String(o.tag || '').slice(0, 22), eur: +o.eur > 0 && +o.eur < 100 ? Math.round(o.eur * 100) / 100 : null, min: Math.min(120, num(o.min, 10)) || 10, kcal, p: num(o.p), c: num(o.c), g: num(o.g), ing, passi: null };
}
function vincoli(p) {
  const k = kcalGiorno(), q = (v) => Math.round(k.kcal * QUOTA[v] / 10) * 10;
  const s = SEMPL.find(x => x[0] === p.sempl)?.[2], b = BUDGET.find(x => x[0] === p.budget)?.[2];
  return `Obiettivo: ${k.kcal} kcal al giorno (colazione ~${q('colazione')}, pranzo ~${q('pranzo')}, spuntino ~${q('spuntino')}, cena ~${q('cena')}), proteine ~${k.prot} g al giorno. Semplicità: ${s}. Tempo massimo di preparazione: ${p.min} minuti per pasto. Budget: ${b}. Da evitare ASSOLUTAMENTE (intolleranze/scelte): ${p.evita.join(', ') || 'nessuna'}. Non piace: ${p.nonpiace || 'niente'}. ${p.fuori === 'volte' ? 'A pranzo spesso mangia fuori casa (lavoro): pranzi facili da portare, anche freddi.' : ''} Piatti scartati dall'utente (non riproporre): ${st().mai.slice(-20).join(', ') || 'nessuno'}. Cucina italiana di tutti i giorni; riusa gli stessi ingredienti in più piatti per spendere e sprecare meno.`;
}
async function chunk(p, from, to) {                // genera i giorni [from,to)
  const n = to - from, nomi = GG.slice(from, to).join(', ');
  const o = await chiedi(SYS, `${vincoli(p)}\n${UNITA}\nScrivi il menu di ${n} giorni (${nomi}), ognuno con 4 pasti nell'ordine colazione, pranzo, spuntino, cena. Varia i piatti (colazioni e spuntini possono ripetersi al massimo 3 volte nella settimana). Formato: {"giorni":[{"pasti":[${PIATTO}, ...4 piatti]}, ...${n} giorni]}`);
  const gg = (o.giorni || []).slice(0, n).map(g => PASTI.map(([v], i) => { const x = (g.pasti || []).find(y => y?.pasto === v) || g.pasti?.[i]; return pulisci(x, v); }));
  if (gg.length < n || gg.some(g => g.some(x => !x))) throw new Error('Il Coach ha dato un menu incompleto. Riprova.');
  return gg.map(pasti => ({ pasti }));
}
async function altri(p, di, pasto, cur) {            // 3 alternative per un pasto
  const k = kcalGiorno(), tg = Math.round(k.kcal * QUOTA[pasto] / 10) * 10;
  const gia = piano().giorni.flatMap(g => g.pasti.map(x => x.nome));
  const o = await chiedi(SYS, `${vincoli(p)}\n${UNITA}\nProponi 3 alternative per ${nomePasto(pasto).toLowerCase()} (${GG[di]}) al posto di "${cur.nome}" (${cur.kcal} kcal): simili per kcal (tra ${Math.round(cur.kcal * .9)} e ${Math.round(cur.kcal * 1.1)}), massimo ${p.min} minuti, DIVERSE da questi piatti: ${gia.join(', ')}. Formato: {"piatti":[${PIATTO}, ...3 piatti]}`, 60000);
  const r = (o.piatti || []).map(x => pulisci(x, pasto)).filter(Boolean);
  if (!r.length) throw new Error('Non ho trovato alternative. Riprova.'); return r;
}
async function giornoNuovo(p, di) {
  const o = await chiedi(SYS, `${vincoli(p)}\n${UNITA}\nScrivi un nuovo menu solo per ${GG[di]}, con 4 pasti (colazione, pranzo, spuntino, cena), diverso da questi piatti: ${piano().giorni.flatMap(g => g.pasti.map(x => x.nome)).join(', ')}. Formato: {"pasti":[${PIATTO}, ...4 piatti]}`, 60000);
  const pasti = PASTI.map(([v], i) => pulisci((o.pasti || []).find(y => y?.pasto === v) || o.pasti?.[i], v));
  if (pasti.some(x => !x)) throw new Error('Il Coach ha dato un menu incompleto. Riprova.'); return pasti;
}
async function passi(d) {
  const o = await chiedi(SYS, `Spiega in 3-5 passaggi brevi e chiari, in italiano semplice (con i tempi), come si prepara "${d.nome}" con: ${d.ing.map(i => `${i.q} ${i.u} ${i.n}`).join(', ')}. Formato: {"passi":["...", "..."]}`, 45000);
  const r = (o.passi || []).map(x => String(x).slice(0, 200)).filter(Boolean).slice(0, 6);
  if (!r.length) throw new Error('Non ho trovato i passaggi. Riprova.'); return r;
}

/* ---------- prezzi per supermercato (stime del Coach + prezzi tuoi) ---------- */
const negozi = () => { const p = prefs(); const l = p.modo === 'uno' ? p.negozi.slice(0, 1) : p.negozi; return l.length ? l : ['Supermercato']; };
function voci(pers = 1) {                           // ingredienti sommati su tutta la settimana
  const m = new Map();
  for (const g of piano()?.giorni || []) for (const d of g.pasti) for (const i of d.ing) {
    const k = norm(i.n), x = m.get(k) || { k, n: i.n, qty: 0, u: i.u }; x.qty += i.q * pers; m.set(k, x);
  }
  return [...m.values()];
}
const costo = (qty, u, p) => (u === 'pz' ? qty : qty / 1000) * p;
function scegli(k, u, qty) {                         // dove comprare e a quanto (stima o prezzo tuo)
  const s = st(), mio = s.mio[k], c = s.cat[k]?.p || {}, list = negozi();
  if (mio) { const pr = mio.pb != null ? mio.pb : c[mio.store]; return { store: mio.store, eur: pr != null ? costo(qty, u, pr) : null, mine: mio.pb != null }; }
  let best = null;
  for (const n of list) if (c[n] != null && (!best || c[n] < best.p)) best = { store: n, p: c[n] };
  return best ? { store: best.store, eur: costo(qty, u, best.p), mine: false } : { store: list[0], eur: null, mine: false };
}
const costoPiatto = (d) => { let t = 0, n = 0; for (const i of d.ing) { const r = scegli(norm(i.n), i.u, i.q); if (r.eur != null) { t += r.eur; n++; } } return n ? t : null; };
let pricing = null;
function serviPrezzi() {                             // chiede al Coach i prezzi che mancano; null se non serve nulla
  if (!piano() || !aiReady()) return null;
  const list = negozi(), mancano = voci().filter(v => !st().cat[v.k] || list.some(n => st().cat[v.k].p?.[n] == null));
  if (!mancano.length) return null;
  if (pricing) return pricing;
  const p = prefs();
  pricing = (async () => {
    for (let a = 0; a < mancano.length; a += 40) {            // a gruppi: risposte corte e veloci
      const grp = mancano.slice(a, a + 40);
      const o = await chiedi(SYS, `Stima i prezzi medi di oggi al supermercato in Italia${p.citta ? ` (zona: ${p.citta})` : ''} per questi alimenti, in ciascuno di questi negozi: ${list.join(', ')}. Prezzo in euro per kg se u=g, per litro se u=ml, per pezzo se u=pz. Prodotti base/marca del distributore. I discount (Lidl, Eurospin, Aldi, MD, Penny) costano in media il 15-25% in meno di Conad, Coop, Carrefour, Esselunga, Pam. Alimenti: ${grp.map(v => `${v.k} (u=${v.u})`).join('; ')}. Reparto: uno tra ${REP.join(' | ')}. Formato: {"voci":[{"k":"nome identico a quello dato","rep":"reparto","p":{"${list[0]}":1.5}}]}`, 60000);
      for (const v of o.voci || []) {
        const k = norm(v.k || ''); if (!grp.find(x => x.k === k)) continue;
        const pp = { ...(st().cat[k]?.p || {}) };
        for (const n of list) { const x = +v.p?.[n]; if (x > 0 && x < 300) pp[n] = Math.round(x * 100) / 100; }
        st().cat[k] = { rep: REP.includes(v.rep) ? v.rep : 'altro', p: pp };
      }
    }
    save();
  })().finally(() => { pricing = null; });
  return pricing;
}

/* ---------- foto dei piatti (dal web, indicative) ---------- */
// Cerco una foto con il nome inglese dato dal Coach: prima TheMealDB (foto di piatti), poi Wikipedia. Al sito arriva solo il nome del piatto.
// Se non trovo nulla (o sei offline) la scheda resta una card colorata con l'icona del cibo: mai vuota.
const STOP = new Set(['with', 'and', 'the', 'in', 'on', 'of', 'a', 'to', 'for']);
async function jget(u) {
  const c = new AbortController(), tm = setTimeout(() => c.abort(), 7000);
  try { const r = await fetch(u, { signal: c.signal }); return r.ok ? await r.json() : null; } catch { return null; } finally { clearTimeout(tm); }
}
const urlOk = (u) => typeof u === 'string' && /^https:\/\/[^"'()\s]+$/.test(u);
const pendingFoto = new Map();
function fotoUrl(d) {
  const q0 = (d.en || '').trim(); if (!q0) return Promise.resolve(null);
  const k = norm(q0), cache = fotoCache();
  if (k in cache) return Promise.resolve(cache[k] || null);
  if (pendingFoto.has(k)) return pendingFoto.get(k);
  const pr = (async () => {
    let seen = false, url = null;
    const words = [...new Set(q0.toLowerCase().split(/[^a-z]+/).filter(w => w.length >= 4 && !STOP.has(w)))].sort((a, b) => b.length - a.length).slice(0, 2);
    for (const q of [q0, ...words]) {
      const j = await jget('https://www.themealdb.com/api/json/v1/1/search.php?s=' + encodeURIComponent(q));
      if (j) seen = true;
      const u = j?.meals?.[0]?.strMealThumb; if (urlOk(u)) { url = u; break; }
    }
    if (!url) {
      const j = await jget('https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=' + encodeURIComponent(q0 + ' dish') + '&gsrlimit=1&prop=pageimages&piprop=thumbnail&pithumbsize=700&format=json&origin=*');
      if (j) seen = true;
      const pg = j?.query?.pages && Object.values(j.query.pages)[0], u = pg?.thumbnail?.source; if (urlOk(u)) url = u;
    }
    if (seen || url) { cache[k] = url || ''; save(); }          // il "non trovata" si ricorda solo se la rete rispondeva
    return url;
  })().finally(() => pendingFoto.delete(k));
  pendingFoto.set(k, pr); return pr;
}
const EMO = [[/zupp|minestr|ceci|lenticch|fagiol|legum/, '🍲', '#f59e0b,#b45309'], [/frittat|uov|omelette/, '🍳', '#facc15,#ca8a04'], [/insalat|verdur|zucchin|spinac|finocch/, '🥗', '#4ade80,#15803d'],
  [/pollo|tacchin|carne|manzo|hamburger|bistecc|maiale|prosciutt/, '🍗', '#fb923c,#9a3412'], [/tonno|pesce|salmon|merluzz|gamber|branzin/, '🐟', '#38bdf8,#0369a1'], [/pasta|spaghett|penne|gnocch|lasagn|fusill/, '🍝', '#ff9a3c,#e0431f'],
  [/riso|risott/, '🍚', '#a78bfa,#6d28d9'], [/yogurt|avena|fiocchi|cereal|latte|porridge|muesli/, '🥣', '#60a5fa,#1d4ed8'], [/mela|banana|frutt|aranc|pera|kiwi/, '🍎', '#f472b6,#be185d'], [/pane|toast|panin|piadin|galletta|gallette|tost/, '🥪', '#fbbf24,#b45309']];
function emojiFor(d) {
  const tx = norm(d.nome + ' ' + d.ing.map(i => i.n).join(' ')), x = EMO.find(([re]) => re.test(tx));
  return x ? { e: x[1], g: `linear-gradient(135deg,${x[2]})` } : { e: '🍽️', g: 'linear-gradient(135deg,#8d99b0,#3a4658)' };
}
function fotoBox(d, cls, ...kids) {                  // subito la card colorata, poi la foto appena arriva
  const f = emojiFor(d), el = h('div', { class: cls, style: `background:${f.g}` }, h('span', { class: 'nu-emo' }, f.e), ...kids);
  fotoUrl(d).then(u => { if (!u) return; const im = new Image(); im.onload = () => { el.style.background = `url("${u}") center/cover`; el.classList.add('has'); }; im.src = u; }).catch(() => {});
  return el;
}

/* ---------- aiuto UI ---------- */
// replaceChildren non scarta false/null (finirebbero scritti sullo schermo): qui sì
const put = (el, ...k) => el.replaceChildren(...k.flat(Infinity).filter(x => x != null && x !== false));
const tip = (...k) => h('div', { class: 'dg-tip' }, tile('idea', 12), h('span', {}, ...k));
const chip = (t, on, fn) => h('button', { class: 'chip' + (on ? ' on' : ''), onclick: fn }, t);
const lbl = (t) => h('div', { class: 'nu-lbl' }, t);
const back = (href) => h('a', { class: 'iconbtn', href, 'aria-label': 'Indietro' }, icon('chevl'));
const qtxt = (q, u) => u === 'pz' ? `${Math.ceil(q - .01)} pz` : q >= 1000 ? `${(q / 1000).toFixed(1).replace('.', ',').replace(',0', '')} ${u === 'ml' ? 'l' : 'kg'}` : `${q > 50 ? Math.round(q / 5) * 5 : Math.round(q)} ${u}`;
const onPlan = () => location.hash.startsWith('#/nutri');
const DISCL = 'Piano scritto dal Coach: kcal e prezzi sono stime. Con allergie serie o condizioni mediche chiedi a un dietologo e leggi sempre le etichette.';

/* ---------- Oggi: scheda d'ingresso ---------- */
const verbo = (v) => ({ colazione: 'stamattina', pranzo: 'a pranzo', spuntino: 'di spuntino', cena: 'stasera' })[v];
const pastoOra = () => { const o = new Date().getHours(); return o < 10 ? 'colazione' : o < 15 ? 'pranzo' : o < 18 ? 'spuntino' : 'cena'; };
// Grande scheda in cima a Oggi: «Cosa mangio stasera?»
export function oraCard() {
  return h('a', { class: 'nu-cta', href: '#/ora' }, h('div', { class: 'em' }, '🍽️'),
    h('div', {}, h('h3', {}, `Cosa mangio ${verbo(pastoOra())}?`), h('p', {}, '3 idee con foto, in base alle kcal che ti restano oggi')), h('div', { class: 'go' }, '›'));
}
export function nutriCard() {
  const p = piano(), v = pastoOra(), d = p?.giorni?.[todayIdx()]?.pasti.find(x => x.pasto === v);
  return h('a', { class: 'card row linkcard', href: '#/nutri', style: 'gap:14px' }, tile('cibo', 20),
    h('div', { class: 'grow' }, h('h3', {}, 'Piano di cibo'),
      h('p', { class: 'muted small' }, d ? `${nomePasto(v)}: ${d.nome} · ${d.kcal} kcal` : 'Menu della settimana e lista della spesa, fatti dal Coach')),
    h('span', { class: 'arrow' }, '›'));
}

/* ---------- pasto singolo: «cosa mangio adesso?» (senza piano) ---------- */
let ora = null;
export function viewOra({ render, go }) {
  ora = { pasto: pastoOra(), min: 15, casa: '', casaOn: false, alts: null, err: null, sel: null, tok: 0 };
  carica({ render, go });
}
const resto = () => kcalGiorno().kcal - eaten(key());
function targetOra() {                                     // kcal di questo pasto: la quota, ma tenendo conto di ciò che hai già mangiato (mai sotto ~200)
  const k = kcalGiorno(), q = Math.round(k.kcal * QUOTA[ora.pasto] / 10) * 10, r = Math.round(resto() / 10) * 10;
  return Math.max(200, Math.min(q, r > 0 ? r : q));
}
async function carica(ctx) {
  const o = ora, tok = ++o.tok;
  if (!aiReady()) { o.err = 'Per le idee serve il Coach.'; return disegnaOra(ctx); }
  o.alts = null; o.err = null; o.sel = null; disegnaOra(ctx);
  const tg = targetOra(), p = prefs();
  try {
    const r = await chiedi(SYS, `${vincoli(p)}\n${UNITA}\nProponi 3 idee diverse per ${nomePasto(o.pasto).toLowerCase()}, ognuna da circa ${tg} kcal (tra ${Math.round(tg * .9)} e ${Math.round(tg * 1.1)}), massimo ${o.min} minuti${o.casa.trim() ? `, usando se possibile quello che ha in casa: ${o.casa.trim().slice(0, 100)}` : ''}. Oggi ha già mangiato circa ${eaten(key())} kcal. Per ognuna aggiungi "tag" (una sola etichetta tra: Più saziante, Più veloce, Leggero, Più proteine) e "eur" (costo stimato in euro per una persona). Formato: {"piatti":[${PIATTO}, ...3 piatti]}`, 45000);
    if (tok !== o.tok) return;
    o.alts = (r.piatti || []).map(x => pulisci(x, o.pasto)).filter(Boolean);
    if (!o.alts.length) throw new Error('Non ho trovato idee. Riprova.');
  } catch (e) { if (tok !== o.tok) return; o.err = e.message; }
  if (location.hash === '#/ora') disegnaOra(ctx);
}
function disegnaOra(ctx) {
  const { render, go } = ctx, o = ora, redo = () => disegnaOra(ctx);
  if (o.sel) return dettaglioOra(ctx);
  const k = kcalGiorno(), mangiato = eaten(key()), r = Math.max(0, Math.round(resto() / 10) * 10), pct = Math.min(100, Math.round(mangiato / k.kcal * 100));
  const now = new Date(), oraTxt = `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`;
  const casa = h('input', { type: 'text', value: o.casa, maxlength: 100, placeholder: 'Es. uova, riso, zucchine', 'data-nosound': '', oninput: (e) => { o.casa = e.target.value; } });
  render(
    h('div', { class: 'row' }, back('#/oggi'), h('div', {}, h('div', { class: 'eyebrow' }, `${GG[todayIdx()]} · ore ${oraTxt}`), h('h1', { class: 'hi' }, `Cosa mangio ${verbo(o.pasto)}?`))),
    h('div', { class: 'nu-pasti' }, PASTI.map(([v, t]) => h('button', { class: v === o.pasto ? 'on' : '', onclick: () => { o.pasto = v; carica(ctx); } }, h('span', {}, ({ colazione: '🌅', pranzo: '🍝', spuntino: '🍎', cena: '🌙' })[v]), t))),
    h('div', { class: 'nu-resto' }, h('div', {}, mangiato ? 'Ti restano' : 'Obiettivo di oggi', h('div', {}, h('b', {}, `~${fmt(mangiato ? r : k.kcal)} kcal`))), h('div', { class: 'bar' }, h('i', { style: `width:${pct}%` })), h('span', {}, `su ${fmt(k.kcal)}`)),
    h('div', { class: 'chips', style: 'margin:12px 0' }, [10, 15, 30].map(m => chip(m + ' min', m === o.min, () => { o.min = m; carica(ctx); })), chip(o.casaOn || o.casa ? '− Cosa ho in casa' : '＋ Cosa ho in casa', false, () => { o.casaOn = !o.casaOn; redo(); })),
    (o.casaOn || o.casa) && h('div', { class: 'row', style: 'gap:8px;margin-bottom:6px' }, h('div', { class: 'grow' }, casa), h('button', { class: 'btn small', onclick: () => carica(ctx) }, 'Aggiorna')),
    !o.alts && !o.err && [0, 1, 2].map(() => h('div', { class: 'nu-ph sk' }, h('div', { class: 'im' }), h('div', { class: 'bd' }, h('b', {}, ' '), h('div', { class: 'mt' }, ' ')))),
    o.err && h('div', { class: 'card stack' }, h('p', {}, o.err), h('button', { class: 'btn small', onclick: () => carica(ctx) }, 'Riprova')),
    (o.alts || []).map(d => h('button', { class: 'nu-card', onclick: () => { o.sel = d; window.scrollTo(0, 0); redo(); } }, fotoBox(d, 'nu-ph im', h('div', { class: 'kc' }, String(d.kcal), h('small', {}, 'kcal')), d.tag && h('div', { class: 'tg' }, d.tag)),
      h('div', { class: 'bd' }, h('b', {}, d.nome), h('div', { class: 'mt' }, h('span', {}, `⏱ ${d.min} min`), h('span', {}, `💪 ${d.p} g proteine`), d.eur && h('span', {}, eur(d.eur)))))),
    o.alts && h('button', { class: 'btn ghost block', style: 'margin-top:12px', onclick: () => carica(ctx) }, 'Altre idee'),
    o.alts && h('p', { class: 'nu-note' }, 'Foto indicative dal web · kcal e costi stimati. Mangiare abbastanza conta: niente digiuni.'),
    h('div', { style: 'height:24px' }));
}
function dettaglioOra(ctx) {
  const { render, go } = ctx, o = ora, d = o.sel, redo = () => disegnaOra(ctx);
  const steps = h('div', { class: 'muted' }, d.passi ? '' : 'Preparo i passaggi…');
  const draw = (err) => put(steps, d.passi ? d.passi.map((x, i) => h('div', { class: 'nu-step' }, h('i', {}, String(i + 1)), x)) : h('div', { class: 'muted' }, err || 'Preparo i passaggi…'));
  if (d.passi) draw(); else if (aiReady()) passi(d).then(r => { d.passi = r; if (ora?.sel === d) draw(); }).catch(e => ora?.sel === d && draw(e.message)); else draw('Per i passaggi serve il Coach.');
  render(
    h('div', { class: 'nu-hero' }, fotoBox(d, 'nu-ph hi3'), h('button', { class: 'bk', 'aria-label': 'Indietro', onclick: () => { o.sel = null; redo(); } }, '‹')),
    h('div', { class: 'nu-ttl' }, h('div', { class: 'eyebrow', style: 'text-transform:none' }, `${nomePasto(d.pasto)}${d.tag ? ' · ' + d.tag.toLowerCase() : ''}`), h('h1', { class: 'hi nu-t' }, d.nome)),
    h('div', { class: 'nu-st3' }, h('div', {}, h('b', {}, d.min + ' min'), h('small', {}, 'Cucina')), h('div', {}, h('b', {}, String(d.kcal)), h('small', {}, 'kcal')), h('div', {}, h('b', {}, d.eur ? eur(d.eur) : d.p + ' g'), h('small', {}, d.eur ? 'Costo' : 'Proteine'))),
    h('div', { class: 'nu-macros' }, h('div', {}, h('b', {}, d.p + ' g'), 'proteine'), h('div', {}, h('b', {}, d.c + ' g'), 'carbo'), h('div', {}, h('b', {}, d.g + ' g'), 'grassi')),
    lbl('INGREDIENTI · 1 PERSONA'), d.ing.map(i => h('div', { class: 'nu-ing' }, i.n, h('span', {}, qtxt(i.q, i.u)))),
    lbl('COME SI FA'), steps,
    h('div', { style: 'height:110px' }),
    h('div', { class: 'nu-sticky' }, h('button', { class: 'btn big block', onclick: () => { addMeal(key(), { pasto: d.pasto, txt: d.nome, kcal: d.kcal, p: d.p, c: d.c, g: d.g }); toast('Segnato in Cibo ✅'); go('#/cibo'); } }, '✓ Ho mangiato questo'),
      h('div', { class: 'nu-note' }, 'Foto indicativa dal web · kcal stimate')));
}

/* ---------- per il Coach ---------- */
export function coachNutri() {
  const p = piano(); if (!p) return '';
  const d = p.giorni[todayIdx()];
  return `PIANO DI CIBO (Nutrizionista) di oggi: ${d.pasti.map(x => `${nomePasto(x.pasto)}: ${x.nome} (~${x.kcal} kcal)`).join('; ')}. Evita: ${[...prefs().evita, prefs().nonpiace].filter(Boolean).join(', ') || 'niente di particolare'}. L'utente può cambiare piatti e vedere la lista della spesa da Oggi → Piano di cibo.`;
}

/* ---------- pagina principale ---------- */
let draft = null, step = 1, busy = false, cur = null;
export function viewNutri({ render, go, sub, sub2 }) {
  const redo = () => viewNutri({ render, go, sub, sub2 });
  if (sub === 'nuovo' || sub === 'sup' || !piano()) {
    if (!draft || sub === 'nuovo') draft = structuredClone(prefs());
    step = sub === 'sup' ? 2 : 1;
    return busy ? caricamento(render) : wizard({ render, go, redo });
  }
  if (sub === 'lista') return viewLista({ render, go, redo });
  if (sub === 'piatto') return viewPiatto({ render, go, id: sub2 });
  return viewPiano({ render, go, redo });
}

function caricamento(render, t = 'Il Coach prepara la tua settimana…', s = 'Ci vuole circa un minuto. Puoi restare qui.') {
  render(h('div', { class: 'nu-load' }, h('div', { class: 'nu-dots' }, h('i'), h('i'), h('i')), h('h2', {}, t), h('p', { class: 'muted' }, s)));
}

/* ---- domande ---- */
function wizard({ render, go, redo }) {
  const d = draft, k = kcalGiorno();
  const toggle = (arr, v) => { const i = arr.indexOf(v); i >= 0 ? arr.splice(i, 1) : arr.push(v); };
  const row = (opts, cur, fn) => h('div', { class: 'chips' }, opts.map(([v, t]) => chip(t, cur === v, () => { fn(v); redo(); })));
  const head = (ey, t) => h('div', { class: 'row' }, step === 1 ? back(piano() ? '#/nutri' : '#/oggi') : h('a', { class: 'iconbtn', href: '#/nutri/nuovo', 'aria-label': 'Indietro' }, icon('chevl')), h('div', {}, h('div', { class: 'eyebrow' }, ey), h('h1', { class: 'hi' }, t)));
  if (step === 1) return render(head('Passo 1 di 2 · 1 minuto', 'Il tuo piano settimanale'), h('div', { class: 'stack' },
    h('h3', {}, 'Quanto vuoi che sia semplice?'), row(SEMPL, d.sempl, (v) => d.sempl = v),
    h('h3', {}, 'Minuti per cucinare ogni pasto'), row([10, 20, 30, 45].map(m => [m, String(m)]), d.min, (v) => d.min = v),
    h('h3', {}, 'Budget'), row(BUDGET, d.budget, (v) => d.budget = v),
    h('h3', {}, 'Intolleranze o cose che eviti'), h('div', { class: 'chips' }, EVITA.map(v => chip(v, d.evita.includes(v), () => { toggle(d.evita, v); redo(); }))),
    h('label', { class: 'field' }, 'Cosa non ti piace (se vuoi)', h('input', { type: 'text', value: d.nonpiace, maxlength: 120, placeholder: 'Es. funghi, olive', oninput: (e) => { d.nonpiace = e.target.value; } })),
    h('h3', {}, 'Per quante persone cucini?'), row([1, 2, 3, 4].map(n => [n, String(n)]), d.persone, (v) => d.persone = v),
    h('h3', {}, 'Pranzi fuori casa'), row([['mai', 'Mai'], ['volte', 'A volte (lavoro)']], d.fuori, (v) => d.fuori = v),
    tip(h('b', {}, '4 pasti al giorno'), ` per ~${fmt(k.kcal)} kcal${k.noTarget ? ' (aggiungi altezza, età e sesso nel profilo per un obiettivo su misura)' : ' (dal tuo obiettivo)'}. Mai diete estreme.`),
    h('button', { class: 'btn big block', onclick: () => go('#/nutri/sup') }, 'Avanti')));
  const max = d.modo === 'uno' ? 1 : d.modo === 'alcuni' ? 3 : CATENE.length;
  const pick = (n) => {
    if (d.modo === 'uno') d.negozi = [n];
    else if (d.negozi.includes(n)) d.negozi = d.negozi.filter(x => x !== n);
    else if (d.negozi.length >= max) return toast(`Al massimo ${max} negozi in questa modalità`);
    else d.negozi = [...d.negozi, n];
    redo();
  };
  render(head('Passo 2 di 2', 'Dove fai la spesa?'), h('div', { class: 'stack' },
    h('label', { class: 'field' }, 'Città o CAP', h('input', { type: 'text', value: d.citta, maxlength: 40, placeholder: 'Es. Bologna', oninput: (e) => { d.citta = e.target.value; } })),
    h('h3', {}, 'Come vuoi comprare?'), row(MODI, d.modo, (v) => { d.modo = v; d.negozi = v === 'uno' ? d.negozi.slice(0, 1) : v === 'alcuni' ? d.negozi.slice(0, 3) : d.negozi; }),
    h('h3', {}, 'I tuoi supermercati'), h('div', { class: 'chips' }, CATENE.map(n => chip(n, d.negozi.includes(n), () => pick(n)))),
    tip(h('b', {}, d.modo === 'uno' ? 'Un solo negozio' : 'Misto'), d.modo === 'uno' ? ': tutta la spesa lì, comodo e veloce.' : ': ogni cosa la segno dove costa meno tra i tuoi negozi. Meglio 2–3, così non giri troppo.'),
    tip('I prezzi sono ', h('b', {}, 'stime'), ' per catena. Quando compri, tocca un prezzo e metti quello vero: da lì in poi uso il tuo.'),
    h('button', { class: 'btn big block', onclick: () => crea({ render, go, redo }) }, 'Crea il piano')));
}

async function crea({ render, go, redo }) {
  const d = draft;
  if (!d.negozi.length) return toast('Scegli almeno un supermercato');
  if (!aiReady()) return toast('Per creare il piano serve il Coach');
  if (piano() && !confirm('Il piano di questa settimana verrà sostituito. Continuo?')) return;
  busy = true; caricamento(render);
  try {
    st().prefs = structuredClone(d);
    const [a, b] = await Promise.all([chunk(d, 0, 4), chunk(d, 4, 7)]);
    st().piano = { created: new Date().toISOString(), giorni: [...a, ...b] };
    st().done = {};
    const k = kcalGiorno();                       // giorni troppo lontani dall'obiettivo: un secondo tentativo
    await Promise.all(st().piano.giorni.map(async (g, i) => {
      const t = g.pasti.reduce((x, y) => x + y.kcal, 0);
      if (t >= k.kcal * .88 && t <= k.kcal * 1.12 && t >= k.min) return;
      try { g.pasti = await giornoNuovo(d, i); } catch { /* resta quello che c'è */ }
    }));
    save();
    if (onPlan()) caricamento(render, 'Cerco i prezzi dei tuoi supermercati…', 'Ancora qualche secondo.');
    try { await serviPrezzi(); } catch { /* i prezzi si riprovano quando apri la lista */ }
    cur = todayIdx(); toast('Piano pronto ✅');
  } catch (e) { toast(e.message, 6000); }
  finally { busy = false; if (onPlan()) { if (location.hash === '#/nutri') redo(); else go('#/nutri'); } }
}

/* ---- il piano ---- */
function viewPiano({ render, go, redo }) {
  const p = piano(), P = prefs(), i = cur == null ? (cur = todayIdx()) : cur, g = p.giorni[i], k = kcalGiorno();
  const tot = g.pasti.reduce((a, x) => a + x.kcal, 0), costi = g.pasti.map(costoPiatto), cs = costi.every(x => x != null) ? costi.reduce((a, x) => a + x, 0) : null;
  const rel = tot / k.kcal, msg = rel < .88 ? ['un po’ sotto l’obiettivo: mangiare abbastanza conta', 'warn'] : rel > 1.12 ? ['un po’ sopra l’obiettivo: nessun dramma', 'warn'] : ['in linea con il tuo obiettivo', 'ok'];
  const mealCard = (d, idx) => h('div', { class: 'nu-meal' }, h('a', { class: 'nu-main', href: '#/nutri/piatto/' + d.id }, fotoBox(d, 'nu-ph nu-thumb'),
    h('div', { class: 'grow' }, h('div', { class: 'nu-mt' }, PASTI[idx][1]), h('b', {}, d.nome), h('div', { class: 'nu-sub' }, `${d.min} min${costi[idx] != null ? ' · ' + eur(costi[idx]) : ''}`)),
    h('div', { class: 'nu-kc' }, String(d.kcal), h('small', {}, 'kcal'))),
    h('button', { class: 'nu-rf', 'aria-label': 'Cambia ' + nomePasto(d.pasto).toLowerCase(), onclick: () => swapSheet(i, d, redo) }, '↻'));
  const regen = async (btn) => {
    btn.disabled = true; btn.textContent = 'Preparo…';
    try { g.pasti = await giornoNuovo(P, i); save(); serviPrezzi()?.then(() => onPlan() && redo()).catch(() => {}); toast('Giorno rifatto ✅'); } catch (e) { toast(e.message, 6000); }
    redo();
  };
  render(
    h('div', { class: 'row' }, back('#/oggi'), h('div', {}, h('div', { class: 'eyebrow' }, `Settimana · ${SEMPL.find(x => x[0] === P.sempl)[1]} · ${P.min} min · budget ${P.budget}`), h('h1', { class: 'hi' }, 'Il tuo piano'))),
    h('div', { class: 'nu-days' }, GL.map((l, j) => h('button', { class: j === i ? 'on' : '', 'aria-label': GG[j], onclick: () => { cur = j; redo(); } }, l))),
    h('div', { class: 'nu-dayname' }, GG[i] + (i === todayIdx() ? ' · oggi' : '')),
    g.pasti.map(mealCard),
    h('div', { class: 'nu-tot' }, h('div', {}, h('div', {}, 'Totale del giorno'), h('b', {}, fmt(tot) + ' kcal')), h('div', { class: 'ok ' + msg[1] }, msg[0], cs != null && h('div', { class: 'cc' }, `${eur(cs)} per ${P.persone === 1 ? 'te' : 'una persona'}`))),
    h('div', { class: 'row', style: 'gap:8px;margin-top:10px' }, h('button', { class: 'btn ghost small grow', onclick: (e) => regen(e.currentTarget) }, '↻ Rigenera il giorno'), h('a', { class: 'btn ghost small grow', href: '#/nutri/lista' }, 'Lista della spesa')),
    tip('Tocca un piatto per ricetta e ingredienti. Con ', h('b', {}, '↻'), ' lo cambi quando vuoi: ti propongo 3 alternative.'),
    h('a', { class: 'btn ghost block', style: 'margin-bottom:8px', href: '#/ora' }, 'Cosa mangio adesso? (un solo pasto)'),
    h('button', { class: 'btn ghost block', onclick: () => go('#/nutri/nuovo') }, 'Cambia le domande e rifai la settimana'),
    h('p', { class: 'muted small', style: 'margin:10px 0 24px' }, DISCL));
}

/* ---- cambia un piatto ---- */
function swapSheet(di, d, redo) {
  let alts = null, err = null;
  const box = h('div', { class: 'stack' });
  const sostituisci = (n) => {
    const g = piano().giorni[di], ix = g.pasti.findIndex(x => x.id === d.id); if (ix < 0) return;
    g.pasti[ix] = n; save(); closeSheet(); toast('Cambiato ✅');
    serviPrezzi()?.then(() => onPlan() && redo()).catch(() => {});
    if (location.hash.startsWith('#/nutri/piatto')) location.hash = '#/nutri/piatto/' + n.id; else redo();
  };
  const draw = () => put(box, h('h2', {}, 'Cambia ' + nomePasto(d.pasto).toLowerCase()),
    !alts && !err && h('p', { class: 'muted' }, 'Cerco tre idee simili…'),
    err && h('p', { class: 'muted' }, err),
    alts && h('p', { class: 'muted small' }, 'Alternative simili per kcal e tempi:'),
    ...(alts || []).map(a => h('button', { class: 'nu-alt', onclick: () => sostituisci(a) }, tile('cibo', 12), h('div', {}, h('b', {}, a.nome), h('span', {}, `${a.min} min`)), h('em', {}, String(a.kcal)))),
    h('button', { class: 'btn ghost block', onclick: () => load() }, 'Un’altra idea'),
    h('button', { class: 'btn ghost block', onclick: () => { const m = st().mai; if (!m.includes(d.nome)) m.push(d.nome); save(); toast('Non te lo propongo più'); load(); } }, 'Non mi piace: non proporlo più'));
  async function load() {
    if (!aiReady()) { err = 'Serve il Coach per le alternative.'; return draw(); }
    alts = null; err = null; draw();
    try { alts = await altri(prefs(), di, d.pasto, d); } catch (e) { err = e.message; }
    draw();
  }
  openSheet(box); load();
}

/* ---- un piatto ---- */
function viewPiatto({ render, go, id }) {
  let di = -1, d = null;
  piano()?.giorni.forEach((g, i) => { const x = g.pasti.find(y => y.id === id); if (x) { di = i; d = x; } });
  if (!d) return go('#/nutri');
  const P = prefs(), pers = P.persone, c = costoPiatto(d), redo = () => viewPiatto({ render, go, id });
  const ing = d.ing.map(i => h('div', { class: 'nu-ing' }, i.n, h('span', {}, qtxt(i.q * pers, i.u))));
  const stepsBox = h('div');
  const drawSteps = (err) => put(stepsBox, 
    d.passi ? d.passi.map((t, i) => h('div', { class: 'nu-step' }, h('i', {}, String(i + 1)), t))
      : h('div', { class: 'muted' }, err || 'Preparo i passaggi…'),
    !d.passi && err && h('button', { class: 'btn ghost small', onclick: caricaPassi }, 'Riprova'));
  async function caricaPassi() {
    if (!aiReady()) return drawSteps('Per i passaggi serve il Coach.');
    drawSteps();
    try { d.passi = await passi(d); save(); } catch (e) { drawSteps(e.message); return; }
    drawSteps();
  }
  render(
    h('div', { class: 'row' }, back('#/nutri'), h('div', {}, h('div', { class: 'eyebrow' }, `${nomePasto(d.pasto)} · ${GG[di].toLowerCase()}`), h('h1', { class: 'hi nu-t' }, d.nome))),
    fotoBox(d, 'nu-ph nu-banner'),
    h('div', { class: 'stats3', style: 'margin-top:10px' },
      h('div', { class: 'st' }, tile('tempo', 14), h('b', {}, d.min + ' min'), h('small', {}, 'Cucina')),
      h('div', { class: 'st' }, tile('kcal', 14), h('b', {}, String(d.kcal)), h('small', {}, 'kcal')),
      h('div', { class: 'st' }, tile('peso', 14), h('b', {}, c != null ? eur(c) : '—'), h('small', {}, 'Costo'))),
    h('div', { class: 'nu-macros' }, h('div', {}, h('b', {}, d.p + ' g'), 'proteine'), h('div', {}, h('b', {}, d.c + ' g'), 'carbo'), h('div', {}, h('b', {}, d.g + ' g'), 'grassi')),
    lbl(`INGREDIENTI · ${pers === 1 ? '1 PERSONA' : pers + ' PERSONE'}`), ing,
    lbl('COME SI FA'), stepsBox,
    h('button', { class: 'btn big block', style: 'margin-top:16px', onclick: () => { addMeal(key(), { pasto: d.pasto, txt: d.nome, kcal: d.kcal, p: d.p, c: d.c, g: d.g }); toast('Segnato in Cibo ✅'); go('#/cibo'); } }, '✓ Ho mangiato questo'),
    h('button', { class: 'btn ghost block', style: 'margin-top:8px', onclick: () => swapSheet(di, d, redo) }, 'Cambia ' + nomePasto(d.pasto).toLowerCase()),
    h('p', { class: 'muted small', style: 'margin:10px 0 24px' }, 'Kcal, macro e costi sono stime. Con allergie serie leggi sempre le etichette.'));
  if (d.passi) drawSteps(); else caricaPassi();
}

/* ---- lista della spesa ---- */
function viewLista({ render, go, redo }) {
  const P = prefs(), S_ = st(), list = voci(P.persone);
  if (!list.length) return go('#/nutri');
  const need = serviPrezzi();
  if (need) need.then(() => onPlan() && location.hash === '#/nutri/lista' && redo()).catch(e => toast(e.message, 5000));
  const righe = list.map(v => ({ ...v, ...scegli(v.k, v.u, v.qty), rep: S_.cat[v.k]?.rep || 'altro', done: !!S_.done[v.k] }));
  const stores = [...new Set([...negozi(), ...righe.map(r => r.store)])];
  const gruppi = stores.map(n => ({ n, r: righe.filter(r => r.store === n).sort((a, b) => REP.indexOf(a.rep) - REP.indexOf(b.rep) || a.n.localeCompare(b.n)) })).filter(g => g.r.length);
  const sub = (rs) => rs.filter(r => !r.done).reduce((a, r) => a + (r.eur || 0), 0);
  const tot = righe.filter(r => !r.done).reduce((a, r) => a + (r.eur || 0), 0), senza = righe.some(r => !r.done && r.eur == null);
  const riga = (r) => h('div', { class: 'nu-r' + (r.done ? ' d' : '') },
    h('button', { class: 'nu-cb' + (r.done ? ' on' : ''), 'aria-label': r.done ? 'Da comprare' : 'Segnato', onclick: () => { if (r.done) delete S_.done[r.k]; else S_.done[r.k] = true; save(); redo(); } }, r.done ? '✓' : ''),
    h('div', { class: 'grow' }, h('b', {}, r.n), h('div', { class: 'nu-q' }, qtxt(r.qty, r.u) + ' · ' + r.rep)),
    h('button', { class: 'nu-pr' + (r.mine ? ' mine' : ''), onclick: () => prezzoSheet(r, redo) }, r.eur != null ? (r.mine ? '✓ ' : '~') + eur(r.eur) : '—'));
  render(
    h('div', { class: 'row' }, back('#/nutri'), h('div', {}, h('div', { class: 'eyebrow' }, `Settimana · ${P.persone === 1 ? '1 persona' : P.persone + ' persone'} · ${P.modo === 'uno' ? stores[0] : 'misto'}`), h('h1', { class: 'hi' }, 'Lista della spesa'))),
    need && h('p', { class: 'muted small' }, 'Cerco i prezzi… intanto puoi spuntare quello che hai già.'),
    gruppi.map(g => h('div', { class: 'nu-sp' }, h('div', { class: 'nu-h' }, g.n, h('span', {}, sub(g.r) ? eur(sub(g.r)) : '')), g.r.map(riga))),
    h('div', { class: 'nu-btot' }, h('div', {}, h('div', { style: 'font-weight:800' }, 'Totale stimato'), h('div', { class: 'nu-q' }, '~ stima · ✓ prezzo tuo' + (senza ? ' · alcuni prezzi mancano' : ''))), h('b', {}, eur(tot))),
    tip('Spunta quello che hai già o che hai preso: il totale è quello che resta da comprare. Tocca un prezzo per mettere quello dello scontrino: lo ricordo per le prossime volte.'),
    h('p', { class: 'muted small', style: 'margin:6px 0 24px' }, 'Prezzi stimati dal Coach per catena: non sono letti dai siti dei supermercati e le confezioni reali possono costare un po’ di più.'));
}
function prezzoSheet(r, redo) {
  const S_ = st(); let store = r.store;
  const chips = h('div', { class: 'chips' }), inp = h('input', { type: 'text', inputmode: 'decimal', placeholder: r.eur != null ? r.eur.toFixed(2).replace('.', ',') : 'es. 2,50' });
  const draw = () => chips.replaceChildren(...[...new Set([...negozi(), r.store])].map(n => chip(n, n === store, () => { store = n; draw(); })));
  draw();
  openSheet(h('div', { class: 'stack' }, h('h2', {}, 'Prezzo: ' + r.n), h('p', { class: 'muted small' }, `${qtxt(r.qty, r.u)} · ${r.eur != null ? 'ora è ' + (r.mine ? 'il tuo prezzo' : 'una stima') : 'prezzo non disponibile'}`),
    h('label', { class: 'field' }, 'Quanto l’hai pagato? (€)', inp), h('p', { class: 'muted small' }, 'Dove lo compri:'), chips,
    h('button', { class: 'btn big block', onclick: () => {
      const v = parseFloat(String(inp.value).replace(',', '.'));
      if (inp.value.trim() && !(v > 0 && v < 500)) return toast('Scrivi un prezzo valido');
      const pb = inp.value.trim() ? (r.u === 'pz' ? v / r.qty : v / (r.qty / 1000)) : null;
      S_.mio[r.k] = { store, pb: pb != null ? Math.round(pb * 100) / 100 : null };
      save(); closeSheet(); toast(pb != null ? 'Salvato: userò il tuo prezzo' : 'Cambiato negozio'); redo();
    } }, 'Salva'),
    S_.mio[r.k] && h('button', { class: 'btn ghost block', onclick: () => { delete S_.mio[r.k]; save(); closeSheet(); redo(); } }, 'Torna alla stima')));
}
