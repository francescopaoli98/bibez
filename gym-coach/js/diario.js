// Il tuo giorno, diario a calendario, cibo (stima kcal col Coach) e prima/dopo.
// Tutto resta sul telefono (cifrato come il resto dei dati). Le kcal sono STIME, mai misure.
import { S, save } from './store.js';
import { h, icon, tile, toast, openSheet, closeSheet } from './ui.js';
import { gemini, aiReady } from './ai.js';
import { targets, basale } from './nutrition.js';
import { startVoice, voiceMode } from './voice.js';

const pad = (n) => String(n).padStart(2, '0');
export const key = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayOf = (iso) => key(new Date(iso));
const MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
const GIORNI = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const PASTI = [['colazione', 'Colazione'], ['pranzo', 'Pranzo'], ['spuntino', 'Spuntino'], ['cena', 'Cena']];
const pastoNome = (v) => PASTI.find(x => x[0] === v)?.[1] || 'Pasto';
const r10 = (n) => Math.round(n / 10) * 10;
const fmt = (n) => Math.round(n).toLocaleString('it-IT');
const nome = () => (S.profile?.nome || S.account?.name || '').split(' ')[0];
const longDay = (k) => { const [y, m, d] = k.split('-').map(Number); const dt = new Date(y, m - 1, d); return `${GIORNI[dt.getDay()]} ${d} ${MESI[m - 1].toLowerCase()}`; };

/* ---------- dati ---------- */
export const dget = (k) => S.diario?.[k] || { m: [], acqua: 0 };
const dset = (k) => { S.diario = S.diario || {}; return (S.diario[k] ||= { m: [], acqua: 0 }); };
const sum = (m, f) => m.reduce((a, x) => a + (+x[f] || 0), 0);
// segna un pasto nel diario (usato anche dal Nutrizionista)
export function addMeal(k, m) { dset(k).m.push({ id: 'm' + Date.now().toString(36), ...m }); save(); }
export const eaten = (k) => sum(dget(k).m, 'kcal');
export const acts = (k) => (S.history || []).filter(w => dayOf(w.date) === k);
const exKcal = (k) => acts(k).reduce((a, w) => a + (w.kcal || 0), 0);
// Bruciato in una giornata (stima) = calorie di base + allenamenti registrati
export const bruciato = (k) => { const b = basale(S.profile); return b == null ? null : b + exKcal(k); };
export function streak() {                               // giorni di fila con almeno un'attività (oggi può ancora mancare)
  const set = new Set((S.history || []).map(w => dayOf(w.date)));
  const d = new Date(); let n = 0;
  if (!set.has(key(d))) d.setDate(d.getDate() - 1);
  while (set.has(key(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
export const oraGiorno = () => S.giorno?.ora || '17:30';
export const dopoOra = () => { const [hh, mm] = oraGiorno().split(':').map(Number); const n = new Date(); return n.getHours() * 60 + n.getMinutes() >= hh * 60 + mm; };

/* ---------- messaggi carichi (uno stabile per giorno) ---------- */
const pick = (arr) => arr[Math.floor(Date.now() / 864e5) % arr.length];
const FATTO = ['Grande, {n}!', 'Che giornata, {n}!', '{n}, sei in fiamma!', 'Questo sì che è impegno!'];
const FATTO_S = ['Oggi hai fatto la tua parte. Un giorno alla volta, si vede.', 'Ogni allenamento conta: stai costruendo l’abitudine.', 'Il tuo corpo ringrazia. Continua così!'];
const NIENTE = ['{n}, c’è ancora tempo!', 'La giornata non è finita!', 'Dai {n}, un piccolo passo!'];
const NIENTE_S = ['Anche 10 minuti contano: una camminata o il circuito leggero.', 'Basta poco per farla diventare una buona giornata. Parti dal più semplice.'];
const tt = (s) => s.replace('{n}', nome() || 'campione');

/* ---------- bilancio mangiato / bruciato ---------- */
function balance(k) {
  const e = eaten(k), b = bruciato(k), t = targets(S.profile)?.kcal, cena = dget(k).m.some(x => x.pasto === 'cena');
  let verdict = null, tip;
  if (e > 0 && b != null) {
    const d = b - e;
    verdict = d >= 200 && d <= 900 ? ['equilibrio buono', 'ok'] : d < 200 ? ['giornata un po’ più larga', 'neutral'] : cena ? ['mangia ancora un po’', 'neutral'] : ['giornata in corso', 'neutral'];
  }
  if (!e) tip = 'Segna i pasti per vedere il bilancio della giornata.';
  else if (!cena && t) {
    const rest = t - e;
    tip = rest >= 250 ? `Stai nel verde. Per cena restano ~${fmt(r10(rest))} kcal: una cena normale, senza digiuni.`
      : rest > -100 ? 'Hai già coperto il tuo obiettivo: per cena qualcosa di leggero, con verdure e proteine.'
        : 'Oggi un po’ sopra il previsto: nessun dramma, domani si riparte.';
  } else tip = 'Giornata registrata. Mangiare regolare e muoversi ogni giorno è la combo che funziona.';
  return { e, b, verdict, tip };
}

/* ---------- stima kcal col Coach (testo e/o foto) ---------- */
const STIMA = `Sei un nutrizionista pratico. Stimi le calorie di un pasto descritto a parole o in foto, con porzioni italiane tipiche (se la porzione non è indicata assumi una porzione normale da adulto). Non essere né ottimista né pessimista. Rispondi SOLO con JSON: {"nome":"titolo breve del pasto","kcal":numero intero,"p":grammi di proteine,"c":grammi di carboidrati,"g":grammi di grassi}. Valori per l'intero pasto, mai 0 se c'è del cibo.`;
export async function stimaPasto(txt, img) {
  const parts = [];
  if (img) parts.push({ inlineData: { mimeType: 'image/jpeg', data: img.split(',')[1] } });
  parts.push({ text: txt ? `Pasto: ${txt}` : 'Stima il pasto nella foto.' });
  const raw = await gemini({ system: STIMA, contents: [{ role: 'user', parts }], json: true, temperature: 0.2 });
  let o; try { o = JSON.parse(raw); } catch { const m = raw.match(/\{[\s\S]*\}/); o = m ? JSON.parse(m[0]) : null; }
  if (!o || !(+o.kcal > 0)) throw new Error('Non sono riuscito a stimare. Scrivi le kcal a mano.');
  const n = (v) => Math.max(0, Math.round(+v || 0));
  return { nome: String(o.nome || '').slice(0, 60), kcal: n(o.kcal), p: n(o.p), c: n(o.c), g: n(o.g) };
}

async function resize(file, max = 900, q = .72) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}

/* ---------- aggiungi un pasto ---------- */
const pastoNow = () => { const o = new Date().getHours(); return o < 10 ? 'colazione' : o < 15 ? 'pranzo' : o < 18 ? 'spuntino' : 'cena'; };
export function addSheet(k, pasto, { done, mic, cam } = {}) {
  let p = pasto || pastoNow(), img = null, busy = false, voice = null, est = { p: 0, c: 0, g: 0 };
  const chips = h('div', { class: 'chips' });
  const drawChips = () => chips.replaceChildren(...PASTI.map(([v, t]) => h('button', { class: 'chip' + (v === p ? ' on' : ''), onclick: () => { p = v; drawChips(); } }, t)));
  drawChips();
  const ta = h('textarea', { rows: 2, placeholder: 'Es. pasta al tonno e insalata', 'data-nosound': '' });
  const kc = h('input', { type: 'number', inputmode: 'numeric', min: 0, max: 5000, placeholder: 'kcal' });
  const info = h('div', { class: 'muted small' });
  const thumb = h('img', { class: 'dg-thumb', alt: '', hidden: true });
  const stimaBtn = h('button', { class: 'btn', onclick: () => stima() }, 'Stima con il Coach');
  const file = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    try { img = await resize(f); thumb.src = img; thumb.hidden = false; if (aiReady()) stima(); } catch { toast('Non riesco a leggere la foto'); }
  } });
  async function stima() {
    if (busy) return; if (!ta.value.trim() && !img) return toast('Scrivi cosa hai mangiato o fai una foto');
    if (!aiReady()) return toast('Per la stima serve il Coach: scrivi le kcal a mano');
    busy = true; stimaBtn.disabled = true; stimaBtn.textContent = 'Stimo…';
    try {
      const r = await stimaPasto(ta.value.trim(), img);
      kc.value = r.kcal; est = r; if (!ta.value.trim()) ta.value = r.nome;
      info.textContent = `Stima: ${r.p} g proteine · ${r.c} g carboidrati · ${r.g} g grassi. Correggi le kcal se serve.`;
    } catch (e) { toast(e.message, 6000); } finally { busy = false; stimaBtn.disabled = false; stimaBtn.textContent = 'Stima con il Coach'; }
  }
  const micBtn = voiceMode() && h('button', { class: 'iconbtn', 'aria-label': 'Detta', 'data-nosound': '', onclick: async () => {
    if (voice) { const v = voice; voice = null; micBtn.classList.remove('rec'); try { const t = await v.stop(); if (t) ta.value = (base + ' ' + t).trim(); } catch (e) { toast(e.message); } return; }
    base = ta.value.trim();
    try { voice = await startVoice({ onText: (f, i) => { ta.value = (base + ' ' + f + ' ' + i).trim(); }, onMode() {}, onFail: (m) => { voice = null; micBtn.classList.remove('rec'); toast(m, 6000); } }); micBtn.classList.add('rec'); }
    catch (e) { toast(e.message, 6000); }
  } }, icon('mic'));
  let base = '';
  const save1 = () => {
    const kcal = Math.round(+kc.value || 0); if (kcal <= 0) return toast('Scrivi quante kcal (o usa la stima)');
    dset(k).m.push({ id: 'm' + Date.now().toString(36), pasto: p, txt: ta.value.trim() || pastoNome(p), kcal, p: est.p, c: est.c, g: est.g });
    save(); closeSheet(); toast('Segnato ✅'); done?.();
  };
  openSheet(h('div', { class: 'stack' }, h('h2', {}, 'Cosa hai mangiato?'), chips,
    h('div', { class: 'row', style: 'gap:8px;align-items:flex-start' }, h('div', { class: 'grow' }, ta), micBtn,
      h('button', { class: 'iconbtn', 'aria-label': 'Foto del piatto', onclick: () => file.click() }, tile('foto', 12))),
    thumb, file, aiReady() && stimaBtn,
    h('label', { class: 'field' }, 'Calorie (kcal)', kc), info,
    h('button', { class: 'btn block', onclick: save1 }, 'Salva'),
    h('p', { class: 'muted small' }, 'Le kcal sono stime, non misure. La foto viene usata solo per la stima e non viene salvata.')));
  if (cam) file.click(); else if (mic && micBtn) micBtn.click();
}

function mealSheet(k, m, done) {
  const kc = h('input', { type: 'number', inputmode: 'numeric', value: m.kcal, min: 0, max: 5000 });
  openSheet(h('div', { class: 'stack' }, h('h2', {}, `${pastoNome(m.pasto)} · ${m.txt}`), h('label', { class: 'field' }, 'Calorie (kcal)', kc),
    h('button', { class: 'btn block', onclick: () => { m.kcal = Math.max(0, Math.round(+kc.value || 0)); save(); closeSheet(); done?.(); } }, 'Salva'),
    h('button', { class: 'btn danger block', onclick: () => { dset(k).m = dset(k).m.filter(x => x.id !== m.id); save(); closeSheet(); done?.(); } }, 'Elimina')));
}

/* ---------- pezzi di interfaccia ---------- */
const row = (ic, t, s, right, onclick) => h('div', { class: 'dg-row', onclick, style: onclick ? 'cursor:pointer' : '' }, tile(ic, 16), h('div', { class: 'grow' }, h('b', {}, t), h('span', {}, s || '')), right);
const kcalR = (n) => h('em', { class: 'dg-k' }, '~' + fmt(n), h('small', {}, 'kcal'));
const lbl = (t) => h('div', { class: 'dg-lbl' }, t);
const tip = (t) => h('div', { class: 'dg-tip' }, tile('idea', 12), h('span', {}, t));
const actRows = (k) => acts(k).map(w => row(w.cardio ? 'corsa' : 'palestra', w.dayName, `${w.durata} min${w.luogo === 'casa' ? ' · casa' : ''}${w.km ? ' · ' + String(w.km).replace('.', ',') + ' km' : ''}`, w.kcal ? kcalR(w.kcal) : null));

/* ---------- Il tuo giorno ---------- */
export function viewGiorno({ render, go }) {
  const k = key(), a = acts(k), bal = balance(k), n = a.length > 0, m = dget(k).m;
  const rem = h('button', { class: 'dg-bell', onclick: () => remSheet(() => viewGiorno({ render, go })) }, tile('promemoria', 12),
    h('span', {}, 'Ogni giorno alle ', h('b', {}, oraGiorno()), ' ti mostro com’è andata. ', h('u', {}, 'Cambia')));
  render(
    h('div', { class: 'row between' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Oggi · ' + longDay(k)), h('h1', { class: 'hi' }, 'Il tuo giorno')),
      h('a', { class: 'iconbtn', href: '#/oggi', 'aria-label': 'Indietro' }, icon('chevl'))),
    rem,
    h('div', { class: 'dg-hero' }, h('div', { class: 'big' }, tt(pick(n ? FATTO : NIENTE))), h('div', { class: 'sm' }, pick(n ? FATTO_S : NIENTE_S)),
      h('div', { class: 'dg-streak' }, tile('kcal', 14), h('b', {}, String(streak())), h('span', {}, streak() === 1 ? 'giorno di fila' : 'giorni di fila')),
      !n && h('button', { class: 'btn small', style: 'margin-top:10px', onclick: () => go('#/cardio') }, 'Inizia qualcosa di leggero')),
    n && lbl('COSA HAI FATTO'), ...(n ? actRows(k) : []),
    lbl('COSA HAI MANGIATO'),
    ...(m.length ? [row('cibo', `${m.length} ${m.length === 1 ? 'pasto segnato' : 'pasti segnati'}`, [...new Set(m.map(x => pastoNome(x.pasto).toLowerCase()))].join(', '), h('em', { class: 'dg-k' }, fmt(bal.e), h('small', {}, 'kcal')), () => go('#/cibo'))]
      : [h('p', { class: 'muted small' }, 'Ancora niente segnato oggi.')]),
    dget(k).acqua > 0 && row('acqua', `${dget(k).acqua} bicchieri d’acqua`, 'obiettivo 8', null),
    bal.verdict && h('div', { class: 'dg-bal' },
      h('div', {}, h('small', {}, 'Mangiato'), h('b', {}, fmt(bal.e))), h('span', { class: 'm' }, '−'), h('div', {}, h('small', {}, 'Bruciato (stima)'), h('b', {}, fmt(bal.b))),
      h('div', { class: 'r' }, '= ', h('b', { class: bal.verdict[1] }, bal.verdict[0]))),
    tip(bal.tip),
    h('button', { class: 'btn big block', onclick: () => addSheet(k, null, { done: () => viewGiorno({ render, go }) }) }, dget(k).m.some(x => x.pasto === 'cena') || new Date().getHours() < 17 ? 'Segna cosa hai mangiato' : 'Segna la cena'),
    h('a', { class: 'btn ghost block', href: '#/diario' }, 'Apri il diario'));
}

function remSheet(done) {
  const t = h('input', { type: 'time', value: oraGiorno() });
  openSheet(h('div', { class: 'stack' }, h('h2', {}, 'Riepilogo del giorno'),
    h('p', { class: 'muted small' }, 'A questa ora, aprendo l’app, trovi in Oggi il riepilogo di com’è andata. Per una notifica vera sul telefono, aggiungi il promemoria al calendario.'),
    h('label', { class: 'field' }, 'Ora', t),
    h('button', { class: 'btn block', onclick: () => { S.giorno = { ora: t.value || '17:30' }; save(); closeSheet(); done?.(); } }, 'Salva l’ora'),
    h('button', { class: 'btn ghost block', onclick: () => {
      const ora = t.value || '17:30'; S.giorno = { ora }; save();
      const [hh, mm] = ora.split(':').map(Number), d = new Date(); if (d.getHours() * 60 + d.getMinutes() >= hh * 60 + mm) d.setDate(d.getDate() + 1);
      const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Gym Coach//IT', 'BEGIN:VEVENT', 'UID:gymcoach-giorno@gym-coach', `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')}`,
        `DTSTART:${key(d).replace(/-/g, '')}T${pad(hh)}${pad(mm)}00`, 'DURATION:PT15M', 'RRULE:FREQ=DAILY', 'SUMMARY:Il tuo giorno 💪 (Gym Coach)', 'DESCRIPTION:Apri Gym Coach: com\'è andata oggi?',
        'BEGIN:VALARM', 'TRIGGER:PT0M', 'ACTION:DISPLAY', 'DESCRIPTION:Il tuo giorno', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
      const a = h('a', { href: URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })), download: 'gym-coach-il-tuo-giorno.ics' }); document.body.append(a); a.click(); a.remove();
      toast('File scaricato: aprilo per aggiungerlo al calendario'); closeSheet(); done?.();
    } }, 'Aggiungi al calendario (ogni giorno)')));
}

// Card per la pagina Oggi: dopo l'orario scelto invita a guardare com'è andata; prima, mostra il cibo
export function giornoCard() {
  if (!dopoOra()) return null;
  const k = key(), a = acts(k), e = eaten(k);
  return h('a', { class: 'osc dg-osc', href: '#/giorno', style: 'text-decoration:none;color:inherit' }, tile('diario', 16),
    h('div', { class: 'grow' }, h('b', {}, 'Il tuo giorno'), h('span', {}, a.length ? `${a.length} ${a.length === 1 ? 'attività' : 'attività'} · ~${fmt(exKcal(k))} kcal${e ? ' · mangiato ' + fmt(e) : ''}` : 'Com’è andata oggi? Dai un’occhiata')), h('span', { class: 'arrow' }, '›'));
}

export function cibiCard() {
  const t = targets(S.profile), k = key(), e = eaten(k);
  return h('a', { class: 'card row linkcard', href: '#/cibo', style: 'gap:14px' }, tile('cibo', 20),
    h('div', { class: 'grow' }, h('h3', {}, 'Cibo di oggi'),
      h('p', { class: 'muted small' }, e ? `${fmt(e)} kcal${t ? ' su ~' + fmt(t.kcal) : ''} · ${dget(k).m.length} pasti` : t ? `Obiettivo ~${fmt(t.kcal)} kcal · tocca per segnare i pasti` : 'Segna cosa mangi e il Coach ti aiuta')),
    h('span', { class: 'arrow' }, '›'));
}

/* ---------- Cibo ---------- */
export function viewCibo({ render, go, k = key() }) {
  const t = targets(S.profile), d = dget(k), e = eaten(k), redraw = () => viewCibo({ render, go, k });
  const goal = t?.kcal || 0, pct = goal ? Math.min(1, e / goal) : 0, C = 2 * Math.PI * 110;
  const ring = h('div', { class: 'dg-gauge', html: `<svg width="200" height="200" viewBox="0 0 260 260"><circle cx="130" cy="130" r="110" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="20"/><circle cx="130" cy="130" r="110" fill="none" stroke="#60a5fa" stroke-width="20" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}" transform="rotate(-90 130 130)"/></svg>` },
    h('div', { class: 'gc' }, h('b', {}, fmt(e)), h('span', {}, goal ? `su ~${fmt(goal)} kcal` : 'kcal')));
  const macro = (v, t0, g) => h('div', { class: 'st' }, h('b', {}, Math.round(v) + ' g'), h('small', {}, t0 + (g ? ` · ~${g}` : '')));
  const sections = PASTI.map(([v, t0]) => {
    const items = d.m.filter(x => x.pasto === v);
    return h('div', { class: 'dg-meal' }, h('div', { class: 'row between' }, h('div', { class: 'dg-mt' }, t0), h('button', { class: 'linkbtn', onclick: () => addSheet(k, v, { done: redraw }) }, '+ aggiungi')),
      ...(items.length ? items.map(m => h('button', { class: 'dg-mi', onclick: () => mealSheet(k, m, redraw) }, h('b', {}, m.txt), h('em', {}, fmt(m.kcal)))) : [h('div', { class: 'muted small' }, '—')]));
  });
  const wl = (dlt) => { dset(k).acqua = Math.max(0, Math.min(20, (dget(k).acqua || 0) + dlt)); save(); redraw(); };
  render(
    h('div', { class: 'row between' }, h('div', {}, h('div', { class: 'eyebrow' }, k === key() ? 'Oggi' : longDay(k)), h('h1', { class: 'hi' }, 'Cibo')),
      h('a', { class: 'iconbtn', href: '#/oggi', 'aria-label': 'Indietro' }, icon('chevl'))),
    ring,
    h('div', { class: 'stats3' }, macro(sum(d.m, 'p'), 'proteine', t?.prot), macro(sum(d.m, 'c'), 'carbo', t?.carb), macro(sum(d.m, 'g'), 'grassi', t?.fat)),
    !t && h('a', { class: 'card row between linkcard', href: '#/profilo/peso' }, h('div', {}, h('h3', {}, 'Imposta il tuo obiettivo'), h('p', { class: 'muted small' }, 'Servono altezza, età e sesso')), h('span', { class: 'arrow' }, '›')),
    ...sections,
    h('div', { class: 'dg-water' }, tile('acqua', 14), h('div', { class: 'grow' }, h('b', {}, 'Acqua'), h('span', {}, `${d.acqua || 0} bicchieri · obiettivo 8`)),
      h('button', { class: 'm', 'aria-label': 'Meno', 'data-nosound': '', onclick: () => wl(-1) }, icon('minus')), h('button', { class: 'm', 'aria-label': 'Più', 'data-nosound': '', onclick: () => wl(1) }, icon('plus'))),
    h('div', { class: 'dg-add' }, h('button', { class: 'dg-inp', onclick: () => addSheet(k, null, { done: redraw }) }, 'Scrivi o detta cosa hai mangiato…'),
      voiceMode() && h('button', { class: 'iconbtn', 'aria-label': 'Detta', onclick: () => addSheet(k, null, { done: redraw, mic: true }) }, icon('mic')),
      h('button', { class: 'iconbtn ac', 'aria-label': 'Foto', onclick: () => addSheet(k, null, { done: redraw, cam: true }) }, icon('foto'))),
    h('a', { class: 'btn ghost block', href: '#/nutri' }, 'Piano di cibo e lista della spesa'),
    h('button', { class: 'btn block', onclick: () => import('./nutri.js').then(m => m.quickSheet()) }, 'Cosa mangio adesso?'),
    tip('Il Coach stima le kcal da testo o foto del piatto. Sono stime, non bilance: correggi tu se serve. Chiedigli anche cosa mangiare: sa cosa hai fatto oggi.'),
    h('div', { style: 'height:20px' }));
}

/* ---------- Diario a calendario ---------- */
let calM = null, calSel = null;
export function viewDiario({ render, go }) {
  if (!calM) { calM = new Date(); calM.setDate(1); }
  calSel = calSel || key();
  const y = calM.getFullYear(), mo = calM.getMonth(), days = new Date(y, mo + 1, 0).getDate(), lead = (new Date(y, mo, 1).getDay() + 6) % 7, today = key();
  const actSet = new Set((S.history || []).map(w => dayOf(w.date)));
  const cells = [...Array(lead).fill(null).map(() => h('div', { class: 'dy e' }))];
  let nAct = 0, kc = 0;
  for (let i = 1; i <= days; i++) {
    const kk = `${y}-${pad(mo + 1)}-${pad(i)}`, a = actSet.has(kk), f = (dget(kk).m.length > 0);
    if (a) { nAct++; kc += exKcal(kk); }
    cells.push(h('button', { class: 'dy' + (a ? ' g' : f ? ' y' : '') + (kk === today ? ' today' : '') + (kk === calSel ? ' sel' : '') + (kk > today ? ' f' : ''), onclick: () => { calSel = kk; viewDiario({ render, go }); } }, String(i)));
  }
  const shift = (n) => { calM = new Date(y, mo + n, 1); viewDiario({ render, go }); };
  const k = calSel, a = acts(k), m = dget(k).m, w = (S.pesi || []).filter(x => dayOf(x.date) === k), ph = (S.prima || []).filter(x => dayOf(x.date) === k);
  const nothing = !a.length && !m.length && !w.length && !ph.length;
  render(
    h('div', { class: 'row between' }, h('div', {}, h('div', { class: 'eyebrow' }, MESI[mo] + ' ' + y), h('h1', { class: 'hi' }, 'Diario')),
      h('div', { class: 'row', style: 'gap:8px' }, h('button', { class: 'iconbtn', 'aria-label': 'Mese prima', onclick: () => shift(-1) }, icon('chevl')),
        h('button', { class: 'iconbtn', 'aria-label': 'Mese dopo', style: 'transform:scaleX(-1)', onclick: () => shift(1) }, icon('chevl')))),
    h('div', { class: 'stats3' }, h('div', { class: 'st' }, tile('fatto', 14), h('b', {}, nAct), h('small', {}, 'giorni attivi')), h('div', { class: 'st' }, tile('kcal', 14), h('b', {}, streak()), h('small', {}, 'di fila')), h('div', { class: 'st' }, tile('tempo', 14), h('b', {}, fmt(kc)), h('small', {}, 'kcal mese'))),
    h('div', { class: 'dg-cal' }, h('div', { class: 'wd' }, ...['L', 'M', 'M', 'G', 'V', 'S', 'D'].map(x => h('i', {}, x))), h('div', { class: 'gr' }, ...cells)),
    h('div', { class: 'dg-lg' }, h('span', {}, h('i', { style: 'background:#4ade80' }), 'Allenato'), h('span', {}, h('i', { style: 'background:#fde047' }), 'Solo cibo'), h('span', {}, h('i', { style: 'background:#a6ff2e;border-radius:50%' }), 'Oggi')),
    lbl(longDay(k).toUpperCase() + (k === today ? ' · OGGI' : '')),
    ...actRows(k), ...(m.length ? [row('cibo', `${fmt(eaten(k))} kcal mangiate`, m.map(x => x.txt).join(', ').slice(0, 70), null, () => go('#/cibo/' + k))] : []),
    ...w.map(x => row('peso', `Peso ${String(x.kg).replace('.', ',')} kg`, '', null)),
    ...ph.map(x => row('foto', 'Foto prima/dopo', x.vita ? `Vita ${x.vita} cm` : '', null, () => go('#/prima'))),
    nothing && h('p', { class: 'muted small' }, k > today ? 'Questo giorno deve ancora arrivare.' : 'Niente di segnato in questo giorno.'),
    k <= today && h('button', { class: 'btn ghost block', onclick: () => addSheet(k, null, { done: () => viewDiario({ render, go }) }) }, 'Segna cosa hai mangiato'),
    h('a', { class: 'card row linkcard', href: '#/prima', style: 'gap:14px' }, tile('foto', 18), h('div', { class: 'grow' }, h('h3', {}, 'Prima e dopo'), h('p', { class: 'muted small' }, 'Foto e misure, facoltative e cifrate')), h('span', { class: 'arrow' }, '›')),
    h('p', { class: 'muted small' }, 'Tocca un giorno per rivederlo. Tutto è cifrato sul tuo telefono.'));
}

/* ---------- Prima e dopo (facoltativo, cifrato) ---------- */
export function viewPrima({ render, go }) {
  const L = [...(S.prima || [])].sort((a, b) => a.date.localeCompare(b.date)), first = L[0], last = L.length > 1 ? L.at(-1) : null;
  const fmtD = (iso) => { const d = new Date(iso); return `${d.getDate()} ${MESI[d.getMonth()].slice(0, 3)}`; };
  const slot = (x, t0) => h('div', { class: 'dg-bp' }, x ? h('img', { src: x.img, alt: t0 }) : h('div', { class: 'ph0' }, icon('foto')), h('b', {}, x ? `${t0} · ${fmtD(x.date)}` : t0), h('span', {}, x ? [x.kg && String(x.kg).replace('.', ',') + ' kg', x.vita && 'vita ' + x.vita].filter(Boolean).join(' · ') : '—'));
  const dl = (f, u) => (first && last && first[f] && last[f]) ? (last[f] - first[f]) : null;
  const dk = dl('kg'), dv = dl('vita');
  render(
    h('div', { class: 'row between' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Facoltativo'), h('h1', { class: 'hi' }, 'Prima e dopo')), h('a', { class: 'iconbtn', href: '#/diario', 'aria-label': 'Indietro' }, icon('chevl'))),
    tip('Foto e misure restano cifrate sul tuo telefono: nessuno le vede, nemmeno io. Le salvi solo se vuoi e le cancelli quando vuoi.'),
    h('div', { class: 'dg-ba' }, slot(first, 'Prima'), h('div', { class: 'ar' }, '→'), slot(last, 'Dopo')),
    (dk != null || dv != null) && h('div', { class: 'dg-tip' }, tile('fatto', 12), h('span', {}, [dk != null && `Peso ${dk > 0 ? '+' : '−'}${Math.abs(dk).toFixed(1).replace('.', ',')} kg`, dv != null && `vita ${dv > 0 ? '+' : '−'}${Math.abs(dv)} cm`].filter(Boolean).join(' · ') + '. Ogni giorno conta, si vede col tempo.')),
    h('button', { class: 'btn big block', onclick: () => primaSheet(() => viewPrima({ render, go })) }, L.length ? 'Aggiungi la foto di oggi' : 'Aggiungi la prima foto'),
    L.length > 0 && lbl('LA TUA STORIA'),
    ...[...L].reverse().map(x => h('div', { class: 'dg-row' }, h('img', { class: 'dg-mini', src: x.img, alt: '' }), h('div', { class: 'grow' }, h('b', {}, fmtD(x.date)), h('span', {}, [x.kg && String(x.kg).replace('.', ',') + ' kg', x.vita && 'vita ' + x.vita + ' cm'].filter(Boolean).join(' · ') || 'solo foto')),
      h('button', { class: 'iconbtn', 'aria-label': 'Elimina', onclick: () => { if (!confirm('Eliminare questa foto?')) return; S.prima = S.prima.filter(y => y.id !== x.id); save(); viewPrima({ render, go }); } }, icon('trash')))));
}
function primaSheet(done) {
  let img = null;
  const thumb = h('img', { class: 'dg-thumb', alt: '', hidden: true });
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async (e) => { const f = e.target.files?.[0]; if (!f) return; try { img = await resize(f, 720, .7); thumb.src = img; thumb.hidden = false; } catch { toast('Non riesco a leggere la foto'); } } });
  const kg = h('input', { type: 'number', inputmode: 'decimal', step: '0.1', value: S.pesi?.at(-1)?.kg || S.profile?.peso || '' }), vita = h('input', { type: 'number', inputmode: 'numeric', placeholder: 'cm (facoltativo)' });
  openSheet(h('div', { class: 'stack' }, h('h2', {}, 'Foto di oggi'), thumb, file,
    h('button', { class: 'btn ghost block', onclick: () => file.click() }, 'Scegli o scatta una foto'),
    h('label', { class: 'field' }, 'Peso (kg)', kg), h('label', { class: 'field' }, 'Vita (cm)', vita),
    h('button', { class: 'btn block', onclick: () => {
      if (!img && !(+kg.value || +vita.value)) return toast('Aggiungi una foto o almeno una misura');
      S.prima = [...(S.prima || []), { id: 'p' + Date.now().toString(36), date: new Date().toISOString(), kg: +kg.value || null, vita: +vita.value || null, img }];
      save(); closeSheet(); toast('Salvato ✅'); done?.();
    } }, 'Salva'), h('p', { class: 'muted small' }, 'Resta cifrata sul tuo telefono.')));
}

/* ---------- Progressi: la combo cibo + movimento ---------- */
export function comboCards() {
  const days = [...Array(7)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() - 6 + i); const k = key(d); return { k, d, e: eaten(k), b: bruciato(k) }; });
  const mx = Math.max(1, ...days.map(x => Math.max(x.e, x.b || 0)));
  // la media vale solo per giorni COMPLETI (passati e con la cena segnata) e solo con almeno 2 giorni: niente numeri strani da giornate a metà
  const today = key(), full = days.filter(x => x.k < today && x.b != null && dget(x.k).m.some(m => m.pasto === 'cena')), avg = full.length >= 2 ? full.reduce((a, x) => a + (x.b - x.e), 0) / full.length : null;
  const L = ['D', 'L', 'M', 'M', 'G', 'V', 'S'];
  const kgw = avg != null && avg > 0 ? (avg * 7 / 7700) : null, any = days.some(x => x.e);
  return [h('div', { class: 'card stack' }, h('h2', { class: 'h2s' }, 'Cibo + movimento'),
    any ? [
      h('div', { class: 'dg-wbars' }, ...days.map(x => h('div', { class: 'wb' }, h('div', { class: 'col' }, h('i', { class: 'eat', style: `height:${Math.round(x.e / mx * 110)}px` }), (x.b != null && (x.e || acts(x.k).length)) && h('i', { class: 'bur', style: `height:${Math.round(x.b / mx * 110)}px` })), h('span', {}, L[x.d.getDay()])))),
      h('div', { class: 'dg-lg' }, h('span', {}, h('i', { style: 'background:#60a5fa' }), 'Mangiato'), h('span', {}, h('i', { style: 'background:#ff9a3c' }), 'Bruciato (stima)')),
      h('p', { class: 'muted small' }, avg == null ? 'Segna tutti i pasti (cena compresa) per qualche giorno e vedi la tua media.'
        : avg > 900 ? 'Stai mangiando poco rispetto a quanto bruci: per avere energia serve cibo. Parlane col Coach.'
        : avg > 0 ? `Media: −${fmt(r10(avg))} kcal al giorno${kgw && kgw < 1 ? ` · ritmo dolce: circa −${kgw.toFixed(1).replace('.', ',')} kg a settimana` : ''}.` : 'Media in pareggio: va bene, conta la costanza.')]
      : h('p', { class: 'muted small' }, 'Segna i pasti per vedere mangiato e bruciato nella settimana.'),
    h('div', { class: 'row', style: 'gap:8px' }, h('a', { class: 'btn small grow', href: '#/cibo' }, 'Cibo'), h('a', { class: 'btn ghost small grow', href: '#/diario' }, 'Diario'), h('a', { class: 'btn ghost small grow', href: '#/prima' }, 'Prima/dopo')))];
}

/* ---------- per il Coach: cosa hai fatto e mangiato ---------- */
export function coachDiario() {
  const k = key(), t = targets(S.profile), d = dget(k), e = eaten(k), a = acts(k), b = bruciato(k);
  const mt = d.m.map(m => `${pastoNome(m.pasto)}: ${m.txt} (~${m.kcal} kcal)`).join('; ') || 'niente di segnato';
  const ult = [...Array(3)].map((_, i) => { const dd = new Date(); dd.setDate(dd.getDate() - 1 - i); const kk = key(dd); return `${kk}: mangiato ${eaten(kk) || 'n.d.'} kcal, ${acts(kk).length ? acts(kk).map(w => w.dayName).join(' + ') : 'nessun allenamento'}`; }).join(' | ');
  return `DIARIO DI OGGI (${k}, ore ${pad(new Date().getHours())}:${pad(new Date().getMinutes())}): mangiato ~${e} kcal [${mt}]; acqua ${d.acqua || 0} bicchieri; attività: ${a.map(w => `${w.dayName} ${w.durata} min ~${w.kcal || 0} kcal`).join('; ') || 'nessuna ancora'}; bruciato stimato ${b ?? 'n.d.'}; obiettivo ${t ? t.kcal + ' kcal' : 'n.d.'}${t && e ? `, restano ~${Math.max(0, t.kcal - e)}` : ''}; giorni di fila ${streak()}.
Ultimi 3 giorni: ${ult}.
Sai cosa ha mangiato e cosa ha fatto. Se chiede consigli su cosa mangiare (cena, spuntini, colazione) o su come bilanciare la giornata, dai 2-3 idee CONCRETE, semplici, italiane, con kcal approssimative e coerenti con ciò che resta. Mai digiuni, mai sotto il minimo: se ha mangiato poco, incoraggia a mangiare. Tono carico ma gentile: la persona soffre per il proprio corpo, quindi niente frasi che facciano sentire in colpa, mai paragoni o commenti sul corpo; celebra la costanza (anche un solo giorno attivo conta). Non puoi segnare tu il cibo: se vuole registrarlo, indica la pagina Cibo (Oggi → Cibo di oggi). Le kcal sono stime.`;
}
