// game.ts — UI, rendering and input. Rules live in engine.ts, levels in
// levels.ts, endless-mode levels come from pipeline.ts on demand.
import { levels } from './levels';
import { Def, Slot, Sim, newSim, step, parseProg, starKey } from './engine';
import { hints } from './hints';
import { memory } from './memory';
import { genUniqueLevel } from './pipeline';
import {
  utcDayKey, dailyIndex, emptyDaily, updateStreak, isSolved, shareText, DailyState,
} from './daily';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const cv = $<HTMLCanvasElement>('cv'), g = cv.getContext('2d')!;
const T = 40, COLS = 16, ROWS = 12;
const COL = ['#6c3df0', '#1fb8a8', '#ffb02e'], DARK = ['#5630c4', '#118a7d', '#d98f14'];
const SPEEDS = [420, 170, 45];

type Mode = 'robot' | 'endless' | 'daily' | 'memory';
let mode: Mode = 'robot';
let li = 0, prog: Slot[][] = [], sel: [number, number] = [0, 0], sim: Sim, timer = 0, speed = 1;
let solved = new Set<number>();
let fails = 0;
let history: string[] = []; // program snapshots for undo

// timer: when on, each level is clocked from load until solved; best times are kept per level
let timing = false, best: Record<number, number> = {}, t0 = 0, tEnd: number | null = null;

// ---------- endless-mode state ----------
let eIdx = 0, eDef: Def | null = null;
let eSolved = new Set<number>();
const eCache = new Map<number, Def>();          // generated levels this session
const eMeta = new Map<number, { par: number | null; winner: string }>();

// ---------- daily-challenge state ----------
let dKey = utcDayKey();                         // today, UTC — one puzzle per day
let daily: DailyState = emptyDaily();
try {
  solved = new Set(JSON.parse(localStorage.getItem('zzle-solved') || '[]'));
  li = +(localStorage.getItem('zzle-level') || 0);
  timing = localStorage.getItem('zzle-timer') === '1';
  best = JSON.parse(localStorage.getItem('zzle-times') || '{}');
  eIdx = +(localStorage.getItem('zzle-endless-idx') || 0);
  eSolved = new Set(JSON.parse(localStorage.getItem('zzle-endless-solved') || '[]'));
  const savedDaily = JSON.parse(localStorage.getItem('zzle-daily') || 'null');
  if (savedDaily && typeof savedDaily.streak === 'number') daily = { ...emptyDaily(), ...savedDaily };
  const savedMode = localStorage.getItem('zzle-mode');
  if (savedMode === 'memory' || savedMode === 'endless' || savedMode === 'daily') {
    mode = savedMode as Mode;
  }
} catch {}

const store = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} };
const fmt = (ms: number) => {
  const s = Math.floor(ms / 1000), m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
    : `${m}:${String(s % 60).padStart(2, '0')}`;
};
const elapsed = () => (tEnd ?? performance.now()) - t0;

const curDef = (): Def => (mode === 'endless' || mode === 'daily' ? eDef! : levels[li]);
const onLadder = () => mode === 'endless' || mode === 'daily'; // shared endless machinery

const icon = (a: string) =>
  a === 'u' ? '↑' : a === 'l' ? '↶' : a === 'r' ? '↷' : a[0] === 'c' ? a[1]
  : a ? `<b style="color:${COL[+a[1]]}">✚</b>` : '';

// ---------- rendering ----------
function draw() {
  g.clearRect(0, 0, cv.width, cv.height);
  const ox = Math.floor((COLS - sim.w) / 2), oy = Math.floor((ROWS - sim.h) / 2);
  g.fillStyle = '#1b1b23';
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) g.fillRect(x * T + 1, y * T + 1, T - 2, T - 2);
  sim.board.forEach((row, y) => row.forEach((c, x) => {
    if (c < 0) return;
    const px = (x + ox) * T, py = (y + oy) * T;
    g.fillStyle = COL[c]; g.beginPath(); g.roundRect(px + 1, py + 1, T - 2, T - 2, 5); g.fill();
    if (c === 1) { // hatching for teal
      g.save(); g.beginPath(); g.rect(px + 1, py + 1, T - 2, T - 2); g.clip();
      g.strokeStyle = DARK[1]; g.lineWidth = 3;
      for (let k = -T; k < T; k += 9) { g.beginPath(); g.moveTo(px + k, py + T); g.lineTo(px + k + T, py); g.stroke(); }
      g.restore();
    }
    if (sim.stars.has(starKey(x, y))) star(px + T / 2, py + T / 2);
  }));
  // robot
  g.save();
  g.translate((sim.x + ox + 0.5) * T, (sim.y + oy + 0.5) * T);
  g.rotate(sim.d * Math.PI / 2);
  g.globalAlpha = sim.status === 'fell' ? 0.35 : 1;
  g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(0, -14); g.lineTo(11, 11); g.lineTo(0, 5); g.lineTo(-11, 11); g.closePath(); g.fill(); g.stroke();
  g.restore();
}

function star(cx: number, cy: number) {
  g.fillStyle = '#fff'; g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1; g.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 5 : 12, a = -Math.PI / 2 + i * Math.PI / 5;
    g[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  g.closePath(); g.fill(); g.stroke();
}

// ---------- UI building ----------
function buildPalette() {
  const d = curDef(), pal = $('pal'), calls = $('calls');
  pal.innerHTML = calls.innerHTML = '';
  const add = (html: string, fn: () => void, cls: string, host: HTMLElement, tip = '') => {
    const b = document.createElement('button'); b.className = 'btn ' + cls; b.innerHTML = html; b.title = tip; b.onclick = fn; host.append(b);
  };
  for (const ch of 'ulr') if (d.a.includes(ch)) add(icon(ch), () => place(ch), '', pal, { u: 'Forward', l: 'Turn left', r: 'Turn right' }[ch]);
  for (const k of d.k) add('', () => cond(+k), 'k' + k, pal, 'Only run if standing on this colour');
  if (d.a.includes('p')) for (let c = 0; c < 3; c++) add(icon('p' + c), () => place('p' + c), '', pal, 'Paint this tile');
  if (d.a.includes('c')) d.f.forEach((_, f) => add(String(f), () => place('c' + f), '', calls, 'Call function ' + f));
}

function buildEditor() {
  const box = $('funcs'); box.innerHTML = '';
  prog.forEach((slots, f) => {
    const row = document.createElement('div'); row.className = 'frow';
    row.innerHTML = `<span class="lab">${f}</span>`;
    slots.forEach((s, i) => {
      const e = document.createElement('div');
      const act = sim.status === 'run' && sim.active && sim.active[0] === f && sim.active[1] === i;
      e.className = 'slot' + (s && s.c !== null ? ' k' + s.c : '') + (sel[0] === f && sel[1] === i ? ' sel' : '') + (act ? ' act' : '');
      e.innerHTML = s ? icon(s.a) : '';
      e.onclick = () => { sel = [f, i]; buildEditor(); };
      row.append(e);
    });
    box.append(row);
  });
}

function buildDots() {
  const box = $('dots'); box.innerHTML = '';
  if (mode === 'daily') {
    // the last seven days; solved dailies are marked, the viewed day is current
    const today = utcDayKey();
    for (let i = 6; i >= 0; i--) {
      const key = utcDayKey(new Date(Date.parse(today + 'T00:00:00Z') - i * 86400000));
      const b = document.createElement('button');
      b.className = 'dot' + (isSolved(daily, key) ? ' done' : '') + (key === dKey ? ' cur' : '');
      b.textContent = key.slice(8);       // day of month
      b.title = `Daily ${key}` + (isSolved(daily, key) ? ' · solved' : '');
      b.onclick = () => { if (isSolved(daily, key) || key === today) { dKey = key; loadDaily(key); } };
      box.append(b);
    }
  } else if (mode === 'endless') {
    // sliding window around the current level; the ladder is infinite
    const W = 7;
    for (let i = Math.max(0, eIdx - W); i <= eIdx + W; i++) {
      const b = document.createElement('button');
      b.className = 'dot' + (eSolved.has(i) ? ' done' : '') + (i === eIdx ? ' cur' : '');
      b.textContent = String(i + 1);
      const meta = eMeta.get(i);
      b.title = `Endless ${i + 1}` + (meta?.par != null ? ` · solvable in ${meta.par} slot${meta.par === 1 ? '' : 's'}` : '');
      b.onclick = () => loadEndless(i);
      box.append(b);
    }
  } else {
    levels.forEach((_, i) => {
      const b = document.createElement('button');
      b.className = 'dot' + (solved.has(i) ? ' done' : '') + (i === li ? ' cur' : '');
      b.textContent = String(i + 1); b.title = levels[i].name + (best[i] != null ? ` · best ${fmt(best[i])}` : ''); b.onclick = () => load(i);
      box.append(b);
    });
  }
  $<HTMLButtonElement>('prev').disabled =
    mode === 'memory' ? false : (mode === 'daily' ? true : (mode === 'endless' ? eIdx === 0 : li === 0));
  $<HTMLButtonElement>('skip').disabled = mode === 'robot' && li === levels.length - 1 || mode === 'daily';
  $('skip').style.visibility = mode === 'daily' ? 'hidden' : '';
}

// ---------- endless mode ----------
// Generation is CPU-bound and can take a few seconds on high tiers, so it runs
// behind a "building" overlay after a paint frame. Results are cached per
// index and the next level is pre-generated while the player works.
const nextFrame = () => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));

async function ensureEndless(i: number): Promise<Def> {
  if (eCache.has(i)) return eCache.get(i)!;
  const ov = $('ov');
  ov.innerHTML = `<div class="spin"></div><div class="text-base text-zinc-300">Building level ${i + 1}…</div>`;
  ov.hidden = false;
  await nextFrame(); // let the overlay paint before the main thread blocks
  const r = genUniqueLevel(i);
  eCache.set(i, r.def);
  eMeta.set(i, { par: r.solve.minSlots, winner: r.solve.winners[0] });
  ov.hidden = true;
  return r.def;
}

function saveEndlessProg() {
  if (mode === 'endless' && eDef) store('zzle-endless-prog', JSON.stringify({ i: eIdx, prog }));
  if (mode === 'daily' && eDef) store('zzle-daily-prog', JSON.stringify({ k: dKey, prog }));
}

async function loadDaily(key: string) {
  dKey = key;
  const idx = dailyIndex(key);
  eDef = await ensureEndless(idx); // shares the level cache with endless mode
  prog = eDef.f.map(n => Array(n).fill(null));
  try { // restore the program the player had on this day's puzzle
    const saved = JSON.parse(localStorage.getItem('zzle-daily-prog') || 'null');
    if (saved && saved.k === key && Array.isArray(saved.prog)) prog = saved.prog;
  } catch {}
  sel = [0, 0]; fails = 0; history = []; $('help').classList.remove('pulse');
  const meta = eMeta.get(idx), done = isSolved(daily, key);
  $('title').textContent = `Daily · ${key}`;
  $('subtitle').textContent =
    `Streak ${daily.streak} · Best ${daily.best}` + (meta?.par != null ? ` · solvable in ${meta.par} slot${meta.par === 1 ? '' : 's'}` : '')
    + (done ? ' · solved' : '');
  restartClock(); drawProgress();
  buildPalette(); buildDots(); edited();
}

async function loadEndless(i: number) {
  if (i < 0) return;
  eIdx = i;
  store('zzle-endless-idx', String(i));
  eDef = await ensureEndless(i);
  const d = eDef;
  prog = d.f.map(n => Array(n).fill(null));
  try { // restore the program the player had on this level
    const saved = JSON.parse(localStorage.getItem('zzle-endless-prog') || 'null');
    if (saved && saved.i === i && Array.isArray(saved.prog)) prog = saved.prog;
  } catch {}
  sel = [0, 0]; fails = 0; history = []; $('help').classList.remove('pulse');
  const meta = eMeta.get(i);
  $('title').textContent = `Endless ${i + 1}`;
  $('subtitle').textContent = `Tier ${Math.floor(i / 10) + 1}` + (meta?.par != null ? ` · solvable in ${meta.par} slot${meta.par === 1 ? '' : 's'}` : '');
  restartClock(); drawProgress();
  buildPalette(); buildDots(); edited();
  // pre-generate the next level while this one is being solved
  setTimeout(() => { ensureEndless(i + 1).catch(() => {}); }, 1500);
}

// ---------- timer ----------
function drawTimer() {
  const b = $('timer');
  b.classList.toggle('on', timing);
  b.textContent = timing ? `${fmt(elapsed())}` : 'Timer';
  b.title = timing ? 'Timer on — click to turn off' : 'Time each level and track your best times';
}
function drawProgress() {
  const p = $('progress');
  if (mode === 'endless') {
    p.hidden = false;
    p.innerHTML = `Solved <b class="text-zinc-200">${eSolved.size}</b> endless level${eSolved.size === 1 ? '' : 's'}`;
    return;
  }
  if (mode === 'daily') {
    p.hidden = false;
    p.innerHTML = `Current streak <b class="text-zinc-200">${daily.streak}</b> · best <b class="text-zinc-200">${daily.best}</b>`
      + (daily.last && daily.last !== dKey && daily.last !== utcDayKey() ? ` · last solved ${daily.last}` : '');
    return;
  }
  p.hidden = !timing;
  if (!timing) return;
  const timed = Object.values(best), total = timed.reduce((a, b) => a + b, 0);
  p.innerHTML = `Solved <b class="text-zinc-200">${solved.size}/${levels.length}</b> · timed <b class="text-zinc-200">${timed.length}</b> · total best <b class="text-zinc-200">${fmt(total)}</b>`
    + (best[li] != null ? ` · this level best <b class="text-zinc-200">${fmt(best[li])}</b>` : '');
}
function restartClock() { t0 = performance.now(); tEnd = null; drawTimer(); }
setInterval(() => { if (timing && tEnd === null && mode !== 'memory') drawTimer(); }, 250);

const HOWTO = `<h2>How to play</h2>
<p><b>Goal:</b> collect every ★ with the robot. If it steps off the colored path, it falls.</p>
<p><b>Build a program:</b> click a slot at the bottom, then click a command. The robot starts at function <b>0</b> and runs its slots left to right.</p>
<ul>
<li><b>↑</b> move forward &nbsp; <b>↶ ↷</b> turn left / right</li>
<li><b>0 1 2…</b> call that function, then come back. A function can call itself to repeat.</li>
<li><b>✚</b> paint the tile you stand on with that color.</li>
<li><b>Colored squares</b> are conditions: with the slot selected, click one so the command only runs when the robot stands on that color. Click again to remove it.</li>
<li><b>Ctrl+Z</b> undoes the last change to your program.</li>
</ul>
<p><b>Modes:</b> <b>Robot</b> is the 50-level campaign. <b>Endless</b> generates a new level every time — each one is checked by a solver, so it always has exactly one shortest solution, shown as "solvable in N slots". <b>Daily</b> is one shared puzzle per day (UTC), with a streak that grows for each day in a row you solve it — miss a day and it resets. <b>Memory</b> is a memory game.</p>
<p><b>Controls:</b> ▶ run/pause · › single step · ↻ restart · ✕ clear program · ×1 speed. Keys: arrows move the selection, Backspace clears a slot, Enter runs, Ctrl+Z undoes.</p>
<p><b>Timer:</b> click Timer to clock each level from when it opens until it's solved. Your best time per level is saved.</p>
<p><b>Tips:</b> tile colors can tell the robot where to turn. Painting lets a tile behave differently the second time you reach it. Stuck? Use <b>Hint</b>.</p>`;
function showModal(html: string) { $('mbody').innerHTML = html; $('modal').hidden = false; }
const closeModal = () => { $('modal').hidden = true; };

const setStatus = (t: string, cls = '') => { const s = $('status'); s.textContent = t; s.className = cls; };

// ---------- editing ----------
function pushHistory() {
  history.push(JSON.stringify(prog));
  if (history.length > 200) history.shift();
}
function undo() {
  const prev = history.pop();
  if (!prev) return;
  prog = JSON.parse(prev);
  if (mode === 'endless') saveEndlessProg();
  edited();
}

function place(a: string) {
  pushHistory();
  const [f, i] = sel;
  prog[f][i] = { c: prog[f][i]?.c ?? null, a };
  if (i + 1 < prog[f].length) sel = [f, i + 1];
  edited();
}
function cond(c: number) {
  pushHistory();
  const [f, i] = sel, s = prog[f][i] || { c: null, a: '' };
  s.c = s.c === c ? null : c;
  prog[f][i] = s.c === null && !s.a ? null : s;
  edited();
}
function clearSlot() { pushHistory(); prog[sel[0]][sel[1]] = null; edited(); }

function edited() { // any change restarts the simulation
  stop();
  if (tEnd !== null) restartClock(); // replaying a solved level starts a fresh attempt
  sim = newSim(curDef());
  $('ov').hidden = true;
  setStatus('Pick a slot, then a command. Press ▶ to run.');
  buildEditor(); draw();
  saveEndlessProg();
}

function load(i: number) {
  li = Math.max(0, Math.min(levels.length - 1, i || 0));
  const d = levels[li];
  prog = d.f.map(n => Array(n).fill(null));
  sel = [0, 0]; fails = 0; history = []; $('help').classList.remove('pulse');
  $('title').textContent = `Level ${li + 1} · ${d.name}`;
  $('subtitle').textContent = '';
  store('zzle-level', String(li));
  restartClock(); drawProgress();
  buildPalette(); buildDots(); edited();
}

// ---------- running ----------
const over = () => ['won', 'fell', 'done', 'loop'].includes(sim.status);
function stop() { clearTimeout(timer); timer = 0; $('run').textContent = '▶'; }

function advance() {
  step(sim, prog); buildEditor(); draw();
  if (over()) finish();
}
function tick() { advance(); if (!over()) timer = window.setTimeout(tick, SPEEDS[speed]); }

function finish() {
  stop();
  if (sim.status === 'won') {
    const endless = mode === 'endless', d = curDef();
    if (endless) {
      eSolved.add(eIdx);
      store('zzle-endless-solved', JSON.stringify([...eSolved]));
    } else if (mode === 'daily') {
      const first = !isSolved(daily, dKey);
      if (first) {
        daily = updateStreak(daily, dKey);
        store('zzle-daily', JSON.stringify(daily));
      }
    } else {
      solved.add(li);
      store('zzle-solved', JSON.stringify([...solved]));
    }
    let timeLine = '';
    if (timing && tEnd === null && mode !== 'daily') { // dailies don't track best times
      tEnd = performance.now();
      const t = elapsed(), prev = endless ? undefined : best[li], record = !endless && (prev == null || t < prev);
      if (record) {
        best[li] = t;
        store('zzle-times', JSON.stringify(best));
      }
      timeLine = `<div class="text-base tabular-nums">${fmt(t)}${record ? (prev == null ? '' : ' · new best!') : prev != null ? ` · best ${fmt(prev)}` : ''}</div>`;
      drawTimer(); drawProgress();
    }
    buildDots(); setStatus(`Solved in ${sim.steps} steps!`, 'ok');
    const last = !endless && li === levels.length - 1, ov = $('ov');
    const dailyLine = mode === 'daily'
      ? `<div class="text-base">Streak <b>${daily.streak}</b>${daily.streak === daily.best ? ' · best!' : ` · best ${daily.best}`}</div>`
      : '';
    ov.innerHTML = `<div>${last ? 'All levels solved!' : '★ ' + (endless ? `Endless ${eIdx + 1} complete`
      : mode === 'daily' ? `Daily ${dKey} complete` : 'Level complete')}</div>${dailyLine}${timeLine}<div class="ovrow">
      <button class="navbtn" id="again">Replay</button> ${last || mode === 'daily' ? '' : '<button class="navbtn" id="nextlvl">Next level ›</button>'}
      ${mode === 'daily' ? '<button class="navbtn" id="share">Copy result</button>' : ''}</div>`;
    ov.hidden = false;
    $('again').onclick = () => edited();
    if (mode === 'daily') {
      const btn = $('share');
      btn.onclick = () => {
        const text = shareText(dKey, sim.steps, daily.streak);
        const done = () => { btn.textContent = 'Copied!'; setTimeout(() => { btn.textContent = 'Copy result'; }, 1600); };
        if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => {});
        else {
          const ta = document.createElement('textarea');
          ta.value = text; document.body.append(ta); ta.select();
          try { document.execCommand('copy'); done(); } catch {}
          ta.remove();
        }
      };
    }
    if (!last) $('nextlvl').onclick = () => endless ? loadEndless(eIdx + 1) : load(li + 1);
  } else {
    const n = sim.stars.size;
    setStatus({ fell: 'The robot fell off the path.', done: `Program ended with ${n} star${n === 1 ? '' : 's'} left.`,
      loop: 'Too many steps — probably an infinite loop.' }[sim.status as 'fell' | 'done' | 'loop'], 'bad');
    if (++fails >= 2) { $('help').classList.add('pulse'); $('status').textContent += ' Stuck? Try Hint.'; }
  }
}

$('run').onclick = () => {
  if (!prog.length) return; // level still building (endless)
  if (timer) return stop();
  if (over()) edited();
  $('run').textContent = '❚❚'; tick();
};
$('step').onclick = () => { if (!prog.length) return; stop(); if (over()) edited(); advance(); };
$('reset').onclick = () => edited();
$('clear').onclick = () => { pushHistory(); prog = curDef().f.map(n => Array(n).fill(null)); sel = [0, 0]; edited(); };
$('speed').onclick = () => { speed = (speed + 1) % 3; $('speed').textContent = `×${speed + 1}`; };
$('prev').onclick = () => mode === 'memory' ? memory.go(-1) : onLadder() ? (mode === 'endless' ? loadEndless(eIdx - 1) : Promise.resolve()) : load(li - 1);
$('skip').onclick = () => mode === 'memory' ? memory.go(1) : mode === 'endless' ? loadEndless(eIdx + 1) : mode === 'daily' ? undefined : load(li + 1);

// ---------- modes ----------
// The robot puzzles, the endless ladder and the memory game share the header,
// level dots, board overlay and status line.
function setMode(m: Mode) {
  mode = m;
  store('zzle-mode', m);
  document.body.classList.toggle('memory', m === 'memory');
  document.querySelectorAll<HTMLElement>('#modes [data-m]').forEach(b => b.classList.toggle('cur', b.dataset.m === m));
  if (m === 'memory') { stop(); closeModal(); memory.enter(); }
  else if (m === 'endless') { memory.exit(); loadEndless(eIdx); }
  else if (m === 'daily') { memory.exit(); loadDaily(utcDayKey()); }
  else { memory.exit(); load(li); }
}
document.querySelectorAll<HTMLElement>('#modes [data-m]').forEach(b => { b.onclick = () => { if (b.dataset.m !== mode) setMode(b.dataset.m as Mode); }; });

$('timer').onclick = () => {
  timing = !timing;
  store('zzle-timer', timing ? '1' : '0');
  restartClock(); drawProgress();
};
$('howto').onclick = () => showModal(HOWTO);
$('help').onclick = () => {
  $('help').classList.remove('pulse');
  if (onLadder()) {
    const idx = mode === 'daily' ? dailyIndex(dKey) : eIdx;
    const meta = eMeta.get(idx);
    const par = meta?.par;
    showModal(`<h2>${mode === 'daily' ? `Daily ${dKey}` : `Endless ${eIdx + 1}`}</h2>
      <p>${par != null
        ? `This level is built so that exactly <b>one</b> program of ${par} slot${par === 1 ? '' : 's'} solves it. Try to find it!`
        : 'Collect every star.'}</p>
      <p class="dim">Still stuck? <button id="sol" class="ghostbtn">Show solution</button></p>`);
    $('sol').onclick = () => {
      if (meta?.winner) {
        // the winner may use a different shape than def.f — size rows to fit
        const rows = meta.winner.split(' | ').map(r => r.trim()).filter(Boolean);
        const lens = rows.map(r => r.split(' ').length);
        prog = rows.map((row, f) => {
          const slots: Slot[] = Array(Math.max(lens[f], eDef!.f[f] ?? 0)).fill(null);
          row.split(' ').forEach((t, i) => {
            const m = t.match(/^(?:([012])\?)?([ulr]|[cp][0-9])$/);
            if (m) slots[i] = { c: m[1] === undefined ? null : +m[1], a: m[2] };
          });
          return slots;
        });
        sel = [0, 0]; edited();
      }
      closeModal();
    };
    return;
  }
  showModal(`<h2>Level ${li + 1} · ${levels[li].name}</h2><p>${hints[li] ?? 'Collect every star.'}</p>
    <p class="dim">Still stuck? <button id="sol" class="ghostbtn">Show solution</button></p>`);
  $('sol').onclick = () => { prog = parseProg(levels[li].s, levels[li]); sel = [0, 0]; edited(); closeModal(); };
};
$('mclose').onclick = closeModal;
$('modal').onclick = e => { if (e.target === $('modal')) closeModal(); };

addEventListener('keydown', e => {
  if (!$('modal').hidden) { if (e.key === 'Escape') closeModal(); return; }
  if (mode === 'memory') return memory.key(e);
  if (!prog.length) return; // level still building (endless)
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { undo(); e.preventDefault(); return; }
  const [f, i] = sel;
  if (e.key === 'Backspace' || e.key === 'Delete') { clearSlot(); e.preventDefault(); }
  else if (e.key === 'Enter') $('run').click();
  else if (e.key === 'ArrowRight' && prog[f][i + 1] !== undefined) { sel = [f, i + 1]; buildEditor(); }
  else if (e.key === 'ArrowLeft' && prog[f][i - 1] !== undefined) { sel = [f, i - 1]; buildEditor(); }
  else if (e.key === 'ArrowDown' && prog[f + 1]) { sel = [f + 1, Math.min(i, prog[f + 1].length - 1)]; buildEditor(); }
  else if (e.key === 'ArrowUp' && prog[f - 1]) { sel = [f - 1, Math.min(i, prog[f - 1].length - 1)]; buildEditor(); }
});

drawProgress();
setMode(mode);
