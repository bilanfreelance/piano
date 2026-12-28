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

// гучність кожного семпла в перші 0,4 с, щоб сила звуку росла рівно без стрибків між шарами
const LOUD = {"A0":{"11":0.16544,"13":0.19606,"16":0.26376,"3":0.07113,"6":0.10946,"9":0.1396},"A1":{"11":0.13672,"13":0.16681,"16":0.2294,"3":0.06891,"6":0.10735,"9":0.11703},"A2":{"11":0.14209,"13":0.18927,"16":0.27477,"3":0.06862,"6":0.09551,"9":0.11682},"A3":{"11":0.08006,"13":0.1019,"16":0.14767,"3":0.02457,"6":0.04344,"9":0.05822},"A4":{"11":0.10237,"13":0.11915,"16":0.18784,"3":0.03347,"6":0.06697,"9":0.08263},"A5":{"11":0.07663,"13":0.10005,"16":0.15507,"3":0.01874,"6":0.04132,"9":0.06145},"A6":{"11":0.04414,"13":0.06408,"16":0.11906,"3":0.01221,"6":0.01892,"9":0.03221},"A7":{"11":0.03084,"13":0.04884,"16":0.11331,"3":0.00383,"6":0.01096,"9":0.02068},"C1":{"11":0.14805,"13":0.17769,"16":0.23417,"3":0.09395,"6":0.11395,"9":0.13615},"C2":{"11":0.13735,"13":0.16972,"16":0.2479,"3":0.06682,"6":0.09212,"9":0.11564},"C3":{"11":0.14297,"13":0.1737,"16":0.26363,"3":0.07106,"6":0.09433,"9":0.13151},"C4":{"11":0.18784,"13":0.2182,"16":0.25824,"3":0.06704,"6":0.10305,"9":0.13356},"C5":{"11":0.06105,"13":0.08169,"16":0.12698,"3":0.02428,"6":0.03804,"9":0.04855},"C6":{"11":0.08212,"13":0.0908,"16":0.15076,"3":0.02374,"6":0.03028,"9":0.06194},"C7":{"11":0.04906,"13":0.07974,"16":0.12493,"3":0.0099,"6":0.02266,"9":0.03269},"C8":{"11":0.02042,"13":0.02879,"16":0.05678,"3":0.0079,"6":0.01327,"9":0.01725},"Ds1":{"11":0.16001,"13":0.19032,"16":0.26725,"3":0.07736,"6":0.10741,"9":0.15242},"Ds2":{"11":0.14664,"13":0.17897,"16":0.25711,"3":0.08998,"6":0.11654,"9":0.13897},"Ds3":{"11":0.15499,"13":0.19162,"16":0.27913,"3":0.08292,"6":0.11902,"9":0.14191},"Ds4":{"11":0.11633,"13":0.13668,"16":0.21697,"3":0.05341,"6":0.07554,"9":0.10449},"Ds5":{"11":0.08202,"13":0.11295,"16":0.20516,"3":0.0379,"6":0.04782,"9":0.06311},"Ds6":{"11":0.07823,"13":0.09808,"16":0.14665,"3":0.01806,"6":0.04652,"9":0.0639},"Ds7":{"11":0.02403,"13":0.03475,"16":0.07591,"3":0.00506,"6":0.00869,"9":0.01689},"Fs1":{"11":0.15797,"13":0.19283,"16":0.26615,"3":0.08109,"6":0.11776,"9":0.15017},"Fs2":{"11":0.15781,"13":0.19456,"16":0.28327,"3":0.08147,"6":0.11043,"9":0.1396},"Fs3":{"11":0.08548,"13":0.10123,"16":0.18142,"3":0.03405,"6":0.05699,"9":0.07241},"Fs4":{"11":0.13542,"13":0.17172,"16":0.30035,"3":0.0501,"6":0.08469,"9":0.11374},"Fs5":{"11":0.11137,"13":0.14538,"16":0.23956,"3":0.04257,"6":0.06804,"9":0.08521},"Fs6":{"11":0.05861,"13":0.0748,"16":0.12942,"3":0.01794,"6":0.03037,"9":0.04442},"Fs7":{"11":0.02728,"13":0.03915,"16":0.08029,"3":0.01034,"6":0.01532,"9":0.02227}};

const UNDAMPED_FROM = 90;   // у справжнього рояля верхні струни без демпферів (приблизно від F#6)
const MAX_VOICES = 110;
const BASE = 'samples/';

// ---------- Аудіо ----------
const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });

// м'яке обмеження піків без затримки (компресор браузера додає ~6 мс)
const clipper = ctx.createWaveShaper();
clipper.curve = (() => {
  const n = 4096, c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x), k = 0.75;
    const y = a < k ? a : k + (1 - k) * Math.tanh((a - k) / (1 - k));
    c[i] = Math.sign(x) * y;
  }
  return c;
})();
const master = ctx.createGain();
master.connect(clipper).connect(ctx.destination);

// шина всіх голосів → бас → колесо модуляції → тремоло
const dry = ctx.createGain();
const bass = ctx.createBiquadFilter(); bass.type = 'lowshelf'; bass.frequency.value = 140;
const body = ctx.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 230; body.Q.value = 0.9; body.gain.value = 1.8;
const warmth = ctx.createBiquadFilter(); warmth.type = 'peaking'; warmth.frequency.value = 2600; warmth.Q.value = 0.8; warmth.gain.value = -1.5;
const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 20000; tone.Q.value = 0.5;
const trem = ctx.createGain();
const lfo = ctx.createOscillator(); lfo.frequency.value = 5;
const lfoDepth = ctx.createGain(); lfoDepth.gain.value = 0;
lfo.connect(lfoDepth).connect(trem.gain); lfo.start();
dry.connect(bass).connect(body).connect(warmth).connect(tone).connect(trem);

// окрема гучність для мелодії в режимі навчання
const songBus = ctx.createGain();
songBus.connect(dry);
const dryOut = ctx.createGain();
trem.connect(dryOut).connect(master);

// зал
const convolver = ctx.createConvolver();
const wet = ctx.createGain();
trem.connect(convolver).connect(wet).connect(master);
convolver.buffer = makeHall(3.2);

// резонанс струн: коли педаль натиснута, інші струни звучать у відповідь
const resConv = ctx.createConvolver();
const resWet = ctx.createGain(); resWet.gain.value = 0;
const resSend = ctx.createGain(); resSend.gain.value = 1;
trem.connect(resSend).connect(resConv).connect(resWet).connect(master);
resWet.connect(convolver);

function makeHall(seconds) {
  const sr = ctx.sampleRate, len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  // ранні відбиття від стін, різні для лівого і правого каналу
  const taps = [[0.011,0.5],[0.017,0.38],[0.023,0.42],[0.031,0.3],[0.039,0.33],[0.047,0.22],[0.058,0.2],[0.071,0.16]];
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const fade = t < 0.02 ? t / 0.02 : 1;
      const decay = Math.exp(-t * 2.6);
      const k = 0.5 + 0.45 * Math.exp(-t * 2.0);  // з часом відлуння темнішає
      lp = lp * (1 - k) + (Math.random() * 2 - 1) * k;
      d[i] = lp * decay * fade * 0.5;
    }
    taps.forEach(([t, a]) => { const i = Math.floor((t + (c ? 0.0031 : 0)) * sr); d[i] += a * (Math.random() < 0.5 ? 1 : -1); });
  }
  return buf;
}

function makeResonance(seconds) {
  // набір струн рояля, які загасають: кожна відгукується на свою частоту
  const sr = ctx.sampleRate, len = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, len, sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let n = 21; n <= 108; n++) {
      const f0 = 440 * Math.pow(2, (n - 69) / 12);
      for (let h = 1; h <= 4; h++) {
        const f = f0 * h * (1 + 0.0004 * h * h);
        if (f > sr * 0.45) break;
        const amp = (1 / h) * (n < 60 ? 1 : 0.55) * (c ? 0.9 + Math.random() * 0.2 : 1);
        const tau = 0.6 + 2.6 * (108 - n) / 87;
        const k = Math.exp(-1 / (tau * sr));
        const w = 2 * Math.PI * f / sr, cw = Math.cos(w), sw = Math.sin(w);
        const ph = Math.random() * 2 * Math.PI;
        let sn = Math.sin(ph), cs = Math.cos(ph), a = amp;
        for (let i = 0; i < len; i++) {
          d[i] += a * sn;
          const ns = sn * cw + cs * sw; cs = cs * cw - sn * sw; sn = ns; a *= k;
          if (a < 1e-4) break;
        }
      }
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
let resLevel = 0.3;

// один шар на удар: змішування двох записів давало «тонкий» звук через накладання хвиль
function pickLayer(v) {
  let best = LAYERS[0];
  for (const l of LAYERS) if (Math.abs(CENTER[l] - v) < Math.abs(CENTER[best] - v)) best = l;
  return best;
}
// цільова гучність для сили удару v: плавна крива між записаними шарами
function targetLoud(root, v) {
  const lv = LOUD[fileName(root)] || {};
  const pts = LAYERS.filter(l => lv[l]).map(l => [CENTER[l], Math.log(lv[l])]);
  if (!pts.length) return null;
  if (v <= pts[0][0]) return Math.exp(pts[0][1]) * Math.pow(v / pts[0][0], 1.6);
  const last = pts[pts.length - 1];
  if (v >= last[0]) return Math.exp(last[1]) * Math.pow(v / last[0], 0.8);
  for (let i = 0; i < pts.length - 1; i++) {
    if (v >= pts[i][0] && v <= pts[i + 1][0]) {
      const f = (v - pts[i][0]) / (pts[i + 1][0] - pts[i][0]);
      return Math.exp(pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f);
    }
  }
  return Math.exp(last[1]);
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
  vc.srcs.forEach(s => { try { s.stop(t + tau * 8); } catch (e) {} });
}

function noteOn(n, vel, bus) {
  if (n < 21 || n > 108) return;
  if (ctx.state !== 'running') { showStart(true); return; }
  let v = 127 * Math.pow(Math.max(1, vel) / 127, curve);
  if (soft) v *= 0.78;
  const root = nearestRoot(n);
  const rate = Math.pow(2, (n - root) / 12);

  // повторний удар по тій самій струні: старий звук гаситься швидко, щоб два однакові записи не накладались
  for (const vc of voices) if (vc.note === n && !vc.dead) fadeVoice(vc, 0.025);

  const [buf, used] = bufferFor(pickLayer(v), root);
  if (!buf) return;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate;
  const g = ctx.createGain();
  const lv = LOUD[fileName(root)] || {};
  const tl = targetLoud(root, v);
  let amp = (tl && lv[used]) ? tl / lv[used] : Math.pow(v / CENTER[used], 1.1);
  g.gain.value = Math.min(1.6, Math.max(0.02, amp));
  src.connect(g).connect(bus === 'song' ? songBus : dry);
  const srcs = [src];
  const now = ctx.currentTime;
  src.start(now);
  const vc = { note: n, srcs, gain: g, vel: v, dead: false, t: now };
  src.onended = () => { const i = voices.indexOf(vc); if (i >= 0) voices.splice(i, 1); g.disconnect(); };
  voices.push(vc);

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
  resWet.gain.setTargetAtTime(on ? resLevel : 0, ctx.currentTime, on ? 0.15 : 0.06);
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

// колесо модуляції
let modMode = localStorage.getItem('piano.mod') || 'muffle';
let modVal = 0;
function setMod(m) {
  modVal = m;
  const t = ctx.currentTime;
  if (modMode === 'muffle') {
    // 0 = рояль як є, вгору = звук глухіший, ніби під повстю
    tone.frequency.setTargetAtTime(20000 * Math.pow(0.03, m), t, 0.03);
    lfoDepth.gain.setTargetAtTime(0, t, 0.03); trem.gain.setTargetAtTime(1, t, 0.03);
  } else {
    // тремоло: чим вище колесо, тим глибше і частіше пульсує гучність
    tone.frequency.setTargetAtTime(20000, t, 0.03);
    const depth = 0.45 * m;
    lfoDepth.gain.setTargetAtTime(depth, t, 0.03);
    trem.gain.setTargetAtTime(1 - depth, t, 0.03);
    lfo.frequency.setTargetAtTime(3 + 7 * m, t, 0.05);
  }
  const el = document.getElementById('modVal');
  if (el) el.textContent = Math.round(m * 100) + '%';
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

// ноти, які грає сама людина (клавіатура, мишка), повідомляємо режиму навчання
function userOn(n, v) { noteOn(n, v); window.dispatchEvent(new CustomEvent('piano:user', { detail: { on: true, n, v } })); }
function userOff(n) { noteOff(n); window.dispatchEvent(new CustomEvent('piano:user', { detail: { on: false, n } })); }

function onMidi(e) {
  const [st, d1, d2] = e.data;
  const cmd = st & 0xf0;
  if (cmd === 0x90 && d2 > 0) userOn(d1, d2);
  else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) userOff(d1);
  else if (cmd === 0xb0) {
    if (d1 === 64) setSustain(d2 >= 64);
    else if (d1 === 67) soft = d2 >= 64;
    else if (d1 === 1) setMod(d2 / 127);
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
// підказка руки на клавіші: 'r', 'l' або null
function keyHint(n, hand) { const el = keyEls[n]; if (!el) return; el.classList.toggle('hint-r', hand === 'r'); el.classList.toggle('hint-l', hand === 'l'); }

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
  userOn(n, velFromPointer(el, e));
});
keysEl.addEventListener('pointermove', e => {
  if (!pointerNote.has(e.pointerId)) return;
  const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.key');
  const prev = pointerNote.get(e.pointerId);
  if (!el || +el.dataset.note === prev) return;
  userOff(prev);
  const n = +el.dataset.note;
  pointerNote.set(e.pointerId, n);
  userOn(n, velFromPointer(el, e));
});
const endPointer = e => { if (pointerNote.has(e.pointerId)) { userOff(pointerNote.get(e.pointerId)); pointerNote.delete(e.pointerId); } };
keysEl.addEventListener('pointerup', endPointer);
keysEl.addEventListener('pointercancel', endPointer);

// клавіатура ноутбука (працює за фізичними клавішами, тож розкладка не важлива)
const KMAP = { KeyA:0, KeyW:1, KeyS:2, KeyE:3, KeyD:4, KeyF:5, KeyT:6, KeyG:7, KeyY:8, KeyH:9, KeyU:10, KeyJ:11,
               KeyK:12, KeyO:13, KeyL:14, KeyP:15, Semicolon:16, Quote:17 };
let octave = 60;
const kbHeld = {};
window.addEventListener('keydown', e => {
  if (e.target.matches('input[type=text], textarea')) return;
  if (e.target.matches('input, select') && e.code !== 'Space') return;
  if (e.repeat) { if (e.code === 'Space' || KMAP[e.code] !== undefined) e.preventDefault(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'Space') { e.preventDefault(); unlock(); setSustain(true); return; }
  if (e.code === 'KeyZ') { octave = Math.max(24, octave - 12); return; }
  if (e.code === 'KeyX') { octave = Math.min(96, octave + 12); return; }
  if (KMAP[e.code] !== undefined) {
    e.preventDefault(); unlock();
    const n = octave + KMAP[e.code];
    kbHeld[e.code] = n;
    userOn(n, e.shiftKey ? 115 : 88);
  }
});
window.addEventListener('keyup', e => {
  if (e.code === 'Space') { setSustain(false); return; }
  if (kbHeld[e.code] !== undefined) { userOff(kbHeld[e.code]); delete kbHeld[e.code]; }
});
window.addEventListener('blur', () => { Object.keys(kbHeld).forEach(c => { noteOff(kbHeld[c]); delete kbHeld[c]; }); });

// ---------- Інтерфейс ----------
const vol = document.getElementById('vol');
const rev = document.getElementById('rev');
const applyVol = () => master.gain.setTargetAtTime(Math.pow(vol.value / 100, 2) * 1.25, ctx.currentTime, 0.02);
const applyRev = () => { const r = rev.value / 100; wet.gain.setTargetAtTime(r * 0.9, ctx.currentTime, 0.02); dryOut.gain.setTargetAtTime(1 - r * 0.25, ctx.currentTime, 0.02); };
const restore = (el, key) => { const v = localStorage.getItem(key); if (v !== null) el.value = v; el.addEventListener('input', () => localStorage.setItem(key, el.value)); };
restore(vol, 'piano.vol'); restore(rev, 'piano.rev');
vol.addEventListener('input', applyVol); rev.addEventListener('input', applyRev);
applyVol(); applyRev();

const bassEl = document.getElementById('bass');
restore(bassEl, 'piano.bass');
const applyBass = () => bass.gain.setTargetAtTime(bassEl.value / 10, ctx.currentTime, 0.02);
bassEl.addEventListener('input', applyBass); applyBass();

const resEl = document.getElementById('res');
restore(resEl, 'piano.res');
const applyRes = () => { resLevel = resEl.value / 100 * 0.6; if (sustain) resWet.gain.setTargetAtTime(resLevel, ctx.currentTime, 0.05); };
resEl.addEventListener('input', applyRes); applyRes();

const modSel = document.getElementById('modMode');
modSel.value = modMode;
modSel.addEventListener('change', () => { modMode = modSel.value; localStorage.setItem('piano.mod', modMode); setMod(modVal); });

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
window.Piano = { ctx, setSongVolume: v => songBus.gain.setTargetAtTime(v, ctx.currentTime, 0.03), noteOn, noteOff, allOff, setSustain, keyVisual, keyHint, keyEls, noteLabel, isReady: () => readyForPlay, unlock };
initMidi();
loadAll();
setTimeout(() => { resConv.buffer = makeResonance(3.5); }, 400);
})();
