// Cardio e atletica: circuito a casa (a tempo o a ripetizioni) e corsa a intervalli (corri/cammina).
// Le calorie sono una STIMA: MET × peso × ore. Il basso impatto (senza salti) si accende da solo se pesi molto o hai problemi alle articolazioni.
import { S, save } from './store.js';
import { h, icon, tile, openSheet, closeSheet, toast } from './ui.js';
import { play, buzz } from './sound.js';
import { confetti } from './fx.js';
import { risvegliItem } from './risveglio.js';
import { hasRoom, askRoom } from './schede.js';

// replaceChildren non salta i valori vuoti (false/null): li tolgo io, altrimenti compare il testo "false"
const put = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter(x => x != null && x !== false && x !== true));

let DATA = { items: [], riscaldamento: [], defaticamento: [], corsa: { settimane: [] } };
export async function loadCardio() { try { DATA = await (await fetch('data/cardio.json')).json(); } catch {} }
const cx = (id) => DATA.items.find(i => i.id === id);

/* ---------------- numeri ---------------- */
export const peso = () => S.profile?.peso || 75;
export const bmi = () => { const p = S.profile; return p?.peso && p?.altezza ? p.peso / Math.pow(p.altezza / 100, 2) : 0; };
const cond = () => S.profile?.salute?.condizioni || [];
export const defaultLowImpact = () => peso() >= 85 || bmi() >= 27 || cond().some(c => ['articolazioni', 'schiena', 'cuore', 'pressione', 'gravidanza'].includes(c));
export const warnMedico = () => cond().some(c => ['cuore', 'pressione', 'diabete', 'asma', 'gravidanza'].includes(c));
export const IMPEGNO = {
  leggero: { t: 'Leggero', sub: 'Parli senza fatica', met: 5, work: 30, rest: 30, reps: 10, restRep: 40 },
  equilibrato: { t: 'Equilibrato', sub: 'Fiato un po\' corto', met: 7, work: 40, rest: 20, reps: 12, restRep: 25 },
  intenso: { t: 'Intenso', sub: 'Dura, ma a intervalli', met: 9, work: 45, rest: 15, reps: 15, restRep: 15 },
};
const MET = { riscalda: 3.5, riposo: 2.5, defat: 2.5, camminare: 3.8, correre: 7.0, riscaldaCorsa: 3.8, defatCorsa: 3.0 };
const REP_SEC = 3.2;                                                     // secondi per ripetizione (stima)
const kcalOf = (met, sec) => met * peso() * sec / 3600;

/* ---------------- il circuito ---------------- */
const SLOTS = {
  basso: [['stepjack', 'marcia', 'laterale'], ['squat', 'stepup'], ['ponte', 'plank', 'scalatori', 'flutter'], ['affondo', 'stepup'], ['boxe', 'ginocchia', 'laterale']],
  alto: [['jack', 'stepjack', 'ginocchiaveloci'], ['squatsalto', 'squat'], ['scalatoriv', 'plank', 'ponte'], ['affondo', 'squatsalto'], ['ginocchiaveloci', 'boxe', 'scalatoriv']],
};
export function buildCircuit({ modalita, intensita, durata, basso }, seed = Date.now() % 997) {
  const im = IMPEGNO[intensita], used = new Set(), ex = [];
  (basso ? SLOTS.basso : SLOTS.alto).forEach((opts, i) => {
    const o = opts.filter(x => !used.has(x)); const pick = o[(seed + i) % o.length]; used.add(pick); ex.push(pick);
  });
  if (intensita === 'intenso' || durata >= 40) { const o = ['pushinc', 'crunchinv', 'superman'].filter(x => !used.has(x)); ex.push(o[seed % o.length]); }
  const perEx = modalita === 'tempo' ? im.work + im.rest : im.reps * REP_SEC + im.restRep;
  const rounds = Math.max(2, Math.min(5, Math.round(((durata - 8) * 60) / (ex.length * perEx))));
  return { modalita, intensita, durata, basso, ex, rounds, work: im.work, rest: im.rest, reps: im.reps, restRep: im.restRep };
}
export function circuitSteps(c) {
  const st = [];
  for (const w of DATA.riscaldamento) st.push({ tipo: 'riscalda', exId: w.id, sec: w.sec });
  for (let r = 1; r <= c.rounds; r++) c.ex.forEach((id, i) => {
    const last = i === c.ex.length - 1, lastAll = last && r === c.rounds;
    const nextId = last ? (r < c.rounds ? c.ex[0] : null) : c.ex[i + 1];
    st.push(c.modalita === 'tempo' ? { tipo: 'lavoro', exId: id, sec: c.work, round: r, idx: i } : { tipo: 'lavoro', exId: id, sec: null, reps: c.reps, round: r, idx: i });
    if (!lastAll) st.push({ tipo: 'riposo', exId: id, nextId, sec: c.modalita === 'tempo' ? (last ? Math.max(30, c.rest * 2) : c.rest) : (last ? c.restRep + 20 : c.restRep), round: r });
  });
  for (const id of DATA.defaticamento) { const it = risvegliItem(id); if (it) st.push({ tipo: 'defat', stretch: it, sec: 45 }); }
  return st;
}
const metOf = (s) => s.tipo === 'lavoro' ? IMPEGNO[s.intensita || 'equilibrato'].met : MET[s.tipo] || 3;
export function estimate(c) {
  const steps = circuitSteps(c); let sec = 0, kc = 0;
  for (const s of steps) { const d = s.sec ?? s.reps * REP_SEC; sec += d; kc += kcalOf(s.tipo === 'lavoro' ? IMPEGNO[c.intensita].met : MET[s.tipo] || 3, d); }
  return { min: Math.round(sec / 60), kcal: Math.round(kc / 10) * 10 };
}
export const kcalLevel = (durata, intensita) => Math.round(kcalOf(IMPEGNO[intensita].met * 0.94 + 0, durata * 60) / 10) * 10;   // stima rapida per le etichette

/* ---------------- la corsa ---------------- */
export const settimane = () => DATA.corsa.settimane;
const sw = () => (S.corsa ||= { w: 1, done: {} });
export function runSteps(week) {
  const W = settimane().find(x => x.w === week) || settimane()[0], st = [];
  st.push({ tipo: 'riscalda', run: true, sec: DATA.corsa.riscaldamento });
  for (let i = 1; i <= W.n; i++) { st.push({ tipo: 'corri', sec: W.corri, i, n: W.n }); st.push({ tipo: 'cammina', sec: W.cammina, i, n: W.n }); }
  st.push({ tipo: 'defat', run: true, sec: DATA.corsa.defaticamento });
  return st;
}
const runMet = (s) => ({ riscalda: MET.riscaldaCorsa, corri: MET.correre, cammina: MET.camminare, defat: MET.defatCorsa })[s.tipo] || 3;
const runKm = (s, sec) => (s.tipo === 'corri' ? 7 : s.tipo === 'cammina' ? 4.5 : s.tipo === 'riscalda' ? 4.5 : 3.5) * sec / 3600;
const fmt = (sec) => { const s = Math.max(0, Math.ceil(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const txtDur = (s) => s >= 60 ? `${Math.floor(s / 60)}${s % 60 ? '′' + (s % 60) + '″' : '′'}` : `${s}″`;
export const runLabel = (w) => { const x = settimane().find(z => z.w === w); return x ? `${txtDur(x.corri)} corsa · ${txtDur(x.cammina)} cammino × ${x.n}` : ''; };

/* ---------------- tapis roulant (palestra) ---------------- */
// Formule ACSM: camminata VO2 = 0,1·v + 1,8·v·pendenza + 3,5; corsa VO2 = 0,2·v + 0,9·v·pendenza + 3,5 (v in m/min). MET = VO2 / 3,5.
// Così le kcal cambiano con velocità, pendenza, minuti e il TUO peso.
export const tapisMet = (kmh, inc, corsa) => { const v = kmh * 1000 / 60, g = inc / 100; return ((corsa ? 0.2 * v + 0.9 * v * g : 0.1 * v + 1.8 * v * g) + 3.5) / 3.5; };
export const TAPIS = {
  camminata: { leggero: { kmh: 4.5, inc: [3, 4, 5] }, equilibrato: { kmh: 5, inc: [6, 8, 10] }, intenso: { kmh: 5.5, inc: [8, 10, 12] } },
  corsa: { leggero: { run: [7, 60], walk: [4.5, 120] }, equilibrato: { run: [8, 120], walk: [5, 60] }, intenso: { run: [9, 180], walk: [5, 60] } },
};
// A casa: salita e discesa da un gradino (o dalla scala). ACSM: VO2 = 0,35·f + 1,33·1,8·h·f + 3,5 (f = salite al minuto, h = altezza in metri)
export const GRADINO = 0.2;
export const stepMet = (f, h = GRADINO) => (0.35 * f + 1.33 * 1.8 * h * f + 3.5) / 3.5;
export const STEPL = { leggero: [18, 20, 22], equilibrato: [22, 24, 26], intenso: [24, 27, 30] };
export const terreno = (inc) => inc < 1 ? 'In piano' : inc <= 5 ? 'Salita dolce' : 'Salita decisa';
const stepT = (tipo, sec, vel, inc, extra = {}) => ({ tipo, sec, vel, inc, met: tapisMet(vel, inc, tipo === 'corri'), tapis: true, ...extra });
const stepC = (tipo, sec, cad, extra = {}) => ({ tipo, sec, cad, alt: GRADINO, vel: 0, inc: 0, met: stepMet(cad), tapis: true, ...extra });
export function tapisSteps(c) {
  const main = Math.max(10, c.durata - 8) * 60;
  if (c.dove === 'casa') {                                   // gradino: 3 blocchi, ritmo che sale
    const L = STEPL[c.intensita], per = Math.round(main / 3 / 60) * 60;
    return [stepC('riscalda', 300, 14), ...L.map((f, i) => stepC('cammina', i === 2 ? main - per * 2 : per, f, { i: i + 1, n: 3 })), stepC('defat', 180, 12)];
  }
  const st = [stepT('riscalda', 300, 4, 1)];
  if (c.tipo === 'camminata') { const L = TAPIS.camminata[c.intensita], per = Math.round(main / 3 / 60) * 60; L.inc.forEach((g, i) => st.push(stepT('cammina', i === 2 ? main - per * 2 : per, L.kmh, g, { i: i + 1, n: 3 }))); }
  else { const L = TAPIS.corsa[c.intensita], n = Math.max(2, Math.round(main / (L.run[1] + L.walk[1]))); for (let i = 1; i <= n; i++) { st.push(stepT('corri', L.run[1], L.run[0], 1, { i, n })); st.push(stepT('cammina', L.walk[1], L.walk[0], 1, { i, n })); } }
  st.push(stepT('defat', 180, 3.5, 0));
  return st;
}
export function tapisEstimate(c) {
  let sec = 0, kc = 0, km = 0;
  let cyc = 0;
  for (const s of tapisSteps(c)) { sec += s.sec; kc += kcalOf(s.met, s.sec); km += s.vel * s.sec / 3600; cyc += (s.cad || 0) * s.sec / 60; }
  return { min: Math.round(sec / 60), kcal: Math.round(kc / 10) * 10, km, salite: Math.round(cyc) };
}
const kmh = (v) => String(v).replace('.', ',') + ' km/h';
const DOVE = { tapis: 'Tapis', casa: 'A casa · gradino', aperto: 'All\'aperto' };
const tipoTxtT = (c) => c.dove === 'casa' ? 'salita e discesa dal gradino' : c.tipo === 'camminata' ? (c.dove === 'aperto' ? 'camminata con salite' : 'camminata inclinata') : 'corsa a intervalli';
export const cardioSub = (c) => c.kind === 'tapis' ? `${DOVE[c.dove || 'tapis']} · ${tipoTxtT(c)} · ${IMPEGNO[c.intensita].t} · ${c.min} min`
  : `${c.min} min · ${IMPEGNO[c.intensita].t} · ${c.modalita === 'tempo' ? 'a tempo' : 'a ripetizioni'}`;

/* ---------------- immagini ---------------- */
const imgsOf = (it, LIB) => (it?.ref ? LIB.find(e => e.id === it.ref)?.img : null) || it?.img || null;
const exMedia = (it, LIB, big = false) => {
  const im = imgsOf(it, LIB);
  return im ? h('div', { class: 'anim' }, im.map(src => h('img', { src, alt: it.nome })))
            : h('div', { class: 'cx-noimg' + (big ? ' big' : '') }, tile(it?.gruppo === 'cardio' ? 'corsa' : 'kcal', big ? 40 : 28));
};

/* ---------------- pagine ---------------- */
export function viewCardio({ render, go, LIB, sub, sub2 }) {
  const gear = h('a', { class: 'iconbtn', href: '#/profilo', 'aria-label': 'Impostazioni' }, icon('gear'));
  const back = (href, title, eyebrow) => h('div', { class: 'row' }, h('a', { class: 'iconbtn', href, 'aria-label': 'Indietro' }, '‹'), h('div', {}, eyebrow && h('div', { class: 'eyebrow', style: 'text-transform:none' }, eyebrow), h('h1', { class: 'hi' }, title)));
  const medico = () => warnMedico() && h('div', { class: 'tipb' }, tile('salute', 14), h('span', {}, 'Hai indicato un problema di salute: prima di fare cardio intenso ', h('b', {}, 'parlane con il tuo medico'), '.'));
  const lowNote = () => h('div', { class: 'tipb' }, tile('salute', 14), h('span', {}, defaultLowImpact()
    ? ['Per te (', h('b', {}, peso() + ' kg'), '): ', h('b', {}, 'basso impatto'), ', senza salti, più gentile per ginocchia e schiena. Lo puoi cambiare.']
    : 'Puoi scegliere tra basso impatto (senza salti) e alto impatto.'));

  /* --- circuito: nuova scheda --- */
  if (sub === 'nuovo') {
    const f = { modalita: 'tempo', intensita: 'equilibrato', durata: 30, basso: defaultLowImpact(), nome: '' };
    const root = h('div', { class: 'stack' });
    const draw = () => {
      const chips = (arr, cur, on) => h('div', { class: 'chips' }, arr.map(([v, t]) => h('button', { class: 'chip lg' + (cur === v ? ' on' : ''), onclick: () => { on(v); draw(); } }, t)));
      put(root, 
        h('div', { class: 'lbl2' }, 'COME VUOI CONTARE'),
        ...[['tempo', 'A tempo', '40 secondi di lavoro, 20 di riposo. Ti guida il timer.', 'tempo'], ['rip', 'A ripetizioni', '12 ripetizioni, poi tocchi ✓. Vai al tuo ritmo.', 'fatto']].map(([v, t, s, ic]) =>
          h('button', { class: 'md' + (f.modalita === v ? ' on' : ''), onclick: () => { f.modalita = v; draw(); } }, tile(ic, 16), h('div', {}, h('b', {}, t), h('span', {}, s)))),
        h('div', { class: 'tipb' }, tile('idea', 14), h('span', {}, h('b', {}, 'A tempo'), ' brucia di più e non ti perdi. ', h('b', {}, 'A ripetizioni'), ' è meglio se sei alle prime volte.')),
        h('div', { class: 'lbl2' }, `QUANTO IMPEGNO · ${f.durata} minuti`),
        ...Object.entries(IMPEGNO).map(([k, im]) => h('button', { class: 'int' + (f.intensita === k ? ' on' : ''), onclick: () => { f.intensita = k; draw(); } },
          tile(k === 'leggero' ? 'tempo' : k === 'equilibrato' ? 'kcal' : 'salute', 16), h('div', { class: 'grow' }, h('b', {}, im.t), h('span', {}, im.sub)),
          h('em', {}, '~' + estimate(buildCircuit({ ...f, intensita: k }, 1)).kcal, h('small', {}, 'kcal')))),
        h('p', { class: 'muted small' }, `Stima per ${peso()} kg. È un numero indicativo, non una misura.`),
        h('div', { class: 'lbl2' }, 'DURATA'), chips([[20, '20 min'], [30, '30 min'], [40, '40 min'], [50, '50 min']], f.durata, v => f.durata = v),
        h('div', { class: 'lbl2' }, 'IMPATTO'),
        h('div', { class: 'swr' }, tile('salute', 14), h('div', { class: 'grow' }, h('b', {}, 'Basso impatto'), h('span', {}, f.basso ? 'Niente salti' : 'Con salti: più intenso')),
          h('button', { class: 'sw2' + (f.basso ? ' on' : ''), role: 'switch', 'aria-checked': String(f.basso), 'aria-label': 'Basso impatto', onclick: () => { f.basso = !f.basso; draw(); } })),
        medico(),
        h('label', { class: 'field' }, 'Nome (se vuoi)', h('input', { type: 'text', maxlength: 30, placeholder: 'Circuito del mattino', value: f.nome, oninput: e => f.nome = e.target.value })),
        h('button', { class: 'btn big block', onclick: () => {
          const c = buildCircuit(f), id = 'c' + Date.now().toString(36), e = estimate(c);
          (S.cardio ||= []).push({ id, kind: 'circuito', on: hasRoom(), nome: (f.nome || '').trim() || `Circuito ${c.durata} min`, ...c, kcal: e.kcal, min: e.min });
          save(); toast(hasRoom() || S.cardio.at(-1).on ? 'Circuito pronto! 💪' : 'Circuito creato, ma spento: hai già 2 attive (accendilo da Le tue schede)', 5000); go('#/cardio/dettaglio/' + id);
        } }, 'Crea il circuito'));
    };
    draw();
    return render(back('#/cardio', 'Circuito a casa', 'Esercizi a corpo libero, senza attrezzi'), root);
  }

  /* --- tapis: nuova sessione --- */
  if (sub === 'tapis') {
    const f = { dove: 'tapis', tipo: 'camminata', intensita: 'equilibrato', durata: 30, nome: '' };
    const root = h('div', { class: 'stack' });
    const draw = () => {
      const chips = (arr, cur, on) => h('div', { class: 'chips' }, arr.map(([v, t]) => h('button', { class: 'chip lg' + (cur === v ? ' on' : ''), onclick: () => { on(v); draw(); } }, t)));
      const est = (o) => tapisEstimate({ ...f, ...o });
      const mid = f.dove === 'casa' ? stepMet(STEPL[f.intensita][1]) : tapisMet(TAPIS.camminata[f.intensita].kmh, TAPIS.camminata[f.intensita].inc[1], false);
      const per10 = Math.round(kcalOf(mid, 600) / 5) * 5;
      put(root, 
        h('div', { class: 'lbl2' }, 'DOVE'),
        chips([['tapis', 'Tapis (palestra)'], ['casa', 'A casa'], ['aperto', 'All\'aperto']], f.dove, v => { f.dove = v; if (v !== 'tapis') f.tipo = 'camminata'; }),
        f.dove === 'casa' && h('div', { class: 'tipb' }, tile('idea', 14), h('span', {}, 'Sali e scendi da un ', h('b', {}, 'gradino stabile o dalle scale'), ` (circa 20 cm). Un metronomo a beep ti dà il ritmo. Stesso effetto della salita, senza tapis.`)),
        f.dove === 'aperto' && h('div', { class: 'tipb' }, tile('idea', 14), h('span', {}, 'Cammina a passo svelto e cerca ', h('b', {}, 'salite'), ' (strada, collina, rampa): l\'app ti dice quando cercare una salita dolce o decisa. Niente GPS, conta il tempo.')),
        f.dove === 'tapis' && h('div', { class: 'lbl2' }, 'COSA VUOI FARE'),
        ...(f.dove === 'tapis' ? [['camminata', 'Camminata inclinata', 'Cammini veloce con la pendenza che sale. Brucia tanto, senza urti.', 'salute'], ['corsa', 'Corsa a intervalli', 'Corri e cammini a turno, ritmo da chiacchiera.', 'corsa']].map(([v, t, sx, ic]) =>
          h('button', { class: 'md' + (f.tipo === v ? ' on' : ''), onclick: () => { f.tipo = v; draw(); } }, tile(ic, 16), h('div', {}, h('b', {}, t), h('span', {}, sx)))) : []),
        f.dove === 'tapis' && f.tipo === 'corsa' && defaultLowImpact() && h('div', { class: 'tipb' }, tile('salute', 14), h('span', {}, `Con ${peso()} kg la `, h('b', {}, 'camminata inclinata'), ' è più gentile con ginocchia e schiena e brucia quasi quanto correre. La corsa va bene a piccoli intervalli.')),
        h('div', { class: 'lbl2' }, `QUANTO IMPEGNO · ${f.durata} minuti`),
        ...Object.entries(IMPEGNO).map(([k, im]) => { const L = f.dove === 'casa' ? null : f.tipo === 'camminata' ? TAPIS.camminata[k] : TAPIS.corsa[k];
          return h('button', { class: 'int' + (f.intensita === k ? ' on' : ''), onclick: () => { f.intensita = k; draw(); } },
            tile(k === 'leggero' ? 'tempo' : k === 'equilibrato' ? 'kcal' : 'salute', 16),
            h('div', { class: 'grow' }, h('b', {}, im.t), h('span', {}, f.dove === 'casa' ? `${STEPL[k][0]}→${STEPL[k][2]} salite al minuto` : f.dove === 'aperto' ? `passo ${kmh(L.kmh)} · salite sempre più decise` : f.tipo === 'camminata' ? `${kmh(L.kmh)} · pendenza ${L.inc[0]}→${L.inc[2]}%` : `corri a ${kmh(L.run[0])} · cammini a ${kmh(L.walk[0])}`)),
            h('em', {}, '~' + est({ intensita: k }).kcal, h('small', {}, 'kcal'))); }),
        h('p', { class: 'muted small' }, `Stima per ${peso()} kg, calcolata da ritmo, pendenza e minuti. Ogni 10 minuti in più: circa +${per10} kcal.`),
        h('div', { class: 'lbl2' }, 'DURATA'), chips([[20, '20 min'], [30, '30 min'], [40, '40 min'], [50, '50 min'], [60, '60 min']], f.durata, v => f.durata = v),
        h('div', { class: 'tipb' }, tile('idea', 14), h('span', {}, f.dove === 'tapis' ? 'Imposta sul tapis i valori che vedi a schermo. Non reggerti alle maniglie. Se ti manca il fiato, abbassa la pendenza.' : f.dove === 'casa' ? 'Schiena dritta, tutto il piede sul gradino. Se senti dolore alle ginocchia, fermati.' : 'Passo svelto, spalle aperte. Se ti manca il fiato, rallenta.')),
        medico(),
        h('label', { class: 'field' }, 'Nome (se vuoi)', h('input', { type: 'text', maxlength: 30, placeholder: 'Tapis del lunedì', value: f.nome, oninput: e => f.nome = e.target.value })),
        h('button', { class: 'btn big block', onclick: () => {
          const c = { ...f }, e = tapisEstimate(c), id = 't' + Date.now().toString(36);
          (S.cardio ||= []).push({ id, kind: 'tapis', on: hasRoom(), ...c, nome: (f.nome || '').trim() || (f.dove === 'casa' ? `Gradino ${f.durata} min` : f.dove === 'aperto' ? `Camminata ${f.durata} min · salite` : f.tipo === 'camminata' ? `Tapis ${f.durata} min · inclinato` : `Tapis ${f.durata} min · corsa`), kcal: e.kcal, min: e.min });
          save(); toast(hasRoom() || S.cardio.at(-1).on ? 'Sessione pronta! 💪' : 'Creata, ma spenta: hai già 2 attive (accendila da Le tue schede)', 5000); go('#/cardio/dettaglio/' + id);
        } }, 'Crea la sessione'));
    };
    draw();
    return render(back('#/cardio', 'Camminata inclinata', 'Tapis, gradino a casa o salite all\'aperto'), root);
  }

  /* --- circuito: dettaglio --- */
  if (sub === 'dettaglio') {
    const c = (S.cardio || []).find(x => x.id === sub2); if (!c) return go('#/cardio');
    if (c.kind === 'tapis') {
      const e = tapisEstimate(c), steps = tapisSteps(c), Lv = IMPEGNO[c.intensita];
      const grp = [];                                              // righe leggibili: stessi valori consecutivi si uniscono
      steps.forEach(s => { const k = `${s.tipo}|${s.vel}|${s.inc}|${s.cad || 0}`, l = grp.at(-1); if (l && l.k === k && s.tipo !== 'corri' && s.tipo !== 'cammina') l.sec += s.sec; else grp.push({ k, s, sec: s.sec }); });
      const lab = { riscalda: 'Riscaldamento', cammina: 'Cammina', corri: 'Corri', defat: 'Defaticamento' };
      return render(back('#/cardio', c.nome, `${Lv.t} · ${tipoTxtT(c)} · ${(DOVE[c.dove || 'tapis'])}`),
        h('div', { class: 'stats3' },
          h('div', { class: 'st' }, tile('tempo', 14), h('b', {}, e.min + ' min'), h('small', {}, 'In tutto')),
          h('div', { class: 'st' }, tile('kcal', 14), h('b', {}, '~' + e.kcal), h('small', {}, 'kcal (stima)')),
          c.dove === 'casa' ? h('div', { class: 'st' }, tile('corsa', 14), h('b', {}, String(e.salite)), h('small', {}, 'salite')) : h('div', { class: 'st' }, tile('corsa', 14), h('b', {}, e.km.toFixed(1).replace('.', ',')), h('small', {}, 'km (stima)'))),
        h('div', { class: 'lbl2', style: 'margin-top:12px' }, c.dove === 'tapis' ? 'COSA IMPOSTARE SUL TAPIS' : c.dove === 'casa' ? 'RITMO E GRADINO' : 'COSA FARE'),
        ...grp.map(({ s, sec }) => h('div', { class: 'blk' }, tile(s.tipo === 'corri' ? 'corsa' : 'salute', 14), h('div', {}, h('b', {}, lab[s.tipo]), h('span', {}, s.cad ? `${s.cad} salite al minuto · gradino ${Math.round(s.alt * 100)} cm` : c.dove === 'aperto' ? `${kmh(s.vel)} · ${terreno(s.inc).toLowerCase()}` : `${kmh(s.vel)} · pendenza ${s.inc}%`)), h('em', {}, txtDur(sec)))),
        h('p', { class: 'muted small' }, 'Se fai più minuti, le kcal salgono: nella sessione c’è il pulsante “+5 min”, e le kcal si calcolano sul tempo che fai davvero.'),
        medico(), h('div', { style: 'height:84px' }),
        h('div', { class: 'startday' }, h('button', { class: 'btn big block', onclick: () => go('#/cardioplay/' + c.id) }, '▶ Inizia la sessione')));
    }
    const e = estimate(c), Lv = IMPEGNO[c.intensita];
    return render(back('#/cardio', c.nome, `${Lv.t} · ${c.basso ? 'basso impatto' : 'alto impatto'} · ${c.modalita === 'tempo' ? 'a tempo' : 'a ripetizioni'}`),
      h('div', { class: 'stats3' },
        h('div', { class: 'st' }, tile('tempo', 14), h('b', {}, e.min + ' min'), h('small', {}, 'In tutto')),
        h('div', { class: 'st' }, tile('kcal', 14), h('b', {}, '~' + e.kcal), h('small', {}, 'kcal (stima)')),
        h('div', { class: 'st' }, tile('salute', 14), h('b', {}, c.intensita === 'leggero' ? 'Facile' : c.intensita === 'equilibrato' ? 'Medio' : 'Alta'), h('small', {}, 'Fatica'))),
      h('div', { class: 'blk' }, tile('risveglio', 14), h('div', {}, h('b', {}, 'Riscaldamento'), h('span', {}, 'Marcia, ginocchia alte, step jack, squat')), h('em', {}, '4 min')),
      h('div', { class: 'lbl2', style: 'margin-top:12px' }, c.modalita === 'tempo' ? `${c.rounds} GIRI · ${c.work} s LAVORO · ${c.rest} s RIPOSO` : `${c.rounds} GIRI · ${c.reps} RIPETIZIONI PER ESERCIZIO`),
      ...c.ex.map(id => { const it = cx(id); return h('div', { class: 'ex2' }, exMedia(it, LIB), h('b', {}, it.nome), h('span', {}, c.modalita === 'tempo' ? c.work + ' s' : c.reps + ' ×')); }),
      h('div', { class: 'blk' }, tile('palestra', 14), h('div', {}, h('b', {}, 'Defaticamento'), h('span', {}, 'Stretching e respiro')), h('em', {}, '3 min')),
      medico(),
      h('div', { style: 'height:84px' }),
      h('div', { class: 'startday' }, h('button', { class: 'btn big block', onclick: () => go('#/cardioplay/' + c.id) }, '▶ Inizia il circuito')));
  }

  /* --- corsa --- */
  if (sub === 'corsa') {
    const st = sw(), W = settimane(); let sel = st.w;
    const root = h('div', { class: 'stack' });
    const draw = () => {
      const x = W.find(z => z.w === sel), steps = runSteps(sel); let tot = 0, run = 0, kc = 0, km = 0;
      steps.forEach(s => { tot += s.sec; if (s.tipo === 'corri') run += s.sec; kc += kcalOf(runMet(s), s.sec); km += runKm(s, s.sec); });
      put(root, 
        h('div', { class: 'plan8' }, W.map(z => h('button', { class: 'wk' + (z.w === sel ? ' cur' : '') + ((st.done[z.w] || 0) >= 3 ? ' done' : ''), onclick: () => { sel = z.w; st.w = z.w; save(); draw(); } },
          h('b', {}, z.w), h('div', {}, h('b', {}, runLabel(z.w)), h('small', { class: 'muted' }, `${st.done[z.w] || 0} di 3 sessioni`)), (st.done[z.w] || 0) >= 3 && h('em', {}, '✓')))),
        h('div', { class: 'bars' }, (() => { const box = h('div', { class: 'tl' }); steps.forEach(s => box.append(h('i', { class: s.tipo === 'corri' ? 'c' : 'w', style: `flex:${s.sec}` }))); return box; })(),
          h('div', { class: 'lg' }, h('span', {}, h('i', { style: 'background:#4ade80' }), 'Corsa'), h('span', {}, h('i', { style: 'background:#2a3446' }), 'Cammino'))),
        h('div', { class: 'stats3' },
          h('div', { class: 'st' }, tile('tempo', 14), h('b', {}, Math.round(tot / 60) + ' min'), h('small', {}, 'In tutto')),
          h('div', { class: 'st' }, tile('corsa', 14), h('b', {}, '~' + km.toFixed(1).replace('.', ',') + ' km'), h('small', {}, 'stima')),
          h('div', { class: 'st' }, tile('kcal', 14), h('b', {}, '~' + Math.round(kc / 10) * 10), h('small', {}, 'kcal (stima)'))),
        h('div', { class: 'swr' }, tile('oggi', 14), h('div', { class: 'grow' }, h('b', {}, 'Mostra in Oggi'), h('span', {}, 'Conta tra le 2 attive')),
          h('button', { class: 'sw2' + (st.on ? ' on' : ''), role: 'switch', 'aria-checked': String(!!st.on), 'aria-label': 'Mostra la corsa in Oggi', onclick: () => st.on ? (st.on = false, save(), draw()) : askRoom('Corsa a intervalli', () => { st.on = true; }, draw) })),
        h('div', { class: 'tipb' }, tile('salute', 14), h('span', {}, `Con ${peso()} kg si comincia piano: poca corsa, tanto cammino. Aumenta solo quando la settimana è facile. Ritmo da `, h('b', {}, 'chiacchiera'), '.')),
        medico(),
        h('p', { class: 'muted small' }, 'L\'app non usa il GPS (resta tutto sul telefono): conta il tempo e fa un beep a ogni cambio. I chilometri sono una stima in base al ritmo.'),
        h('div', { style: 'height:84px' }),
        h('div', { class: 'startday' }, h('button', { class: 'btn big block', onclick: () => go('#/cardioplay/corsa/' + sel) }, `▶ Inizia la settimana ${sel}`)));
    };
    draw();
    return render(back('#/cardio', 'Corsa a intervalli', 'Corri e cammina · 3 volte a settimana'), root);
  }

  /* --- hub --- */
  const list = S.cardio || [];
  render(
    h('div', { class: 'row between' }, h('div', {}, h('div', { class: 'eyebrow', style: 'text-transform:none' }, 'Bruciare calorie, senza distruggerti'), h('h1', { class: 'hi' }, 'Cardio e atletica')), h('div', { class: 'row', style: 'gap:8px' }, gear)),
    lowNote(), medico(),
    h('div', { class: 'hub' }, tile('kcal', 26), h('div', { class: 'grow' }, h('b', {}, 'Circuito a casa'), h('span', {}, 'Giri di esercizi, a intervalli'), h('em', {}, '3 impegni · 20-50 min')), h('button', { class: 'hb', onclick: () => go('#/cardio/nuovo') }, 'Crea')),
    h('div', { class: 'hub' }, tile('corsa', 26), h('div', { class: 'grow' }, h('b', {}, 'Corsa a intervalli'), h('span', {}, 'Corri e cammina, piano piano'), h('em', {}, `6 settimane · settimana ${sw().w}`)), h('button', { class: 'hb', onclick: () => go('#/cardio/corsa') }, 'Apri')),
    h('div', { class: 'hub' }, tile('salute', 26), h('div', { class: 'grow' }, h('b', {}, 'Camminata e corsa inclinata'), h('span', {}, 'Tapis in palestra, gradino a casa, salite all\'aperto'), h('em', {}, 'Le kcal seguono i minuti che fai')), h('button', { class: 'hb', onclick: () => go('#/cardio/tapis') }, 'Crea')),
    list.length > 0 && h('div', { class: 'lbl2', style: 'margin-top:16px' }, 'LE TUE SESSIONI'),
    ...list.map(c => h('div', { class: 'sch' + (c.on ? ' on' : '') }, tile('kcal', 14),
      h('button', { class: 'sm', onclick: () => go('#/cardio/dettaglio/' + c.id) }, h('b', {}, c.nome), h('span', {}, cardioSub(c))),
      h('button', { class: 'sw2' + (c.on ? ' on' : ''), role: 'switch', 'aria-checked': String(c.on), 'aria-label': `${c.nome}: mostra in Oggi`, onclick: () => c.on ? (c.on = false, save(), viewCardio({ render, go, LIB })) : askRoom(c.nome, () => { c.on = true; }, () => viewCardio({ render, go, LIB })) }),
      h('button', { class: 'ic-d', 'aria-label': 'Elimina', onclick: () => { if (confirm(`Eliminare “${c.nome}”?`)) { S.cardio = S.cardio.filter(x => x !== c); save(); viewCardio({ render, go, LIB }); } } }, icon('trash')))),
    h('p', { class: 'muted small' }, 'Le stime di calorie sono indicative. Questa app non sostituisce il medico: se senti dolore al petto, capogiri o ti manca il fiato, fermati.'));
}

/* ---------------- il player ---------------- */
let cleanup = null;
export const stopCardio = () => { cleanup?.(); cleanup = null; };
// steps: [{tipo, sec|null, ...}]  mode 'circuito' | 'corsa'
export function playCardio({ render, go, keepAwake, LIB, mode, item, week }) {
  const isTapis = mode === 'tapis', isRun = mode === 'corsa' || isTapis;
  const steps = isTapis ? tapisSteps(item) : isRun ? runSteps(week) : circuitSteps(item);
  if (!isRun) steps.forEach(s => { s.intensita = item.intensita; });
  if (!steps.length) return go('#/cardio');
  keepAwake?.(true); stopCardio();
  document.body.classList.add('cplay');
  let i = 0, left = 0, paused = false, timer = null, active = 0, kcal = 0, km = 0, reps = 0, last = Date.now(), lastBeep = -1, done = false;
  const body = h('div', { class: 'cbody' }); let total = steps.length, extra = 0, cyc = 0, beat = 0;
  const stop = () => { clearInterval(timer); timer = null; };
  const leave = () => { stop(); keepAwake?.(false); document.body.classList.remove('cplay'); cleanup = null; };
  cleanup = leave;
  const COL = { riscalda: ['#fde047', '#2a1a00', 'RISCALDAMENTO'], lavoro: ['#ff9a3c', '#1b0d00', 'LAVORA'], riposo: ['#60a5fa', '#07142b', 'RIPOSO'], defat: ['#4ade80', '#052e16', 'DEFATICAMENTO'], corri: ['#4ade80', '#052e16', 'CORRI'], cammina: ['#60a5fa', '#07142b', 'CAMMINA'] };
  const nm = (s) => s.stretch?.nome || cx(s.exId)?.nome || (s.run ? 'Cammino a passo svelto' : '');
  const header = h('div', { class: 'sticky-head' }, h('div', {}, h('div', { class: 'muted small csub' }, ''), h('h3', {}, isTapis ? item.nome : isRun ? `Corsa · settimana ${week}` : item.nome)),
    h('button', { class: 'btn ghost small', onclick: () => exitMenu() }, 'Esci'));
  const segs = h('div', { class: 'cseg' });
  const drawSegs = () => segs.replaceChildren(...steps.map(s => h('i', { style: `flex:${Math.max(1, (s.sec ?? (s.reps || 10) * REP_SEC))}` })));
  drawSegs();
  const status = h('div', { class: 'cstat' });

  function addProgress(dt) {                      // calorie e km in base al passo che sta girando
    const s = steps[i]; if (!s) return;
    kcal += kcalOf(s.tapis ? s.met : isRun ? runMet(s) : (s.tipo === 'lavoro' ? IMPEGNO[item.intensita].met : MET[s.tipo] || 3), dt);
    if (isRun) km += s.tapis ? s.vel * dt / 3600 : runKm(s, dt);
    if (s.cad) cyc += s.cad * dt / 60;
  }
  function stats() {
    return h('div', { class: 'ckc' }, tile('kcal', 14), h('div', {}, h('b', {}, Math.round(kcal) + ' kcal'), h('span', {}, 'bruciate (stima)')),
      isRun ? h('div', { class: 'cnx' }, h('b', {}, isTapis && item.dove === 'casa' ? Math.round(cyc) + ' salite' : km.toFixed(1).replace('.', ',') + ' km'), h('span', {}, isTapis && item.dove === 'tapis' ? 'dal tapis' : 'stima')) : h('div', { class: 'cnx' }, h('b', {}, fmt(active)), h('span', {}, 'tempo')));
  }
  function nextTxt(s) {
    const n = steps[i + 1]; if (!n) return 'Ultimo!';
    if (isRun) return n.tipo === 'defat' ? 'Poi: defaticamento' : `Poi: ${COL[n.tipo][2].toLowerCase()} ${fmt(n.sec)}${n.tapis ? (n.cad ? ` · ${n.cad}/min` : item.dove === 'aperto' ? ` · ${terreno(n.inc).toLowerCase()}` : ` · ${kmh(n.vel)} · ${n.inc}%`) : ''}`;
    const nn = steps.slice(i + 1).find(x => x.tipo !== 'riposo'); return nn ? `Dopo: ${nm(nn)}` : '';
  }
  function step(k) {
    stop(); i = k; if (i >= total) return finish();
    const s = steps[i], [bg, ink, label] = COL[s.tipo]; left = s.sec ?? 0; reps = s.reps || 0; last = Date.now(); lastBeep = -1;
    segs.childNodes.forEach((e, j) => e.className = j < i ? 'd' : j === i ? 'c' : '');
    header.querySelector('.csub').textContent = isRun ? (s.n ? `Intervallo ${s.i} di ${s.n}` : label[0] + label.slice(1).toLowerCase())
      : s.tipo === 'lavoro' || s.tipo === 'riposo' ? `Giro ${s.round} di ${item.rounds}` : label[0] + label.slice(1).toLowerCase();
    const it = s.tipo === 'riposo' ? (cx(s.nextId) || cx(s.exId)) : s.exId ? cx(s.exId) : null, timed = s.sec != null;
    const C = 2 * Math.PI * 110, num = h('b', {}, timed ? fmt(left) : ''), fg = h('div');
    const ring = timed && h('div', { class: 'ringbox big2' }, h('div', { html: `<svg width="240" height="240" viewBox="0 0 260 260"><circle cx="130" cy="130" r="110" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="18"/><circle class="cfg" cx="130" cy="130" r="110" fill="none" stroke="${bg}" stroke-width="18" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="0" transform="rotate(-90 130 130)"/></svg>` }), h('div', { class: 'rn' }, num, h('span', {}, s.tipo === 'riposo' ? 'respira' : 'secondi')));
    const repsBox = !timed && h('div', { class: 'repbig' },
      h('button', { class: 'm', 'aria-label': 'Meno', 'data-nosound': '', onclick: () => { reps = Math.max(1, reps - 1); rb.textContent = reps; } }, icon('minus')),
      h('div', {}, (() => { rb = h('b', {}, reps); return rb; })(), h('small', {}, 'ripetizioni')),
      h('button', { class: 'm', 'aria-label': 'Più', 'data-nosound': '', onclick: () => { reps += 1; rb.textContent = reps; } }, icon('plus')));
    const media = isTapis ? (s.cad ? h('div', { class: 'tpv' }, h('div', {}, h('small', {}, 'RITMO'), h('b', {}, s.cad + '/min')), h('div', {}, h('small', {}, 'GRADINO'), h('b', {}, Math.round(s.alt * 100) + ' cm')))
        : item.dove === 'aperto' ? h('div', { class: 'tpv' }, h('div', {}, h('small', {}, 'PASSO'), h('b', {}, kmh(s.vel))), h('div', {}, h('small', {}, 'TERRENO'), h('b', {}, terreno(s.inc))))
        : h('div', { class: 'tpv' }, h('div', {}, h('small', {}, 'VELOCITÀ'), h('b', {}, kmh(s.vel))), h('div', {}, h('small', {}, 'PENDENZA'), h('b', {}, s.inc + '%'))))
      : isRun ? h('div', { class: 'cx-noimg big' }, tile(s.tipo === 'corri' ? 'corsa' : 'tempo', 40)) : s.stretch ? h('div', { class: 'anim' }, s.stretch.img.map(src => h('img', { src, alt: s.stretch.nome }))) : exMedia(it, LIB, true);
    const mainBtn = h('button', { class: 'btn rvnext cmain', 'data-nosound': '', style: `background:${bg};color:${ink}`, onclick: () => next() }, timed ? (i === total - 1 ? 'Finisci ›' : 'Salta ›') : '✓ Fatto, avanti');
    const pauseBtn = h('button', { class: 'cb2', 'aria-label': 'Pausa', 'data-nosound': '', onclick: () => { paused = !paused; last = Date.now(); pauseBtn.replaceChildren(icon(paused ? 'play' : 'pause')); } }, icon('pause'));
    put(body, 
      h('div', { class: 'cbanner', style: `background:${bg};color:${ink}` }, label),
      !isRun && !s.stretch && s.tipo !== 'riposo' || s.stretch || isRun ? h('div', { class: 'ex rvex cmedia' }, media) : h('div', { class: 'cmedia small' }, media),
      h('div', { class: 'en' }, isRun ? (s.tipo === 'corri' ? 'Corri piano, da chiacchiera' : s.tipo === 'cammina' ? (isTapis ? (s.cad ? 'Sali e scendi dal gradino, schiena dritta' : item.dove === 'aperto' ? 'Passo svelto, cerca una ' + terreno(s.inc).toLowerCase() : 'Cammina eretto, senza reggerti') : 'Cammina a passo svelto') : s.tipo === 'riscalda' ? 'Cammina per scaldarti' : 'Cammina per rilassarti')   : s.tipo === 'riposo' ? (s.nextId ? 'Prepara: ' + cx(s.nextId).nome : 'Respira, hai quasi finito') : nm(s)),
      !isRun && s.exId && cx(s.exId) && s.tipo !== 'riposo' ? h('p', { class: 'muted small' }, cx(s.exId).passi.slice(0, 2).join(' ')) : null,
      ring || repsBox, stats(), h('div', { class: 'cnxt' }, nextTxt(s)),
      isTapis && extra < 6 && h('button', { class: 'btn ghost small plus5', 'data-nosound': '', onclick: () => extend() }, '+5 min'),
      h('div', { class: 'ctl' }, h('button', { class: 'cb2', 'aria-label': 'Indietro', 'data-nosound': '', disabled: i === 0, onclick: () => step(i - 1) }, icon('chevl')), mainBtn, pauseBtn));
    const cfg = body.querySelector('.cfg');
    if (s.tipo === 'lavoro' || s.tipo === 'corri') { play('go'); buzz([60, 40, 60]); } else if (i > 0) { play('done'); buzz(30); }
    if (!timed) return;
    timer = setInterval(() => {
      const now = Date.now(), dt = Math.min(1, (now - last) / 1000); last = now;
      if (paused || done) return;
      left -= dt; active += dt; addProgress(dt);
      const sh = Math.max(0, Math.ceil(left)); num.textContent = fmt(left);
      if (cfg) cfg.style.strokeDashoffset = C * (1 - Math.max(0, left) / s.sec);
      const kc = body.querySelector('.ckc b'); if (kc) kc.textContent = Math.round(kcal) + ' kcal';
      const ex2 = body.querySelector('.cnx b'); if (ex2) ex2.textContent = isRun ? (isTapis && item.dove === 'casa' ? Math.round(cyc) + ' salite' : km.toFixed(1).replace('.', ',') + ' km') : fmt(active);
      if (s.cad && !paused) { beat += dt; if (beat >= 60 / s.cad) { beat = 0; play('tick'); } }                 // metronomo del gradino
      if (sh <= 3 && sh > 0 && sh !== lastBeep) { lastBeep = sh; play('tick'); buzz(10); }
      if (left <= 0) step(i + 1);
    }, 200);
  }
  let rb = null;
  // "+5 min": aggiungo altri 5 minuti prima del defaticamento (stessi valori dell'ultimo blocco). Le kcal salgono con i minuti fatti.
  function extend() {
    const di = steps.findIndex(x => x.tipo === 'defat'); if (di < 1) return;
    const src = steps[di - 1]; if (!src || src.tipo === 'riscalda') return;
    steps.splice(di, 0, { ...src, sec: 300 }); total = steps.length; extra++; drawSegs();
    segs.childNodes.forEach((e, j) => e.className = j < i ? 'd' : j === i ? 'c' : '');
    const nx = body.querySelector('.cnxt'); if (nx) nx.textContent = nextTxt(steps[i]);
    if (extra >= 6) body.querySelector('.plus5')?.remove();
    toast('+5 minuti 💪');
  }
  function next() {                                // per le ripetizioni: ✓ Fatto
    const s = steps[i];
    if (s && s.sec == null) { active += s.reps * REP_SEC; kcal += kcalOf(IMPEGNO[item.intensita].met, s.reps * REP_SEC); }
    step(i + 1);
  }
  function finish() {
    done = true; leave(); play('win'); buzz([60, 40, 60]); confetti();
    const min = Math.max(1, Math.round(active / 60)), kc = Math.round(kcal / 10) * 10;
    S.history.push({ date: new Date().toISOString(), dayName: isTapis ? item.nome : isRun ? `Corsa · settimana ${week}` : item.nome, durata: min, sets: 0, volume: 0, kcal: kc, luogo: isTapis ? (item.dove === 'casa' ? 'casa' : item.dove === 'aperto' ? 'aperto' : 'palestra') : isRun ? 'aperto' : 'casa', exercises: [], cardio: true, km: isRun ? Math.round(km * 10) / 10 : undefined });
    let msg = '';
    if (mode === 'corsa') { const st = sw(); st.done[week] = (st.done[week] || 0) + 1; if (st.done[week] >= 3 && week < 6 && st.w === week) { st.w = week + 1; msg = `Settimana ${week} completata! Passi alla ${week + 1}.`; } }
    save();
    render(h('div', { class: 'rvend' }, h('div', { class: 'gart' }, tile('fatto', 56)), h('h1', { class: 'hi' }, 'Fatto! Bravo/a'),
      h('p', { class: 'muted' }, msg || 'Una sessione in più nel tuo conteggio.'),
      h('div', { class: 'stats3' }, h('div', { class: 'st' }, tile('tempo', 14), h('b', {}, min + ' min'), h('small', {}, 'Tempo')), h('div', { class: 'st' }, tile('kcal', 14), h('b', {}, '~' + kc), h('small', {}, 'kcal (stima)')),
        isRun && isTapis && item.dove === 'casa' ? h('div', { class: 'st' }, tile('corsa', 14), h('b', {}, String(Math.round(cyc))), h('small', {}, 'salite')) : isRun ? h('div', { class: 'st' }, tile('corsa', 14), h('b', {}, km.toFixed(1).replace('.', ',')), h('small', {}, isTapis && item.dove === 'tapis' ? 'km (dal tapis)' : 'km (stima)')) : h('div', { class: 'st' }, tile('palestra', 14), h('b', {}, String(item.rounds)), h('small', {}, 'Giri'))),
      h('button', { class: 'btn big block', onclick: () => go('#/oggi') }, 'Torna a Oggi')));
  }
  function exitMenu() {
    openSheet(h('div', { class: 'stack' }, h('h2', {}, 'Cardio'),
      active > 60 && h('button', { class: 'btn block', onclick: () => { closeSheet(); finish(); } }, 'Termina e salva'),
      h('button', { class: 'btn ghost block', onclick: closeSheet }, 'Continua'),
      h('button', { class: 'btn danger block', onclick: () => { closeSheet(); done = true; leave(); go('#/cardio'); } }, 'Esci senza salvare')));
  }
  render(header, segs, body, h('div', { style: 'height:110px' }));
  step(0);
}
