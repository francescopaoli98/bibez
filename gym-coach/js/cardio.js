// Cardio e atletica: circuito a casa (a tempo o a ripetizioni) e corsa a intervalli (corri/cammina).
// Le calorie sono una STIMA: MET × peso × ore. Il basso impatto (senza salti) si accende da solo se pesi molto o hai problemi alle articolazioni.
import { S, save } from './store.js';
import { h, icon, tile, openSheet, closeSheet, toast } from './ui.js';
import { play, buzz } from './sound.js';
import { confetti } from './fx.js';
import { risvegliItem } from './risveglio.js';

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
      root.replaceChildren(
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
          (S.cardio ||= []).push({ id, kind: 'circuito', on: true, nome: (f.nome || '').trim() || `Circuito ${c.durata} min`, ...c, kcal: e.kcal, min: e.min });
          save(); toast('Circuito pronto! 💪'); go('#/cardio/dettaglio/' + id);
        } }, 'Crea il circuito'));
    };
    draw();
    return render(back('#/cardio', 'Circuito a casa', 'Esercizi a corpo libero, senza attrezzi'), root);
  }

  /* --- circuito: dettaglio --- */
  if (sub === 'dettaglio') {
    const c = (S.cardio || []).find(x => x.id === sub2); if (!c) return go('#/cardio');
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
      root.replaceChildren(
        h('div', { class: 'plan8' }, W.map(z => h('button', { class: 'wk' + (z.w === sel ? ' cur' : '') + ((st.done[z.w] || 0) >= 3 ? ' done' : ''), onclick: () => { sel = z.w; st.w = z.w; save(); draw(); } },
          h('b', {}, z.w), h('div', {}, h('b', {}, runLabel(z.w)), h('small', { class: 'muted' }, `${st.done[z.w] || 0} di 3 sessioni`)), (st.done[z.w] || 0) >= 3 && h('em', {}, '✓')))),
        h('div', { class: 'bars' }, (() => { const box = h('div', { class: 'tl' }); steps.forEach(s => box.append(h('i', { class: s.tipo === 'corri' ? 'c' : 'w', style: `flex:${s.sec}` }))); return box; })(),
          h('div', { class: 'lg' }, h('span', {}, h('i', { style: 'background:#4ade80' }), 'Corsa'), h('span', {}, h('i', { style: 'background:#2a3446' }), 'Cammino'))),
        h('div', { class: 'stats3' },
          h('div', { class: 'st' }, tile('tempo', 14), h('b', {}, Math.round(tot / 60) + ' min'), h('small', {}, 'In tutto')),
          h('div', { class: 'st' }, tile('corsa', 14), h('b', {}, '~' + km.toFixed(1).replace('.', ',') + ' km'), h('small', {}, 'stima')),
          h('div', { class: 'st' }, tile('kcal', 14), h('b', {}, '~' + Math.round(kc / 10) * 10), h('small', {}, 'kcal (stima)'))),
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
    list.length > 0 && h('div', { class: 'lbl2', style: 'margin-top:16px' }, 'I TUOI CIRCUITI'),
    ...list.map(c => h('div', { class: 'sch' + (c.on ? ' on' : '') }, tile('kcal', 14),
      h('button', { class: 'sm', onclick: () => go('#/cardio/dettaglio/' + c.id) }, h('b', {}, c.nome), h('span', {}, `${c.min} min · ${IMPEGNO[c.intensita].t} · ${c.modalita === 'tempo' ? 'a tempo' : 'a ripetizioni'}`)),
      h('button', { class: 'sw2' + (c.on ? ' on' : ''), role: 'switch', 'aria-checked': String(c.on), 'aria-label': `${c.nome}: mostra in Oggi`, onclick: () => { c.on = !c.on; save(); viewCardio({ render, go, LIB }); } }),
      h('button', { class: 'ic-d', 'aria-label': 'Elimina', onclick: () => { if (confirm(`Eliminare “${c.nome}”?`)) { S.cardio = S.cardio.filter(x => x !== c); save(); viewCardio({ render, go, LIB }); } } }, icon('trash')))),
    h('p', { class: 'muted small' }, 'Le stime di calorie sono indicative. Questa app non sostituisce il medico: se senti dolore al petto, capogiri o ti manca il fiato, fermati.'));
}

/* ---------------- il player ---------------- */
let cleanup = null;
export const stopCardio = () => { cleanup?.(); cleanup = null; };
// steps: [{tipo, sec|null, ...}]  mode 'circuito' | 'corsa'
export function playCardio({ render, go, keepAwake, LIB, mode, item, week }) {
  const isRun = mode === 'corsa';
  const steps = isRun ? runSteps(week) : circuitSteps(item);
  if (!isRun) steps.forEach(s => { s.intensita = item.intensita; });
  if (!steps.length) return go('#/cardio');
  keepAwake?.(true); stopCardio();
  document.body.classList.add('cplay');
  let i = 0, left = 0, paused = false, timer = null, active = 0, kcal = 0, km = 0, reps = 0, last = Date.now(), lastBeep = -1, done = false;
  const body = h('div', { class: 'cbody' }), total = steps.length;
  const stop = () => { clearInterval(timer); timer = null; };
  const leave = () => { stop(); keepAwake?.(false); document.body.classList.remove('cplay'); cleanup = null; };
  cleanup = leave;
  const COL = { riscalda: ['#fde047', '#2a1a00', 'RISCALDAMENTO'], lavoro: ['#ff9a3c', '#1b0d00', 'LAVORA'], riposo: ['#60a5fa', '#07142b', 'RIPOSO'], defat: ['#4ade80', '#052e16', 'DEFATICAMENTO'], corri: ['#4ade80', '#052e16', 'CORRI'], cammina: ['#60a5fa', '#07142b', 'CAMMINA'] };
  const nm = (s) => s.stretch?.nome || cx(s.exId)?.nome || (s.run ? 'Cammino a passo svelto' : '');
  const header = h('div', { class: 'sticky-head' }, h('div', {}, h('div', { class: 'muted small csub' }, ''), h('h3', {}, isRun ? `Corsa · settimana ${week}` : item.nome)),
    h('button', { class: 'btn ghost small', onclick: () => exitMenu() }, 'Esci'));
  const segs = h('div', { class: 'cseg' }); steps.forEach(s => segs.append(h('i', { style: `flex:${Math.max(1, (s.sec ?? (s.reps || 10) * REP_SEC))}` })));
  const status = h('div', { class: 'cstat' });

  function addProgress(dt) {                      // calorie e km in base al passo che sta girando
    const s = steps[i]; if (!s) return;
    kcal += kcalOf(isRun ? runMet(s) : (s.tipo === 'lavoro' ? IMPEGNO[item.intensita].met : MET[s.tipo] || 3), dt);
    if (isRun) km += runKm(s, dt);
  }
  function stats() {
    return h('div', { class: 'ckc' }, tile('kcal', 14), h('div', {}, h('b', {}, Math.round(kcal) + ' kcal'), h('span', {}, 'bruciate (stima)')),
      isRun ? h('div', { class: 'cnx' }, h('b', {}, km.toFixed(1).replace('.', ',') + ' km'), h('span', {}, 'stima')) : h('div', { class: 'cnx' }, h('b', {}, fmt(active)), h('span', {}, 'tempo')));
  }
  function nextTxt(s) {
    const n = steps[i + 1]; if (!n) return 'Ultimo!';
    if (isRun) return n.tipo === 'defat' ? 'Poi: defaticamento' : `Poi: ${COL[n.tipo][2].toLowerCase()} ${fmt(n.sec)}`;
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
    const media = isRun ? h('div', { class: 'cx-noimg big' }, tile(s.tipo === 'corri' ? 'corsa' : 'tempo', 40)) : s.stretch ? h('div', { class: 'anim' }, s.stretch.img.map(src => h('img', { src, alt: s.stretch.nome }))) : exMedia(it, LIB, true);
    const mainBtn = h('button', { class: 'btn rvnext cmain', 'data-nosound': '', style: `background:${bg};color:${ink}`, onclick: () => next() }, timed ? (i === total - 1 ? 'Finisci ›' : 'Salta ›') : '✓ Fatto, avanti');
    const pauseBtn = h('button', { class: 'cb2', 'aria-label': 'Pausa', 'data-nosound': '', onclick: () => { paused = !paused; last = Date.now(); pauseBtn.replaceChildren(icon(paused ? 'play' : 'pause')); } }, icon('pause'));
    body.replaceChildren(
      h('div', { class: 'cbanner', style: `background:${bg};color:${ink}` }, label),
      !isRun && !s.stretch && s.tipo !== 'riposo' || s.stretch || isRun ? h('div', { class: 'ex rvex cmedia' }, media) : h('div', { class: 'cmedia small' }, media),
      h('div', { class: 'en' }, isRun ? (s.tipo === 'corri' ? 'Corri piano, da chiacchiera' : s.tipo === 'cammina' ? 'Cammina a passo svelto' : s.tipo === 'riscalda' ? 'Cammina per scaldarti' : 'Cammina per rilassarti')   : s.tipo === 'riposo' ? (s.nextId ? 'Prepara: ' + cx(s.nextId).nome : 'Respira, hai quasi finito') : nm(s)),
      !isRun && s.exId && cx(s.exId) && s.tipo !== 'riposo' ? h('p', { class: 'muted small' }, cx(s.exId).passi.slice(0, 2).join(' ')) : null,
      ring || repsBox, stats(), h('div', { class: 'cnxt' }, nextTxt(s)),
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
      const ex2 = body.querySelector('.cnx b'); if (ex2) ex2.textContent = isRun ? km.toFixed(1).replace('.', ',') + ' km' : fmt(active);
      if (sh <= 3 && sh > 0 && sh !== lastBeep) { lastBeep = sh; play('tick'); buzz(10); }
      if (left <= 0) step(i + 1);
    }, 200);
  }
  let rb = null;
  function next() {                                // per le ripetizioni: ✓ Fatto
    const s = steps[i];
    if (s && s.sec == null) { active += s.reps * REP_SEC; kcal += kcalOf(IMPEGNO[item.intensita].met, s.reps * REP_SEC); }
    step(i + 1);
  }
  function finish() {
    done = true; leave(); play('win'); buzz([60, 40, 60]); confetti();
    const min = Math.max(1, Math.round(active / 60)), kc = Math.round(kcal / 10) * 10;
    S.history.push({ date: new Date().toISOString(), dayName: isRun ? `Corsa · settimana ${week}` : item.nome, durata: min, sets: 0, volume: 0, kcal: kc, luogo: isRun ? 'aperto' : 'casa', exercises: [], cardio: true, km: isRun ? Math.round(km * 10) / 10 : undefined });
    let msg = '';
    if (isRun) { const st = sw(); st.done[week] = (st.done[week] || 0) + 1; if (st.done[week] >= 3 && week < 6 && st.w === week) { st.w = week + 1; msg = `Settimana ${week} completata! Passi alla ${week + 1}.`; } }
    save();
    render(h('div', { class: 'rvend' }, h('div', { class: 'gart' }, tile('fatto', 56)), h('h1', { class: 'hi' }, 'Fatto! Bravo/a'),
      h('p', { class: 'muted' }, msg || 'Una sessione in più nel tuo conteggio.'),
      h('div', { class: 'stats3' }, h('div', { class: 'st' }, tile('tempo', 14), h('b', {}, min + ' min'), h('small', {}, 'Tempo')), h('div', { class: 'st' }, tile('kcal', 14), h('b', {}, '~' + kc), h('small', {}, 'kcal (stima)')),
        isRun ? h('div', { class: 'st' }, tile('corsa', 14), h('b', {}, km.toFixed(1).replace('.', ',')), h('small', {}, 'km (stima)')) : h('div', { class: 'st' }, tile('palestra', 14), h('b', {}, String(item.rounds)), h('small', {}, 'Giri'))),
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
