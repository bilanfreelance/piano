(() => {
'use strict';

// ---------- Налаштування семплів ----------
// Salamander Grand Piano V3: ноти записані через малу терцію від A0 (MIDI 21) до C8 (108)
const ROOTS = [];
for (let m = 21; m <= 108; m += 3) ROOTS.push(m);
const NAMES = ['C','Cs','D','Ds','E','F','Fs','G','Gs','A','As','B'];
const LABELS = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const fileName = m => NAMES[m % 12] + (Math.floor(m / 12) - 1);
const noteLabel = m => LABELS[m % 12] + (Math.floor(m / 12) - 1);

// Шари сили удару і діапазони швидкостей із sfz-розкладки
const LAYER_RANGE = { 3:[35,36], 6:[47,50], 9:[65,72], 11:[81,88], 13:[97,104], 16:[121,127] };
const QUALITY = localStorage.getItem('piano.quality') || 'full';
const LAYERS = QUALITY === 'lite' ? [3, 9, 16] : [3, 6, 9, 11, 13, 16];
const CENTER = Object.fromEntries(LAYERS.map(l => [l, (LAYER_RANGE[l][0] + LAYER_RANGE[l][1]) / 2]));

const UNDAMPED_FROM = 90;   // у справжнього рояля верхні струни без демпферів (приблизно від F#6)
const MAX_VOICES = 110;
const BASE = 'samples/';

// ---------- Аудіо ----------
const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
const master = ctx.createGain();
const limiter = ctx.createDynamicsCompressor();
limiter.threshold.value = -6; limiter.knee.value = 6; limiter.ratio.value = 12;
limiter.attack.value = 0.002; limiter.release.value = 0.2;
master.connect(limiter).connect(ctx.destination);

const dry = ctx.createGain();      // сюди йдуть усі голоси
const dryOut = ctx.createGain();
dry.connect(dryOut).connect(master);
const convolver = ctx.createConvolver();
const wet = ctx.createGain();
dry.connect(convolver).connect(wet).connect(master);
convolver.buffer = makeHall(2.6);

function makeHall(seconds) {
  const sr = ctx.sampleRate, len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const pre = t < 0.012 ? 0 : 1;              // невелика затримка перед відлунням
      const decay = Math.exp(-t * 3.1);
      const k = 0.55 + 0.4 * Math.exp(-t * 2.2); // з часом звук темнішає
      lp = lp * (1 - k) + (Math.random() * 2 - 1) * k;
      d[i] = lp * decay * pre * 0.6;
    }
  }
  return buf;
}

// ---------- Буфери ----------
const buffers = {};          // buffers[layer][root] = AudioBuffer
LAYERS.forEach(l => buffers[l] = {});
const relBuf = {};           // шум відпускання клавіші, rel1 = A0
const pedalBuf = {};

async function loadOne(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ' ' + r.status);
  const ab = await r.arrayBuffer();
  return await ctx.decodeAudioData(ab);
}

let loaded = 0, total = 0, readyForPlay = false;
async function loadAll() {
  const jobs = [];
  // спочатку середній шар, щоб можна було грати майже одразу
  const order = [...LAYERS].sort((a, b) => Math.abs(a - 9) - Math.abs(b - 9));
  order.forEach((l, i) => {
    ROOTS.forEach(root => jobs.push({ pri: i, url: `${BASE}${fileName(root)}v${l}.ogg`, put: b => buffers[l][root] = b }));
    if (i === 0) {
      for (let n = 1; n <= 88; n++) jobs.push({ pri: 0.5, url: `${BASE}rel${n}.ogg`, put: b => relBuf[n + 20] = b });
      ['pedalD1','pedalD2','pedalU1','pedalU2'].forEach(p => jobs.push({ pri: 0.5, url: `${BASE}${p}.ogg`, put: b => pedalBuf[p] = b }));
    }
  });
  jobs.sort((a, b) => a.pri - b.pri);
  total = jobs.length;
  let idx = 0;
  const firstLayerCount = ROOTS.length;
  async function worker() {
    while (idx < jobs.length) {
      const j = jobs[idx++];
      try { j.put(await loadOne(j.url)); } catch (e) { console.warn(e); }
      loaded++;
      if (!readyForPlay && Object.keys(buffers[order[0]]).length >= firstLayerCount) { readyForPlay = true; }
      updateLoad();
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  updateLoad(true);
}

// ---------- Голоси ----------
const voices = [];               // усі голоси, що звучать
const held = new Set();          // клавіші, які зараз натиснуті
let sustain = false;
let soft = false;
let curve = 1;
let relNoise = true, pedNoise = true;

function pickLayer(v) {
  let best = null, bd = 1e9;
  for (const l of LAYERS) {
    const d = Math.abs(CENTER[l] - v);
    if (d < bd) { bd = d; best = l; }
  }
  return best;
}
function nearestRoot(n) {
  let r = ROOTS[0];
  for (const x of ROOTS) if (Math.abs(x - n) < Math.abs(r - n)) r = x;
  return r;
}
function bufferFor(layer, root) {
  if (buffers[layer][root]) return [buffers[layer][root], layer];
  // шар ще вантажиться: беремо найближчий готовий
  const alt = [...LAYERS].sort((a, b) => Math.abs(a - layer) - Math.abs(b - layer));
  for (const l of alt) if (buffers[l][root]) return [buffers[l][root], l];
  return [null, null];
}

function fadeVoice(vc, tau) {
  if (vc.dead) return;
  vc.dead = true;
  const t = ctx.currentTime;
  vc.gain.gain.cancelScheduledValues(t);
  vc.gain.gain.setValueAtTime(vc.gain.gain.value, t);
  vc.gain.gain.setTargetAtTime(0, t, tau);
  try { vc.src.stop(t + tau * 8); } catch (e) {}
}

function noteOn(n, vel) {
  if (n < 21 || n > 108) return;
  if (ctx.state !== 'running') { showStart(true); return; }
  let v = 127 * Math.pow(Math.max(1, vel) / 127, curve);
  if (soft) v *= 0.78;
  const layer = pickLayer(v);
  const root = nearestRoot(n);
  const [buf, usedLayer] = bufferFor(layer, root);
  if (!buf) return;

  // повторний удар по тій самій струні: старий звук швидко гаситься
  for (const vc of voices) if (vc.note === n && !vc.dead) fadeVoice(vc, 0.05);

  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = Math.pow(2, (n - root) / 12);
  const g = ctx.createGain();
  const amp = Math.min(1.3, Math.max(0.12, Math.pow(v / CENTER[usedLayer], 1.1)));
  g.gain.value = amp;
  src.connect(g).connect(dry);
  src.start();
  const vc = { note: n, src, gain: g, vel: v, dead: false, t: ctx.currentTime };
  src.onended = () => { const i = voices.indexOf(vc); if (i >= 0) voices.splice(i, 1); };
  voices.push(vc);

  // ліміт поліфонії: гасимо найстаріші
  let alive = voices.filter(x => !x.dead);
  while (alive.length > MAX_VOICES) { fadeVoice(alive[0], 0.03); alive = voices.filter(x => !x.dead); }

  held.add(n);
  keyVisual(n, true);
  showNote(n, vel);
}

function damp(vc) {
  if (vc.dead) return;
  if (vc.note >= UNDAMPED_FROM) return;   // ці струни дзвенять далі
  const tau = 0.06 + 0.12 * (1 - (vc.note - 21) / 87); // басові струни гасяться трохи довше
  fadeVoice(vc, tau);
}

function playRelease(n, v) {
  if (!relNoise || !relBuf[n]) return;
  const s = ctx.createBufferSource(); s.buffer = relBuf[n];
  const g = ctx.createGain(); g.gain.value = 0.02 + 0.05 * (v / 127);
  s.connect(g).connect(dry); s.start();
}

function noteOff(n) {
  if (!held.has(n)) return;
  held.delete(n);
  keyVisual(n, false);
  if (sustain) return;
  let lastVel = 64;
  for (const vc of voices) if (vc.note === n && !vc.dead) { lastVel = vc.vel; damp(vc); }
  if (n < UNDAMPED_FROM) playRelease(n, lastVel);
}

function setSustain(on) {
  if (on === sustain) return;
  sustain = on;
  document.getElementById('pedalState').textContent = on ? 'Натиснута' : 'Відпущена';
  if (pedNoise && ctx.state === 'running') {
    const name = (on ? 'pedalD' : 'pedalU') + (Math.random() < 0.5 ? 1 : 2);
    const b = pedalBuf[name];
    if (b) { const s = ctx.createBufferSource(); s.buffer = b; const g = ctx.createGain(); g.gain.value = 0.35; s.connect(g).connect(dry); s.start(); }
  }
  if (!on) {
    const released = new Set();
    for (const vc of voices) if (!vc.dead && !held.has(vc.note)) { damp(vc); released.add(vc.note); }
  }
}

function allOff() {
  held.clear();
  voices.forEach(vc => fadeVoice(vc, 0.05));
  document.querySelectorAll('.key.on').forEach(k => k.classList.remove('on'));
}

// ---------- MIDI ----------
const midiPill = document.getElementById('midiPill');
const midiText = document.getElementById('midiText');
function setPill(el, cls, text, textEl) { el.className = 'pill ' + cls; textEl.textContent = text; }

function onMidi(e) {
  const [st, d1, d2] = e.data;
  const cmd = st & 0xf0;
  if (cmd === 0x90 && d2 > 0) noteOn(d1, d2);
  else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) noteOff(d1);
  else if (cmd === 0xb0) {
    if (d1 === 64) setSustain(d2 >= 64);
    else if (d1 === 67) soft = d2 >= 64;
    else if (d1 === 120 || d1 === 123) { allOff(); }
  }
}

function initMidi() {
  if (!navigator.requestMIDIAccess) {
    setPill(midiPill, 'err', 'MIDI не підтримується: відкрий у Chrome або Edge', midiText);
    return;
  }
  navigator.requestMIDIAccess({ sysex: false }).then(access => {
    const refresh = () => {
      const names = [];
      access.inputs.forEach(inp => { inp.onmidimessage = onMidi; names.push(inp.name); });
      if (names.length) setPill(midiPill, 'ok', 'MIDI: ' + names.join(', '), midiText);
      else setPill(midiPill, 'warn', 'MIDI: під\'єднай клавіатуру', midiText);
    };
    access.onstatechange = refresh;
    refresh();
  }, () => setPill(midiPill, 'err', 'MIDI: доступ заборонено в браузері', midiText));
}

// ---------- Візуальна клавіатура ----------
const keysEl = document.getElementById('keys');
const keyEls = {};
const isBlack = n => [1,3,6,8,10].includes(n % 12);
(function buildKeys() {
  const whites = [];
  for (let n = 21; n <= 108; n++) if (!isBlack(n)) whites.push(n);
  const W = 100 / whites.length;
  let wi = 0;
  for (let n = 21; n <= 108; n++) {
    const el = document.createElement('div');
    el.dataset.note = n;
    if (isBlack(n)) {
      el.className = 'key black';
      const bw = W * 0.6;
      const shift = { 1: -0.12, 3: 0.12, 6: -0.15, 8: 0, 10: 0.15 }[n % 12];
      el.style.left = (wi * W - bw / 2 + shift * bw) + '%';
      el.style.width = bw + '%';
    } else {
      el.className = 'key white';
      if (n % 12 === 0) el.innerHTML = `<span class="lbl">${noteLabel(n)}</span>`;
      wi++;
    }
    keysEl.appendChild(el);
    keyEls[n] = el;
  }
})();
function keyVisual(n, on) { const el = keyEls[n]; if (el) el.classList.toggle('on', on); }

// мишка і дотик: сила удару залежить від того, наскільки низько натиснути клавішу
const pointerNote = new Map();
function velFromPointer(el, e) {
  const r = el.getBoundingClientRect();
  return Math.round(40 + 80 * Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
}
keysEl.addEventListener('pointerdown', e => {
  const el = e.target.closest('.key'); if (!el) return;
  unlock();
  keysEl.setPointerCapture(e.pointerId);
  const n = +el.dataset.note;
  pointerNote.set(e.pointerId, n);
  noteOn(n, velFromPointer(el, e));
});
keysEl.addEventListener('pointermove', e => {
  if (!pointerNote.has(e.pointerId)) return;
  const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.key');
  const prev = pointerNote.get(e.pointerId);
  if (!el || +el.dataset.note === prev) return;
  noteOff(prev);
  const n = +el.dataset.note;
  pointerNote.set(e.pointerId, n);
  noteOn(n, velFromPointer(el, e));
});
const endPointer = e => { if (pointerNote.has(e.pointerId)) { noteOff(pointerNote.get(e.pointerId)); pointerNote.delete(e.pointerId); } };
keysEl.addEventListener('pointerup', endPointer);
keysEl.addEventListener('pointercancel', endPointer);

// клавіатура ноутбука (працює за фізичними клавішами, тож розкладка не важлива)
const KMAP = { KeyA:0, KeyW:1, KeyS:2, KeyE:3, KeyD:4, KeyF:5, KeyT:6, KeyG:7, KeyY:8, KeyH:9, KeyU:10, KeyJ:11,
               KeyK:12, KeyO:13, KeyL:14, KeyP:15, Semicolon:16, Quote:17 };
let octave = 60;
const kbHeld = {};
window.addEventListener('keydown', e => {
  if (e.target.matches('input, select, textarea') && e.code !== 'Space') return;
  if (e.repeat) { if (e.code === 'Space' || KMAP[e.code] !== undefined) e.preventDefault(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'Space') { e.preventDefault(); unlock(); setSustain(true); return; }
  if (e.code === 'KeyZ') { octave = Math.max(24, octave - 12); return; }
  if (e.code === 'KeyX') { octave = Math.min(96, octave + 12); return; }
  if (KMAP[e.code] !== undefined) {
    e.preventDefault(); unlock();
    const n = octave + KMAP[e.code];
    kbHeld[e.code] = n;
    noteOn(n, e.shiftKey ? 115 : 88);
  }
});
window.addEventListener('keyup', e => {
  if (e.code === 'Space') { setSustain(false); return; }
  if (kbHeld[e.code] !== undefined) { noteOff(kbHeld[e.code]); delete kbHeld[e.code]; }
});
window.addEventListener('blur', () => { Object.keys(kbHeld).forEach(c => { noteOff(kbHeld[c]); delete kbHeld[c]; }); });

// ---------- Інтерфейс ----------
const vol = document.getElementById('vol');
const rev = document.getElementById('rev');
const applyVol = () => master.gain.setTargetAtTime(Math.pow(vol.value / 100, 2) * 1.6, ctx.currentTime, 0.02);
const applyRev = () => { const r = rev.value / 100; wet.gain.setTargetAtTime(r * 0.9, ctx.currentTime, 0.02); dryOut.gain.setTargetAtTime(1 - r * 0.25, ctx.currentTime, 0.02); };
const restore = (el, key) => { const v = localStorage.getItem(key); if (v !== null) el.value = v; el.addEventListener('input', () => localStorage.setItem(key, el.value)); };
restore(vol, 'piano.vol'); restore(rev, 'piano.rev');
vol.addEventListener('input', applyVol); rev.addEventListener('input', applyRev);
applyVol(); applyRev();

const curveSel = document.getElementById('curve');
restore(curveSel, 'piano.curve');
curve = +curveSel.value;
curveSel.addEventListener('change', () => { curve = +curveSel.value; });

const qSel = document.getElementById('quality');
qSel.value = QUALITY;
qSel.addEventListener('change', () => { localStorage.setItem('piano.quality', qSel.value); location.reload(); });

const relCb = document.getElementById('relNoise'), pedCb = document.getElementById('pedNoise');
const restoreCb = (el, key) => { const v = localStorage.getItem(key); if (v !== null) el.checked = v === '1'; el.addEventListener('change', () => localStorage.setItem(key, el.checked ? '1' : '0')); };
restoreCb(relCb, 'piano.rel'); restoreCb(pedCb, 'piano.ped');
relNoise = relCb.checked; pedNoise = pedCb.checked;
relCb.addEventListener('change', () => relNoise = relCb.checked);
pedCb.addEventListener('change', () => pedNoise = pedCb.checked);

const loadPill = document.getElementById('loadPill'), loadText = document.getElementById('loadText');
function updateLoad(done) {
  const pct = total ? Math.round(loaded / total * 100) : 0;
  if (done) setPill(loadPill, 'ok', 'Звук готовий', loadText);
  else if (readyForPlay) setPill(loadPill, 'warn', `Можна грати · ще вантажу шари ${pct}%`, loadText);
  else setPill(loadPill, 'warn', `Завантаження ${pct}%`, loadText);
  const small = document.getElementById('startSmall');
  if (small && !readyForPlay) small.textContent = `Вантажу семпли рояля… ${pct}%`;
  else if (small) small.textContent = 'Браузер дає грати звук тільки після натискання';
}

function showNote(n, vel) {
  document.getElementById('noteName').textContent = noteLabel(n);
  document.getElementById('velVal').textContent = vel;
}
function showLatency() {
  const ms = ((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000;
  document.getElementById('latVal').textContent = ms ? Math.round(ms) + ' мс' : '—';
}

const startEl = document.getElementById('start');
function showStart(show) { startEl.classList.toggle('hide', !show); }
function unlock() {
  if (ctx.state !== 'running') ctx.resume().then(() => { showStart(false); setTimeout(showLatency, 300); });
  else showStart(false);
}
document.getElementById('startBtn').addEventListener('click', unlock);
ctx.onstatechange = () => { if (ctx.state === 'running') showStart(false); };

document.getElementById('pedalState').textContent = 'Відпущена';
initMidi();
loadAll();
})();
