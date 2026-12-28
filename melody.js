(() => {
'use strict';
const P = window.Piano;
if (!P) return;
const ctx = P.ctx;
const $ = id => document.getElementById(id);

// ================= Розпізнавання висоти голосу (алгоритм YIN) =================
const SR = 16000;
const WIN = 1024, HOP = 160;           // вікно 64 мс, крок 10 мс
const TMIN = Math.floor(SR / 1000), TMAX = Math.ceil(SR / 65);  // голос від ~65 до 1000 Гц

function resample(x, sr) {
  if (sr === SR) return x;
  const ratio = sr / SR, len = Math.floor(x.length / ratio), out = new Float32Array(len);
  const half = Math.max(1, Math.round(ratio / 2));
  for (let i = 0; i < len; i++) {
    const c = Math.floor(i * ratio);
    let s = 0, k = 0;
    for (let j = c - half; j <= c + half; j++) if (j >= 0 && j < x.length) { s += x[j]; k++; }
    out[i] = s / k;
  }
  return out;
}

const dBuf = new Float32Array(TMAX + 2);
function yin(x, off) {
  const W = WIN - TMAX;
  dBuf[0] = 1;
  let run = 0;
  for (let tau = 1; tau <= TMAX; tau++) {
    let s = 0;
    for (let j = 0; j < W; j++) { const d = x[off + j] - x[off + j + tau]; s += d * d; }
    run += s;
    dBuf[tau] = run > 0 ? s * tau / run : 1;
  }
  let tau = -1;
  for (let t = TMIN; t < TMAX; t++) {
    if (dBuf[t] < 0.15) { while (t + 1 < TMAX && dBuf[t + 1] < dBuf[t]) t++; tau = t; break; }
  }
  if (tau < 0) {               // немає чіткого тону: беремо найглибший мінімум, якщо він достатньо чистий
    let best = TMIN;
    for (let t = TMIN; t < TMAX; t++) if (dBuf[t] < dBuf[best]) best = t;
    if (dBuf[best] > 0.3) return [0, 0];
    tau = best;
  }
  const a = dBuf[tau - 1], b = dBuf[tau], c = dBuf[tau + 1];
  const den = a - 2 * b + c;
  const shift = den !== 0 ? 0.5 * (a - c) / den : 0;
  return [SR / (tau + Math.max(-1, Math.min(1, shift))), 1 - b];
}

const median = arr => { const s = [...arr].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const sleep0 = () => new Promise(r => setTimeout(r, 0));

async function analyze(samples, sr, onProgress) {
  const x = resample(samples, sr);
  const frames = Math.max(0, Math.floor((x.length - WIN) / HOP));
  const f0 = new Float32Array(frames), rms = new Float32Array(frames), rmsS = new Float32Array(frames), rmsD = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const off = i * HOP;
    let s = 0;
    for (let j = 0; j < WIN; j++) s += x[off + j] * x[off + j];
    rms[i] = Math.sqrt(s / WIN);
    let q = 0, qd = 0; const o2 = off + (WIN >> 1) - 128;
    for (let j = 0; j < 256; j++) { const y = x[o2 + j], dy = y - x[o2 + j - 1]; q += y * y; qd += dy * dy; }
    rmsS[i] = Math.sqrt(q / 256);
    rmsD[i] = Math.sqrt(qd / 256);   // яскрава частина звуку: на приголосній «л» вона провалюється сильніше
  }
  const loud = [...rms].sort((a, b) => a - b)[Math.floor(frames * 0.95)] || 0;
  const gate = Math.max(0.004, loud * 0.12);
  for (let i = 0; i < frames; i++) {
    if (rms[i] >= gate) {
      const [f, conf] = yin(x, i * HOP);
      if (f > 65 && f < 1100 && conf > 0.6) f0[i] = f;
    }
    if (i % 300 === 0) { onProgress && onProgress(i / frames); await sleep0(); }
  }

  // висота в півтонах, згладжена медіаною
  const mf = new Float32Array(frames);
  for (let i = 0; i < frames; i++) mf[i] = f0[i] ? 69 + 12 * Math.log2(f0[i] / 440) : 0;
  const sm = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    if (!mf[i]) continue;
    const w = [];
    for (let j = i - 4; j <= i + 4; j++) if (j >= 0 && j < frames && mf[j]) w.push(mf[j]);
    sm[i] = median(w);
  }
  // октавні стрибки (типова помилка розпізнавання): притягуємо до сусідів
  for (let i = 1; i < frames - 1; i++) {
    if (!sm[i]) continue;
    const ref = sm[i - 1] || sm[i + 1];
    if (ref && Math.abs(sm[i] - ref - 12) < 1) sm[i] -= 12;
    else if (ref && Math.abs(sm[i] - ref + 12) < 1) sm[i] += 12;
  }

  // якщо голос загалом трохи вище чи нижче строю, зсуваємо все разом
  let cs = 0, cc = 0;
  for (let i = 0; i < frames; i++) if (sm[i]) { const d = (sm[i] - Math.round(sm[i])) * 2 * Math.PI; cs += Math.sin(d); cc += Math.cos(d); }
  const tune = Math.atan2(cs, cc) / (2 * Math.PI);
  for (let i = 0; i < frames; i++) if (sm[i]) sm[i] -= tune;

  // ділимо на ноти: нова нота, коли висота стабільно змінилась або почався новий склад
  const hopS = HOP / SR;
  const segs = [];
  let cur = null, gap = 0, dev = 0;
  const pitchOf = fr => {           // висота за серединою ноти, без ковзань на початку і в кінці
    const a = Math.floor(fr.length * 0.25), b = Math.max(a + 1, Math.ceil(fr.length * 0.85));
    return median(fr.slice(a, b));
  };
  const close = () => { if (cur) segs.push(cur); cur = null; dev = 0; };
  for (let i = 0; i < frames; i++) {
    const v = sm[i];
    if (!v) { if (cur && ++gap > 6) close(); continue; }
    let onset = false;
    if (cur && cur.frames.length > 8) {
      let mn = 1e9;
      for (let j = Math.max(0, i - 8); j < i; j++) mn = Math.min(mn, rms[j]);
      onset = rms[i] > mn * 2.5 && mn < cur.peak * 0.35 && rms[i] > gate * 2;
    }
    if (cur) {
      const ref = median(cur.frames.slice(-15));
      if (Math.abs(v - ref) > 0.55) dev++; else dev = 0;
      if (dev >= 5 || onset) {            // відхилення тримається ~50 мс: це вже інша нота
        const back = onset ? 0 : dev - 1;
        const moved = cur.frames.splice(cur.frames.length - back, back);
        cur.end -= back;
        close();
        cur = { start: i - back, end: i - 1, frames: moved, peak: 0 };
      }
    }
    if (!cur) cur = { start: i, end: i, frames: [], peak: 0 };
    gap = 0;
    cur.frames.push(v); cur.end = i; cur.peak = Math.max(cur.peak, rms[i]);
  }
  close();
  // кожен склад «ла» окремо: шукаємо провали гучності між вершинами складів
  const env = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0, k = 0;
    for (let j = i - 1; j <= i + 1; j++) if (j >= 0 && j < frames) { sum += rmsD[j] + 0.5 * rmsS[j]; k++; }
    env[i] = sum / k;
  }
  const split = [];
  for (const sg of segs) {
    const cuts = [];
    // вершини складів
    const peaks = [];
    for (let i = sg.start + 1; i < sg.end; i++) if (env[i] >= env[i - 1] && env[i] > env[i + 1]) peaks.push(i);
    // залишаємо вершини, між якими справжній провал, і не ближче 110 мс
    let last = peaks.length ? peaks[0] : -1;
    for (let p = 1; p < peaks.length; p++) {
      const cand = peaks[p];
      let vi = last, vv = 1e9;
      for (let i = last; i <= cand; i++) if (env[i] < vv) { vv = env[i]; vi = i; }
      const lo = Math.min(env[last], env[cand]);
      if (cand - last >= 11 && vv < lo * 0.78) { cuts.push(vi); last = cand; }
      else if (env[cand] > env[last]) last = cand;
    }
    let st = sg.start;
    for (const c of [...cuts, sg.end + 1]) {
      const fr = sm.slice(st, c).filter(Boolean);
      let pk = 0; for (let i = st; i < c; i++) pk = Math.max(pk, rmsS[i]);
      if (fr.length) split.push({ start: st, end: c - 1, frames: fr, peak: pk, cut: c <= sg.end });
      st = c;
    }
  }
  let notes = split.filter(sg => sg.frames.length).map(sg => ({
    n: Math.round(pitchOf(sg.frames)), t: sg.start * hopS, d: (sg.end - sg.start + 1) * hopS, e: sg.peak, cut: !!sg.cut
  }));
  // коротенькі шматочки (ковзання голосу, приголосні) приклеюємо до сусідньої ноти
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (n.d >= 0.11) continue;
      const p = notes[i - 1], q = notes[i + 1];
      const pg = p ? n.t - (p.t + p.d) : 9, qg = q ? q.t - (n.t + n.d) : 9;
      if (p && pg < 0.06 && (pg <= qg || !q)) { p.d = n.t + n.d - p.t; notes.splice(i--, 1); }
      else if (q && qg < 0.06) { q.d = q.t + q.d - n.t; q.t = n.t; notes.splice(i--, 1); }
      else if (n.d < 0.08) notes.splice(i--, 1);
    }
  }
  // сусідні однакові ноти без паузи і без нового складу зливаємо
  for (let i = notes.length - 2; i >= 0; i--) {
    const a = notes[i], b = notes[i + 1];
    if (a.n === b.n && !a.cut && b.t - (a.t + a.d) < 0.03) { a.d = b.t + b.d - a.t; a.cut = b.cut; notes.splice(i + 1, 1); }
  }
  const maxE = Math.max(...notes.map(n => n.e), 1e-6);
  notes.forEach(n => { n.v = Math.round(68 + 30 * Math.sqrt(n.e / maxE)); delete n.e; delete n.cut; });
  if (notes.length) { const t0 = notes[0].t; notes.forEach(n => n.t = +(n.t - t0).toFixed(3)); }
  onProgress && onProgress(1);
  return notes;
}

// ================= Ритм, тональність, акорди =================
function estimateGrid(notes) {
  const ioi = [];
  for (let i = 1; i < notes.length; i++) { const d = notes[i].t - notes[i - 1].t; if (d > 0.09) ioi.push(d); }
  // найчастіший проміжок між нотами вважаємо чвертю, повертаємо восьму
  let g = (ioi.length ? median(ioi) : 0.5) / 2;
  while (g > 0.45) g /= 2;
  while (g < 0.12) g *= 2;
  return g;
}

function quantize(notes, g) {
  const out = notes.map(n => {
    const t = Math.round(n.t / (g / 2)) * (g / 2);
    const d = Math.max(g / 2, Math.round(n.d / (g / 2)) * (g / 2));
    return { ...n, t, d };
  });
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i + 1].t <= out[i].t) out[i + 1].t = out[i].t + g / 2;
    if (out[i].t + out[i].d > out[i + 1].t) out[i].d = Math.max(g / 2, out[i + 1].t - out[i].t);
  }
  return out;
}

const MAJ = [6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88];
const MIN = [6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
function detectKey(notes) {
  const h = new Array(12).fill(0);
  notes.forEach(n => h[n.n % 12] += n.d);
  const corr = (p, k) => {
    const pm = p.reduce((a, b) => a + b) / 12, hm = h.reduce((a, b) => a + b) / 12;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < 12; i++) { const a = h[(i + k) % 12] - hm, b = p[i] - pm; num += a * b; da += a * a; db += b * b; }
    return num / Math.sqrt(da * db || 1);
  };
  let best = { tonic: 0, minor: false, s: -2 };
  for (let k = 0; k < 12; k++) {
    const a = corr(MAJ, k), b = corr(MIN, k);
    if (a > best.s) best = { tonic: k, minor: false, s: a };
    if (b > best.s) best = { tonic: k, minor: true, s: b };
  }
  return best;
}
const PC = ['до','до♯','ре','мі♭','мі','фа','фа♯','соль','ля♭','ля','сі♭','сі'];
const keyName = k => `${PC[k.tonic]} ${k.minor ? 'мінор' : 'мажор'}`;

function chordsFor(notes, key, barLen) {
  // ступені тональності: [зсув від тоніки, мажорний акорд?, вага]
  const deg = key.minor
    ? [[0,false,1.2],[5,false,1],[7,true,1.1],[8,true,0.9],[3,true,0.9],[10,true,0.8]]
    : [[0,true,1.2],[5,true,1.1],[7,true,1.1],[9,false,0.9],[2,false,0.8],[4,false,0.7]];
  const end = notes.length ? Math.max(...notes.map(n => n.t + n.d)) : 0;
  const bars = Math.max(1, Math.ceil(end / barLen - 0.05));
  const res = [];
  let prev = null;
  for (let b = 0; b < bars; b++) {
    const s = b * barLen, e = s + barLen;
    let best = null, bs = -1e9;
    for (const [off, maj, w] of deg) {
      const root = (key.tonic + off) % 12;
      const tones = [root, (root + (maj ? 4 : 3)) % 12, (root + 7) % 12];
      let sc = 0;
      for (const n of notes) {
        const ov = Math.min(e, n.t + n.d) - Math.max(s, n.t);
        if (ov <= 0) continue;
        const strong = Math.abs(n.t - s) < 0.02 ? 1.5 : 1;
        sc += ov * strong * (tones.includes(n.n % 12) ? 1 : -0.6);
      }
      sc += barLen * 0.15 * w;
      if (b === 0 && off === 0) sc += barLen * 0.3;
      if (b === bars - 1 && off === 0) sc += barLen * 0.3;
      if (prev && prev.root === root) sc -= barLen * 0.05;
      if (sc > bs) { bs = sc; best = { root, maj, t: s, d: barLen }; }
    }
    res.push(best); prev = best;
  }
  return res;
}

const CH = ['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'];
const chordName = c => CH[c.root] + (c.maj ? '' : 'm');

// ================= Збирання партитури =================
function build(m) {
  let notes = m.notes.map(n => ({ ...n }));
  if (!notes.length) return { events: [], len: 0, notes: [], chords: [] };
  const g = m.grid || estimateGrid(notes);
  if (m.quant) notes = quantize(notes, g);
  const med = median(notes.map(n => n.n));
  const shift = 12 * (m.octave === 'auto' ? Math.max(0, Math.round((67 - med) / 12)) : +m.octave);
  notes.forEach(n => n.n = Math.min(108, Math.max(21, n.n + shift)));
  // легато: нота звучить до наступної, як грає піаніст, а не обривається
  if (m.legato !== false) for (let i = 0; i < notes.length - 1; i++) {
    const gapN = notes[i + 1].t - (notes[i].t + notes[i].d);
    if (gapN > 0 && gapN < 0.5) notes[i].d = notes[i + 1].t - notes[i].t;
  }
  const key = detectKey(notes);
  const barLen = g * 8;
  const chords = m.chords ? chordsFor(notes, key, barLen) : [];
  const sp = 100 / (m.speed || 100);
  const ev = [];
  notes.forEach(n => { ev.push({ t: n.t * sp, on: true, n: n.n, v: n.v, mel: true }); ev.push({ t: (n.t + n.d) * sp - 0.005, on: false, n: n.n }); });
  // супровід ламаним акордом, як у ноктюрнах: бас, квінта, терція вгорі
  chords.forEach(c => {
    let R = 36 + c.root; if (R > 45) R -= 12;
    const third = c.maj ? 4 : 3;
    const pat = [R, R + 7, R + 12 + third, R + 19, R + 24, R + 19, R + 12 + third, R + 7];
    const step = barLen / pat.length;
    pat.forEach((n, i) => {
      const t = c.t + i * step;
      ev.push({ t: t * sp, on: true, n, v: i === 0 ? 62 : 48 });
      ev.push({ t: (c.t + barLen) * sp - 0.03, on: false, n });
    });
    ev.push({ t: c.t * sp + 0.01, ped: true });
    ev.push({ t: (c.t + barLen) * sp - 0.02, ped: false });
  });
  ev.sort((a, b) => a.t - b.t || (a.on === false ? -1 : 1));
  const len = Math.max(...ev.map(e => e.t)) + 0.5;
  return { events: ev, len, notes, chords, key, grid: g, sp, bpm: Math.round(60 / (g * 2) * (m.speed || 100) / 100) };
}

// ================= Програвання =================
let play = null;
function stop() {
  if (!play) return;
  clearInterval(play.timer);
  play.held.forEach(n => P.noteOff(n));
  P.setSustain(false);
  const cb = play.onEnd; play = null;
  cb && cb();
  drawRoll();
}
function start(score, onEnd) {
  stop();
  P.unlock();
  if (ctx.state !== 'running') { setTimeout(() => start(score, onEnd), 150); return; }
  const t0 = performance.now() + 60;
  let i = 0;
  const held = new Set();
  play = { score, t0, held, onEnd, timer: 0 };
  play.timer = setInterval(() => {
    const now = (performance.now() - t0) / 1000;
    while (i < score.events.length && score.events[i].t <= now) {
      const e = score.events[i++];
      if (e.ped !== undefined) P.setSustain(e.ped);
      else if (e.on) { P.noteOn(e.n, e.v); held.add(e.n); }
      else { P.noteOff(e.n); held.delete(e.n); }
    }
    drawRoll(now);
    if (now > score.len) stop();
  }, 4);
}

// ================= MIDI-файл для FL Studio =================
function toMidi(score, name) {
  const tpq = 480, quarter = score.grid * 2 * score.sp;
  const tick = t => Math.max(0, Math.round(t / quarter * tpq));
  const vlq = n => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
  const evs = [];
  score.events.forEach(e => {
    if (e.ped !== undefined) evs.push([tick(e.t), [0xb0, 64, e.ped ? 127 : 0]]);
    else evs.push([tick(e.t), e.on ? [0x90, e.n, e.v] : [0x80, e.n, 0]]);
  });
  evs.sort((a, b) => a[0] - b[0]);
  const tempo = Math.round(quarter * 1e6);
  const nm = [...new TextEncoder().encode(name)].slice(0, 100);
  let data = [0, 0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255,
              0, 0xff, 0x03, ...vlq(nm.length), ...nm, 0, 0xc0, 0];
  let last = 0;
  evs.forEach(([t, m]) => { data.push(...vlq(t - last), ...m); last = t; });
  data.push(0, 0xff, 0x2f, 0);
  const len = data.length;
  const bytes = [0x4d,0x54,0x68,0x64,0,0,0,6,0,0,0,1,(tpq>>8)&255,tpq&255,
                 0x4d,0x54,0x72,0x6b,(len>>>24)&255,(len>>16)&255,(len>>8)&255,len&255,...data];
  const blob = new Blob([new Uint8Array(bytes)], { type: 'audio/midi' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (name || 'melody').replace(/[\\/:*?"<>|]+/g, '_') + '.mid';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ================= Збереження =================
const STORE = 'piano.melodies';
const loadList = () => { try { return JSON.parse(localStorage.getItem(STORE)) || []; } catch (e) { return []; } };
const saveList = l => localStorage.setItem(STORE, JSON.stringify(l));
let builtin = [];
fetch('melodies.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : []).then(l => { builtin = l || []; renderList(); }).catch(() => {});

// ================= Інтерфейс =================
let current = null;          // мелодія в редакторі
let voiceUrl = null, voiceExt = '.webm';
const recBtn = $('recBtn'), recPanel = $('recPanel'), result = $('result');
const roll = $('roll'), rctx = roll.getContext('2d');

function settingsFromUI() {
  return { octave: $('melOct').value, quant: $('melQuant').checked, chords: $('melChords').checked, speed: +$('melSpeed').value };
}
function applyToUI(m) {
  $('melOct').value = m.octave ?? 'auto';
  $('melQuant').checked = m.quant ?? false;
  $('melChords').checked = m.chords ?? false;
  $('melSpeed').value = m.speed ?? 100;
  $('melSpeedVal').textContent = ($('melSpeed').value) + '%';
  $('melName').value = m.name || '';
}
function refresh() {
  if (!current) return;
  Object.assign(current, settingsFromUI());
  current.score = build(current);
  const s = current.score;
  $('melInfo').textContent = s.notes.length
    ? `${s.notes.length} нот · ${keyName(s.key)} · ${s.bpm} уд/хв` + (s.chords.length ? ' · ' + s.chords.map(chordName).join(' ') : '')
    : 'Нот не знайшов. Спробуй співати голосніше і чіткіше, на «да» чи «ла».';
  drawRoll();
}

function drawRoll(now) {
  const dpr = window.devicePixelRatio || 1;
  const w = roll.clientWidth, h = roll.clientHeight;
  if (roll.width !== w * dpr) { roll.width = w * dpr; roll.height = h * dpr; }
  rctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  rctx.clearRect(0, 0, w, h);
  if (!current || !current.score || !current.score.notes.length) return;
  const s = current.score, sp = 100 / (current.speed || 100);
  const all = s.events.filter(e => e.on);
  const lo = Math.min(...all.map(e => e.n)) - 2, hi = Math.max(...all.map(e => e.n)) + 2;
  const X = t => 8 + (t / s.len) * (w - 16), Y = n => h - 8 - ((n - lo) / (hi - lo)) * (h - 16);
  const rowH = Math.max(3, (h - 16) / (hi - lo) - 1);
  const light = document.documentElement.dataset.theme === 'light';
  const acc = light ? '#a5802f' : '#c9a86a';
  rctx.fillStyle = light ? '#3a2a140c' : '#ffffff08';
  for (let n = lo; n <= hi; n++) if ([1,3,6,8,10].includes(n % 12)) rctx.fillRect(0, Y(n) - rowH / 2, w, rowH);
  s.chords.forEach(c => {
    rctx.fillStyle = acc + '22'; rctx.fillRect(X(c.t * sp), 0, X((c.t + c.d) * sp) - X(c.t * sp) - 2, 16);
    rctx.fillStyle = acc; rctx.font = '11px system-ui'; rctx.fillText(chordName(c), X(c.t * sp) + 4, 12);
  });
  const pairs = {};
  s.events.forEach(e => {
    if (e.ped !== undefined) return;
    if (e.on) pairs[e.n] = e;
    else if (pairs[e.n]) {
      const o = pairs[e.n]; delete pairs[e.n];
      rctx.fillStyle = light ? (o.mel ? '#8a6a2c' : '#cdbb98') : (o.mel ? '#efe2c4' : '#6d5d45');
      const x = X(o.t), x2 = X(e.t);
      rctx.beginPath(); rctx.roundRect ? rctx.roundRect(x, Y(o.n) - rowH / 2, Math.max(3, x2 - x - 1), rowH, 2) : rctx.rect(x, Y(o.n) - rowH / 2, Math.max(3, x2 - x - 1), rowH); rctx.fill();
    }
  });
  if (now !== undefined) { rctx.fillStyle = acc; rctx.fillRect(X(now), 0, 2, h); }
}

function openEditor(m, isNew) {
  stop();
  current = m;
  applyToUI(m);
  result.hidden = false;
  $('melSave').textContent = isNew ? 'Зберегти' : 'Зберегти зміни';
  $('melVoice').hidden = $('melVoiceDl').hidden = !(isNew && voiceUrl);
  refresh();
  result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

['melOct', 'melQuant', 'melChords'].forEach(id => $(id).addEventListener('change', () => { const was = !!play; refresh(); if (was) start(current.score, playEnded); }));
$('melSpeed').addEventListener('input', () => { $('melSpeedVal').textContent = $('melSpeed').value + '%'; refresh(); });
const playEnded = () => { $('melPlay').textContent = 'Грати'; };
$('melPlay').addEventListener('click', () => {
  if (play) { stop(); return; }
  if (!current || !current.score.notes.length) return;
  $('melPlay').textContent = 'Стоп';
  start(current.score, playEnded);
});
$('melMidi').addEventListener('click', () => current && current.score.notes.length && toMidi(current.score, $('melName').value || 'Моя мелодія'));
$('melVoice').addEventListener('click', () => { if (voiceUrl) new Audio(voiceUrl).play(); });
$('melVoiceDl').addEventListener('click', () => {
  if (!voiceUrl) return;
  const a = document.createElement('a'); a.href = voiceUrl;
  a.download = ($('melName').value || 'golos') + (voiceExt || '.webm'); a.click();
});
$('melSave').addEventListener('click', () => {
  if (!current) return;
  const list = loadList();
  const name = $('melName').value.trim() || ('Мелодія ' + (list.length + 1));
  const item = { id: current.id || Date.now().toString(36), name, date: current.date || new Date().toISOString(),
                 notes: current.notes, grid: current.score.grid, ...settingsFromUI() };
  const i = list.findIndex(x => x.id === item.id);
  if (i >= 0) list[i] = item; else list.unshift(item);
  saveList(list);
  current.id = item.id; current.name = name; current.date = item.date;
  $('melSave').textContent = 'Збережено ✓';
  setTimeout(() => $('melSave').textContent = 'Зберегти зміни', 1500);
  renderList();
  window.PianoLearn && window.PianoLearn.refreshSongs();
});
$('melClose').addEventListener('click', () => { stop(); result.hidden = true; current = null; });

function renderList() {
  const ul = $('melList');
  const mine = loadList();
  ul.innerHTML = '';
  const add = (m, own) => {
    const li = document.createElement('li');
    const d = new Date(m.date);
    li.innerHTML = `<div class="mi"><b></b><span>${m.notes.length} нот · ${isNaN(d) ? '' : d.toLocaleDateString('uk-UA')}${own ? '' : ' · від Claude'}</span></div>
      <div class="mb"><button class="btn sm" data-a="play">Грати</button><button class="btn sm ghost" data-a="edit">Відкрити</button><button class="btn sm ghost" data-a="midi">MIDI</button>${own ? '<button class="btn sm ghost danger" data-a="del">Видалити</button>' : ''}</div>`;
    li.querySelector('b').textContent = m.name;
    li.addEventListener('click', e => {
      const a = e.target.dataset && e.target.dataset.a; if (!a) return;
      if (a === 'play') { openEditor({ ...m }, false); $('melPlay').textContent = 'Стоп'; start(current.score, playEnded); }
      if (a === 'edit') openEditor({ ...m }, false);
      if (a === 'midi') toMidi(build(m), m.name);
      if (a === 'del' && confirm(`Видалити «${m.name}»?`)) { saveList(loadList().filter(x => x.id !== m.id)); if (current && current.id === m.id) { result.hidden = true; current = null; } renderList(); }
    });
    ul.appendChild(li);
  };
  mine.forEach(m => add(m, true));
  builtin.forEach(m => add(m, false));
  $('melEmpty').hidden = mine.length + builtin.length > 0;
}

// ---------- Запис з мікрофона ----------
let rec = null;
async function startRec() {
  P.unlock();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
  } catch (e) {
    alertMsg('Немає доступу до мікрофона. Дозволь мікрофон для цієї сторінки в адресному рядку браузера.');
    return;
  }
  stop();
  const mr = new MediaRecorder(stream);
  const chunks = [];
  mr.ondataavailable = e => e.data.size && chunks.push(e.data);
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser(); an.fftSize = 4096;
  src.connect(an);           // у колонки мікрофон не йде
  const buf = new Float32Array(an.fftSize);
  const t0 = performance.now();
  rec = { mr, stream, an, chunks, t0, raf: 0 };
  const tick = () => {
    an.getFloatTimeDomainData(buf);
    let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    const r = Math.sqrt(s / buf.length);
    $('recLevel').style.width = Math.min(100, r * 400) + '%';
    const sec = (performance.now() - t0) / 1000;
    $('recTime').textContent = `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
    const x = resample(buf, ctx.sampleRate);
    if (r > 0.01 && x.length >= WIN) {
      const [f, conf] = yin(x, 0);
      if (f && conf > 0.6) $('recNote').textContent = P.noteLabel(Math.round(69 + 12 * Math.log2(f / 440)));
    }
    if (sec > 120) { stopRec(); return; }
    rec.raf = requestAnimationFrame(tick);
  };
  mr.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    src.disconnect();
    const blob = new Blob(chunks, { type: mr.mimeType });
    await handleAudio(blob, true);
  };
  mr.start();
  recPanel.hidden = false;
  $('recNote').textContent = '—';
  recBtn.textContent = 'Зупинити запис';
  recBtn.classList.add('rec');
  tick();
}
function stopRec() {
  if (!rec) return;
  cancelAnimationFrame(rec.raf);
  rec.mr.stop();
  rec = null;
  recBtn.textContent = 'Наспівати мелодію';
  recBtn.classList.remove('rec');
}
recBtn.addEventListener('click', () => rec ? stopRec() : startRec());

$('fileIn').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  await handleAudio(f, true);
  e.target.value = '';
});

async function handleAudio(blob, isNew) {
  recPanel.hidden = false;
  $('recState').textContent = 'Розпізнаю ноти…';
  $('recLevel').style.width = '0%';
  try {
    const ab = await blob.arrayBuffer();
    const audio = await ctx.decodeAudioData(ab);
    const ch = audio.getChannelData(0);
    let mono = ch;
    if (audio.numberOfChannels > 1) { const c2 = audio.getChannelData(1); mono = new Float32Array(ch.length); for (let i = 0; i < ch.length; i++) mono[i] = (ch[i] + c2[i]) / 2; }
    if (voiceUrl) URL.revokeObjectURL(voiceUrl);
    voiceUrl = URL.createObjectURL(blob);
    voiceExt = blob.name ? blob.name.slice(blob.name.lastIndexOf('.')) : (/ogg/.test(blob.type) ? '.ogg' : /mp4/.test(blob.type) ? '.m4a' : '.webm');
    const notes = await analyze(mono, audio.sampleRate, p => { $('recLevel').style.width = Math.round(p * 100) + '%'; });
    recPanel.hidden = true;
    $('recState').textContent = 'Співай, я слухаю';
    openEditor({ notes, octave: 'auto', quant: false, chords: false, speed: 100, name: '' }, isNew);
  } catch (err) {
    console.error(err);
    recPanel.hidden = true;
    $('recState').textContent = 'Співай, я слухаю';
    alertMsg('Не вдалося прочитати запис. Спробуй ще раз або інший файл.');
  }
}
function alertMsg(t) { const el = $('melMsg'); el.textContent = t; el.hidden = false; setTimeout(() => el.hidden = true, 6000); }

window.addEventListener('resize', () => drawRoll());
window.addEventListener('themechange', () => drawRoll());
renderList();

// для перевірки без мікрофона
window.PianoMelody = { analyze, build, detectKey };
})();
