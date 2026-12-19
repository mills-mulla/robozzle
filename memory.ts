// memory.ts — Memory mode UI: a shape flashes on a grid, then the player redraws it from memory.
// Shares the page's header, level dots, board overlay and status line with the robot game.
// Levels continue past MEM_LEVELS (endless); a one-life streak run chains levels for a score.
import { MEM_LEVELS, memLevel, memShape } from './memlevels';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
type Phase = 'start' | 'memo' | 'recall' | 'result';
type Btn = [label: string, fn: () => void, cls?: string];

let lv = 0, cleared = new Set<number>(), phase: Phase = 'start', timer = 0;
let target = new Set<number>(), picks = new Set<number>(), primary: (() => void) | null = null;
// streak run: >= 0 while a run is live (the value IS the current level index)
let streak = -1, streakBest = 0;
let sound = true;
try {
  cleared = new Set(JSON.parse(localStorage.getItem('zzle-mem-cleared') || '[]'));
  lv = +(localStorage.getItem('zzle-mem-level') || 0);
  streakBest = +(localStorage.getItem('zzle-mem-streak-best') || 0);
  sound = localStorage.getItem('zzle-mem-sound') !== '0';
} catch {}
const save = () => {
  try {
    localStorage.setItem('zzle-mem-cleared', JSON.stringify([...cleared]));
    localStorage.setItem('zzle-mem-level', String(lv));
  } catch {}
};
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

// ---------- sound ----------
let AC: AudioContext | null = null;
function tone(freq: number, ms: number, type: OscillatorType = 'sine', gain = 0.06, delay = 0) {
  if (!sound) return;
  try {
    AC ??= new AudioContext();
    if (AC.state === 'suspended') void AC.resume();
    const t = AC.currentTime + delay;
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
    o.connect(g); g.connect(AC.destination);
    o.start(t); o.stop(t + ms / 1000);
  } catch {}
}
const sfx = {
  memo: () => { tone(392, 120, 'sine', 0.05); tone(523, 140, 'sine', 0.05, 0.1); },
  pick: () => tone(660, 60, 'triangle', 0.05),
  win: () => { tone(523, 140, 'sine', 0.06); tone(659, 160, 'sine', 0.06, 0.09); tone(784, 220, 'sine', 0.06, 0.18); },
  fail: () => tone(170, 320, 'sawtooth', 0.05),
  clear: () => { [523, 659, 784, 1047].forEach((f, i) => tone(f, 180, 'sine', 0.06, i * 0.12)); },
};

// ---------- rendering ----------
function render() {
  const { n } = memLevel(streak >= 0 ? streak : lv), box = $('mem');
  if (box.children.length !== n * n) {
    box.style.setProperty('--n', String(n)); box.innerHTML = '';
    for (let i = 0; i < n * n; i++) {
      const b = document.createElement('button');
      b.className = 'mc'; b.onclick = () => pick(i);
      b.setAttribute('aria-label', `Row ${((i / n) | 0) + 1}, column ${(i % n) + 1}`);
      box.append(b);
    }
  }
  [...box.children].forEach((e, i) => {
    const t = target.has(i), p = picks.has(i);
    const cls = 'mc' + (phase === 'memo' && t ? ' on' : phase === 'recall' && p ? ' pick'
      : phase === 'result' ? (t ? (p ? ' hit' : ' miss') : p ? ' wrong' : '') : '');
    if (e.className !== cls) e.className = cls;
    e.setAttribute('aria-pressed', String(phase === 'recall' && p));
    // staggered pop/reveal, cleared again when idle
    e.style.animationDelay = cls !== 'mc' ? `${((i % n) + ((i / n) | 0)) * 24}ms` : '';
  });
  box.classList.toggle('live', phase === 'recall');
}

function setPhase(p: Phase, cls = '') {
  phase = p;
  const order = ['memo', 'recall', 'result'], at = order.indexOf(p);
  document.querySelectorAll<HTMLElement>('#mphases [data-p]').forEach(e => {
    const k = order.indexOf(e.dataset.p!);
    e.className = k === at ? 'cur ' + cls : k < at ? 'past' : '';
  });
  if (p !== 'memo') { const b = $('mbar'); b.style.transition = 'none'; b.style.width = '0%'; }
}

function countdown(ms: number) {
  const b = $('mbar');
  b.style.transition = 'none'; b.style.width = '100%';
  void b.offsetWidth; // restart the transition
  b.style.transition = `width ${ms}ms linear`; b.style.width = '0%';
}

// sliding window of level dots, like the endless robot ladder
function header() {
  const { n } = memLevel(streak >= 0 ? streak : lv);
  $('title').textContent = streak >= 0
    ? `Streak · ${streak} cleared`
    : `Memory · Level ${lv + 1} · ${n}×${n}`;
  const box = $('dots'); box.innerHTML = '';
  const start = Math.max(0, lv - 7);
  for (let i = start; i < start + 15; i++) {
    const b = document.createElement('button'), c = memLevel(i);
    b.className = 'dot' + (cleared.has(i) ? ' done' : '') + (i === lv ? ' cur' : '');
    b.textContent = String(i + 1); b.title = `${c.n}×${c.n} · ${c.size} squares · ${secs(c.show)}`;
    b.onclick = () => { streak = -1; load(i); };
    box.append(b);
  }
  $<HTMLButtonElement>('prev').disabled = lv === 0;
  $<HTMLButtonElement>('skip').disabled = false; // the ladder is endless
}

const status = (html: string) => { const s = $('status'); s.innerHTML = html; s.className = ''; };

function makeButtons(host: HTMLElement, btns: Btn[]) {
  for (const [label, fn, cls] of btns) {
    const b = document.createElement('button');
    b.className = cls || ''; b.innerHTML = label; b.onclick = fn; host.append(b);
  }
}
function actions(btns: Btn[]) { const box = $('mact'); box.innerHTML = ''; makeButtons(box, btns.map(([l, f, c]) => [l, f, 'nav ' + (c || '')])); }

// Start, win and restart screens; the last button is the Enter-key action.
function overlay(head: string, sub: string, btns: Btn[]) {
  const ov = $('ov'), row = document.createElement('div');
  ov.innerHTML = `<div>${head}</div><div class="ovsub">${sub}</div>`;
  makeButtons(row, btns); row.className = 'ovrow'; ov.append(row); ov.hidden = false;
  primary = btns[btns.length - 1][1];
}

// ---------- phases ----------
function load(i: number) {
  clearTimeout(timer);
  lv = Math.max(0, i || 0); save();
  target = new Set(); picks = new Set();
  setPhase('start'); header(); render(); actions([]);
  begin();
}

function begin() {
  clearTimeout(timer); $('ov').hidden = true; primary = null;
  const c = memLevel(streak >= 0 ? streak : lv);
  target = memShape(c.n, c.size, c.twist); picks = new Set();
  setPhase('memo'); render(); countdown(c.show); actions([]);
  sfx.memo();
  status(streak >= 0 ? `Streak <b>${streak}</b> · best ${streakBest} — memorize the shape`
    : 'Memorize the shape');
  timer = window.setTimeout(() => { setPhase('recall'); render(); recallUi(); }, c.show);
}

function recallUi() {
  const { size } = memLevel(streak >= 0 ? streak : lv);
  status(`Redraw the shape · <b>${picks.size}/${size}</b> squares`);
  actions([]); primary = null;
}

function pick(i: number) {
  if (phase !== 'recall') return;
  if (picks.has(i)) return;
  picks.add(i);
  // a wrong square ends the round; the last correct square finishes it
  if (!target.has(i) || picks.size === target.size) return check();
  sfx.pick();
  render(); recallUi();
}

function check() {
  const hits = [...picks].filter(i => target.has(i)).length, ok = hits === target.size && picks.size === hits;
  setPhase('result', ok ? 'ok' : 'bad'); render();
  if (streak >= 0) { streakCheck(ok); return; }
  if (ok) {
    cleared.add(lv); save(); header(); sfx.win();
    status(`<span class="ok">✓ Perfect · all ${target.size} squares right</span>
      <span class="lg"><i class="hit"></i>correct <i class="wrong"></i>wrong <i class="miss"></i>missed</span>`);
    if (lv === MEM_LEVELS - 1) {
      sfx.clear();
      actions([['Keep climbing ›', () => load(lv + 1), 'go']]);
      primary = () => load(lv + 1);
      return;
    }
    actions([['Replay', begin], ['Next level ›', () => load(lv + 1), 'go']]);
    primary = () => load(lv + 1);
  } else {
    sfx.fail();
    status(`<span class="bad">✗ Wrong square · game over</span>
      <span class="lg"><i class="hit"></i>correct <i class="wrong"></i>wrong <i class="miss"></i>missed</span>`);
    actions([['↺ Restart', confirmRestart], ['Try again', begin, 'go']]);
    primary = begin;
  }
}

// one-life run: clear → next level immediately; slip → run over
function streakCheck(ok: boolean) {
  if (ok) {
    streak++; sfx.win();
    if (streak > streakBest) { streakBest = streak; try { localStorage.setItem('zzle-mem-streak-best', String(streakBest)); } catch {} }
    header();
    status(`<span class="ok">✓ ${streak} in a row · best ${streakBest}</span>`);
    actions([['End run', endStreak]]);
    primary = () => { streakCheckNext(); };
    timer = window.setTimeout(streakCheckNext, 1100); // auto-advance, Enter to skip ahead
  } else {
    sfx.fail();
    primary = null;
    overlay(`Run over · ${streak} cleared`, streak > 0 && streak >= streakBest ? 'New best streak!' : `Best streak: ${streakBest}`,
      [['Ladder', endStreak], ['New run', startStreak, 'go']]);
    streak = -1;
    header();
  }
}
function streakCheckNext() {
  clearTimeout(timer);
  if (streak < 0) return;
  target = new Set(); picks = new Set();
  setPhase('start'); header(); render(); actions([]);
  begin();
}
function startStreak() { streak = 0; header(); begin(); }
function endStreak() {
  clearTimeout(timer); streak = -1;
  header(); render(); actions([]);
  overlay('Memory ladder', `You are on level ${lv + 1}.`, [['Play', begin, 'go']]);
  primary = begin;
}

function confirmRestart() {
  clearTimeout(timer);
  overlay('Restart from level 1?', `This clears your ${cleared.size} cleared level${cleared.size === 1 ? '' : 's'}.`,
    [['Cancel', () => load(lv), 'alt'], ['Restart', restart]]);
}
function restart() { cleared.clear(); load(0); }

// ---------- hooks used by game.ts ----------
export const memory = {
  enter() { streak = -1; load(lv); },
  exit() {
    clearTimeout(timer); streak = -1; primary = null;
    $('ov').hidden = true; $('mact').innerHTML = '';
  },
  go(d: number) { streak = -1; load(lv + d); },
  key(e: KeyboardEvent) {
    if ((e.key === 'Enter' || e.key === ' ') && primary) { e.preventDefault(); primary(); }
  },
};

// streak + sound buttons (memory-only toolbar, index.html #mtools)
$('streak').onclick = () => { if (phase !== 'memo' && phase !== 'recall') startStreak(); };
const drawSound = () => { $('msound').textContent = sound ? 'Sound on' : 'Sound off'; };
$('msound').onclick = () => {
  sound = !sound;
  try { localStorage.setItem('zzle-mem-sound', sound ? '1' : '0'); } catch {}
  drawSound();
  if (sound) sfx.pick();
};
drawSound();
