// Più schede in parallelo. S.plan / S.nextDay restano la scheda "aperta" (così tutto il resto dell'app funziona uguale);
// S.schede contiene tutte le schede e S.sel dice quale è caricata in S.plan.
import { S, save, luogoFor } from './store.js';
import { h, tile, openSheet, closeSheet, toast } from './ui.js';

export const TIPI = [['palestra', 'Solo palestra'], ['casa', 'Solo casa'], ['misto', 'Adattabile']];
export const tipoTxt = (t) => (TIPI.find(x => x[0] === t) || TIPI[2])[1];
export const tipoIcon = (t) => (t === 'casa' ? 'casa' : t === 'palestra' ? 'palestra' : 'aspetto');

export function ensureSchede() {
  if (!S.plan) return;
  if (!S.schede.length) { S.schede = [{ id: 's1', nome: 'Scheda principale', tipo: 'misto', on: true, plan: S.plan, next: S.nextDay || 0 }]; S.sel = 's1'; save(); }
  else if (!S.schede.some(x => x.id === S.sel)) { S.sel = S.schede[0].id; S.plan = S.schede[0].plan; S.nextDay = S.schede[0].next || 0; }
}
export const cur = () => S.schede.find(x => x.id === S.sel);
export const activeSchede = () => S.schede.filter(x => x.on);
export function selectScheda(id) {
  const e = S.schede.find(x => x.id === id); if (!e || id === S.sel) return;
  save();                                                    // il salvataggio riporta S.plan nella scheda corrente
  S.plan = e.plan; S.nextDay = e.next || 0; S.sel = id; S.planBackup = null; save();
}
export function addScheda({ nome, tipo, plan }) {
  const id = 's' + Date.now().toString(36);
  S.schede.push({ id, nome, tipo, on: hasRoom(), plan, next: 0 }); save(); return id;
}
export function removeScheda(id) {
  if (S.schede.length < 2) return false;
  const wasCur = id === S.sel;
  S.schede = S.schede.filter(x => x.id !== id);
  if (wasCur) selectScheda(S.schede[0].id) || (S.sel = S.schede[0].id, S.plan = S.schede[0].plan, S.nextDay = S.schede[0].next || 0);
  if (!S.schede.some(x => x.on)) S.schede[0].on = true;
  save(); return true;
}
export { luogoFor };

/* ---------- massimo 2 attive in Oggi: schede, circuiti cardio e corsa insieme ---------- */
export const MAXON = 2;
export function entries() {
  const sc = S.schede.filter(x => x.on);
  return [
    ...sc.map(x => ({ k: 'scheda', id: x.id, nome: x.nome, sub: `${x.plan.giorni.length} giorni · ${tipoTxt(x.tipo)}`, ic: tipoIcon(x.tipo), locked: sc.length === 1, off: () => { x.on = false; } })),
    ...(S.cardio || []).filter(x => x.on).map(x => ({ k: 'cardio', id: x.id, nome: x.nome, sub: 'Cardio', ic: 'kcal', off: () => { x.on = false; } })),
    ...(S.corsa?.on ? [{ k: 'corsa', id: 'corsa', nome: 'Corsa a intervalli', sub: `Settimana ${S.corsa.w}`, ic: 'corsa', off: () => { S.corsa.on = false; } }] : []),
  ];
}
export const activeCount = () => entries().length;
export const hasRoom = () => activeCount() < MAXON;
// Se c'è posto accendo subito; altrimenti chiedo quale spegnere (non cancello niente: le spente restano salvate)
export function askRoom(nome, turnOn, done) {
  if (hasRoom()) { turnOn(); save(); done?.(); return true; }
  const list = entries();
  openSheet(h('div', { class: 'stack' }, h('h2', {}, `Massimo ${MAXON} attive`), h('p', { class: 'muted' }, `Per accendere “${nome}” spegni una di queste:`),
    ...list.map(e => h('button', { class: 'pick', disabled: e.locked, onclick: () => { e.off(); turnOn(); save(); closeSheet(); done?.(); } },
      tile(e.ic, 14), h('div', {}, h('b', {}, e.nome), h('span', {}, e.locked ? 'Serve almeno una scheda attiva' : e.sub)), h('em', {}, e.locked ? '' : 'Spegni'))),
    h('button', { class: 'btn ghost block', onclick: closeSheet }, 'Annulla'), h('p', { class: 'muted small' }, 'Non cancello niente: le spente restano salvate.')));
  return false;
}
// Chi aveva già più di 2 attive: tengo le prime 2 (schede, poi circuiti, poi corsa) e spengo il resto, senza cancellare
export function trimActive() {
  const list = entries(), extra = list.slice(MAXON);
  if (!extra.length) return;
  extra.forEach(e => e.off()); save();
  setTimeout(() => toast(`Massimo ${MAXON} attive: ho spento ${extra.map(e => '“' + e.nome + '”').join(', ')}. Le trovi in Le tue schede.`, 7000), 600);
}
