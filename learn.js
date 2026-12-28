(() => {
'use strict';
const P = window.Piano;
if (!P) return;
const $ = id => document.getElementById(id);

// ================= Читання MIDI-файлу =================
function parseMidi(buf) {
  const d = new DataView(buf);
  let p = 0;
  const str = n => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(d.getUint8(p + i)); p += n; return s; };
  const u32 = () => { const v = d.getUint32(p); p += 4; return v; };
  const u16 = () => { const v = d.getUint16(p); p += 2; return v; };
  if (str(4) !== 'MThd') throw new Error('Це не MIDI-файл');
  const hl = u32(); const fmt = u16(), ntr = u16(), div = u16(); p += hl - 6;
  if (div & 0x8000) throw new Error('Цей формат часу MIDI не підтримується');
  const tracks = [];
  for (let t = 0; t < ntr && p < d.byteLength - 8; t++) {
    const id = str(4), len = u32(), end = p + len;
    if (id !== 'MTrk') { p = end; continue; }
    const ev = []; let tick = 0, run = 0;
    const vlq = () => { let v = 0, b; do { b = d.getUint8(p++); v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
    while (p < end) {
      tick += vlq();
      let st = d.getUint8(p);
      if (st & 0x80) p++; else st = run;
      if (st === 0xff) {
        const type = d.getUint8(p++), l = vlq();
        if (type === 0x51) ev.push({ tick, tempo: (d.getUint8(p) << 16) | (d.getUint8(p + 1) << 8) | d.getUint8(p + 2) });
        if (type === 0x03) { let s = ''; for (let i = 0; i < l; i++) s += String.fromCharCode(d.getUint8(p + i)); ev.push({ tick, name: s }); }
        p += l;
      } else if (st === 0xf0 || st === 0xf7) { p += vlq(); }
      else {
        run = st;
        const cmd = st & 0xf0, ch = st & 15;
        const a = d.getUint8(p++), b = (cmd === 0xc0 || cmd === 0xd0) ? 0 : d.getUint8(p++);
        if (cmd === 0x90 || cmd === 0x80 || cmd === 0xb0) ev.push({ tick, cmd, ch, a, b });
      }
    }
    p = end; tracks.push(ev);
  }
  // карта темпу
  const tempos = [{ tick: 0, us: 500000 }];
  tracks.forEach(tr => tr.forEach(e => e.tempo && tempos.push({ tick: e.tick, us: e.tempo })));
  tempos.sort((a, b) => a.tick - b.tick);
  const segs = []; let acc = 0;
  for (let i = 0; i < tempos.length; i++) {
    if (i && tempos[i].tick === tempos[i - 1].tick) { segs[segs.length - 1].us = tempos[i].us; continue; }
    if (segs.length) { const s = segs[segs.length - 1]; acc += (tempos[i].tick - s.tick) * s.us / div / 1e6; }
    segs.push({ tick: tempos[i].tick, us: tempos[i].us, sec: acc });
  }
  const toSec = tick => { let s = segs[0]; for (const x of segs) { if (x.tick <= tick) s = x; else break; } return s.sec + (tick - s.tick) * s.us / div / 1e6; };

  const notes = [], pedal = [];
  tracks.forEach((tr, ti) => {
    const open = {};
    tr.forEach(e => {
      if (e.cmd === 0x90 && e.b > 0) { const k = e.ch * 128 + e.a; (open[k] = open[k] || []).push(e); }
      else if (e.cmd === 0x80 || (e.cmd === 0x90 && e.b === 0)) {
        const k = e.ch * 128 + e.a, o = open[k] && open[k].shift();
        if (o) notes.push({ n: e.a, t: toSec(o.tick), d: Math.max(0.03, toSec(e.tick) - toSec(o.tick)), v: o.b, tr: ti, ch: e.ch });
      } else if (e.cmd === 0xb0 && e.a === 64) pedal.push({ t: toSec(e.tick), on: e.b >= 64 });
    });
  });
  notes.sort((a, b) => a.t - b.t || a.n - b.n);
  pedal.sort((a, b) => a.t - b.t);
  return { notes, pedal };
}

// ================= Права і ліва рука =================
function assignHands(notes) {
  const tracks = {};
  notes.forEach(n => { const k = n.tr + ':' + n.ch; (tracks[k] = tracks[k] || []).push(n.n); });
  const keys = Object.keys(tracks);
  if (keys.length >= 2) {
    // партія з вищими нотами грається правою рукою
    const avg = k => tracks[k].reduce((a, b) => a + b, 0) / tracks[k].length;
    const sorted = keys.sort((a, b) => avg(b) - avg(a));
    const right = new Set([sorted[0]]);
    const top = avg(sorted[0]), bottom = avg(sorted[sorted.length - 1]);
    sorted.slice(1, -1).forEach(k => { if (Math.abs(avg(k) - top) < Math.abs(avg(k) - bottom)) right.add(k); });
    notes.forEach(n => n.h = right.has(n.tr + ':' + n.ch) ? 'r' : 'l');
  } else {
    // одна партія: ділимо за висотою з урахуванням сусідніх нот
    notes.forEach(n => n.h = n.n >= 60 ? 'r' : 'l');
    for (let i = 0; i < notes.length; i++) {
      const grp = notes.filter(m => Math.abs(m.t - notes[i].t) < 0.03);
      if (grp.length > 1) {
        const hi = Math.max(...grp.map(m => m.n)), lo = Math.min(...grp.map(m => m.n));
        if (hi - lo > 14) grp.forEach(m => m.h = (hi - m.n) < (m.n - lo) ? 'r' : 'l');
      }
    }
  }
  return notes;
}

// ================= Аудіо в ноти (Basic Pitch від Spotify, працює в браузері) =================
let bpLoad = null;
function loadBasicPitch() {
  if (!bpLoad) bpLoad = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'vendor/basic-pitch.js';
    s.onload = () => res(window.BasicPitchLib);
    s.onerror = () => rej(new Error('Не вдалося завантажити розпізнавач'));
    document.head.appendChild(s);
  });
  return bpLoad;
}
async function audioToNotes(file, onProgress) {
  const lib = await loadBasicPitch();
  const ab = await file.arrayBuffer();
  const tmp = await P.ctx.decodeAudioData(ab);
  const off = new OfflineAudioContext(1, Math.ceil(tmp.duration * 22050), 22050);
  const s = off.createBufferSource(); s.buffer = tmp; s.connect(off.destination); s.start();
  const mono = await off.startRendering();
  const bp = new lib.BasicPitch('vendor/basic-pitch-model/model.json');
  const frames = [], onsets = [], contours = [];
  await bp.evaluateModel(mono, (f, o, c) => { frames.push(...f); onsets.push(...o); contours.push(...c); }, p => onProgress && onProgress(p));
  const ev = lib.noteFramesToTime(lib.addPitchBendsToNoteEvents(contours, lib.outputToNotesPoly(frames, onsets, 0.3, 0.25, 8, true, null, null, true, 11)));
  const notes = ev.map(e => ({ n: e.pitchMidi, t: e.startTimeSeconds, d: e.durationSeconds, v: Math.round(40 + 80 * Math.min(1, e.amplitude)), tr: 0, ch: 0 }))
                  .filter(n => n.n >= 21 && n.n <= 108 && n.d > 0.05)
                  .sort((a, b) => a.t - b.t);
  return { notes, pedal: [] };
}

// ================= Бібліотека =================
const STORE = 'piano.learnSongs';
const mySongs = () => { try { return JSON.parse(localStorage.getItem(STORE)) || []; } catch (e) { return []; } };
const pack = notes => notes.map(n => [n.n, +n.t.toFixed(3), +n.d.toFixed(3), n.v, n.h === 'r' ? 1 : 0]);
const unpack = a => a.map(([n, t, d, v, h]) => ({ n, t, d, v, h: h ? 'r' : 'l' }));
let builtin = [];
// «Мої пісні»: твори, які я вчу, зі статусом (статус можна змінити, він зберігається в браузері)
let myList = [];
const STATUS_KEY = 'piano.myStatus';
const STATUSES = ['Вивчив повну', 'Не повна', "Погано пам'ятаю"];
const myStatus = x => { try { return (JSON.parse(localStorage.getItem(STATUS_KEY)) || {})[x.id] || x.status; } catch (e) { return x.status; } };
function setMyStatus(id, st) {
  let o = {}; try { o = JSON.parse(localStorage.getItem(STATUS_KEY)) || {}; } catch (e) {}
  o[id] = st; localStorage.setItem(STATUS_KEY, JSON.stringify(o));
}
const sel = $('lnSong');

function sungMelodies() {
  let list = [];
  try { list = JSON.parse(localStorage.getItem('piano.melodies')) || []; } catch (e) {}
  return list;
}

function fillSongs(selectValue) {
  sel.innerHTML = '';
  const og = (label) => { const g = document.createElement('optgroup'); g.label = label; sel.appendChild(g); return g; };
  const opt = (g, v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; g.appendChild(o); };
  const fltNow = $('lnFilter').value;
  if (myList.length) {
    const g = og('Мої пісні');
    myList.forEach(x => {
      const has = x.file || x.lib;
      opt(g, 'mine:' + x.id, `${x.name} · ${myStatus(x)}${has ? '' : ' · нема файлу'}`);
      if (!has) g.lastChild.disabled = true;
    });
  }
  const mine = mySongs();
  if (mine.length) { const g = og('Мої файли'); mine.forEach(s => opt(g, 'my:' + s.id, s.name)); }
  const sung = sungMelodies();
  if (sung.length) { const g = og('Наспівані мелодії'); sung.forEach(s => opt(g, 'sung:' + s.id, s.name)); }
  if (builtin.length && fltNow !== 'mine') {
    const q = ($('lnSearch').value || '').trim().toLowerCase();
    const flt = $('lnFilter').value;
    let list = builtin.filter(x => !q || (x.name + ' ' + x.title + ' ' + x.composer + ' ' + x.opus).toLowerCase().includes(q));
    if (flt === 'pop') list = list.filter(x => x.pop !== null).sort((a, b) => a.pop - b.pop);
    else if (flt.startsWith('mood:')) list = list.filter(x => x.moods.includes(flt.slice(5)));
    else if (flt.startsWith('c:')) list = list.filter(x => x.composer === flt.slice(2));
    else if (flt.startsWith('d:')) list = list.filter(x => x.difficulty === +flt.slice(2));
    const label = x => `${x.name} · ${'●'.repeat(x.difficulty)}${'○'.repeat(5 - x.difficulty)}`;
    if (flt === 'pop' || flt.startsWith('mood:')) { const g = og(`Знайдено: ${list.length}`); list.forEach(x => opt(g, 'b:' + x.file, label(x))); }
    else {
      const by = {};
      list.forEach(x => (by[x.composer] = by[x.composer] || []).push(x));
      Object.keys(by).sort((a, b) => by[b].length - by[a].length).forEach(c => {
        const g = og(`${c} (${by[c].length})`);
        by[c].sort((a, b) => a.difficulty - b.difficulty || a.name.localeCompare(b.name)).forEach(x => opt(g, 'b:' + x.file, label(x)));
      });
    }
  }
  if (selectValue) sel.value = selectValue;
  updateStatusBox();
}
function fillFilter() {
  const f = $('lnFilter'); const cur = f.value;
  const MOODS = { cheerful: 'Веселі', calm: 'Спокійні', sad: 'Сумні', romantic: 'Романтичні', epic: 'Епічні', mysterious: 'Загадкові', festive: 'Святкові', screen: 'З кіно і реклами' };
  const cnt = {}; builtin.forEach(x => cnt[x.composer] = (cnt[x.composer] || 0) + 1);
  f.innerHTML = (myList.length ? `<option value="mine">Мої пісні (${myList.length})</option>` : '') + '<option value="all">Усі мелодії (' + builtin.length + ')</option><option value="pop">Найвідоміші</option>' +
    '<optgroup label="Настрій">' + Object.entries(MOODS).map(([k, v]) => `<option value="mood:${k}">${v}</option>`).join('') + '</optgroup>' +
    '<optgroup label="Складність">' + [1,2,3,4,5].map(d => `<option value="d:${d}">${'●'.repeat(d)}${'○'.repeat(5 - d)}</option>`).join('') + '</optgroup>' +
    '<optgroup label="Композитор">' + Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]).map(c => `<option value="c:${c}">${c} (${cnt[c]})</option>`).join('') + '</optgroup>';
  f.value = localStorage.getItem('piano.learnFilter') || cur || 'pop';
  if (!f.value) f.value = 'pop';
}
$('lnFilter').addEventListener('change', () => { localStorage.setItem('piano.learnFilter', $('lnFilter').value); fillSongs(); if (sel.value) openSong(); });
$('lnSearch').addEventListener('input', () => { const keep = sel.value; fillSongs(keep); if (sel.value && (!song || song.key !== sel.value)) openSong(); });
fetch('songs/my-songs.json').then(r => r.json()).then(l => { myList = l; fillFilter(); const last = localStorage.getItem('piano.learnLast'); fillSongs(sel.value || last); if (!sel.value && sel.options.length) sel.selectedIndex = 0; if (last && last.startsWith('mine:') && sel.value === last && !wrap.hidden && (!song || song.key !== last)) openSong(); updateStatusBox(); }).catch(() => {});
fetch('songs/songs.json').then(r => r.json()).then(l => { builtin = l; fillFilter(); fillSongs(localStorage.getItem('piano.learnLast') || 'b:songs/mutopia-37.mid'); if (!sel.value && sel.options.length) sel.selectedIndex = 0; if (!wrap.hidden) openSong(); updateStatusBox(); }).catch(() => fillSongs());

async function loadSelected() {
  const v = sel.value; if (!v) return null;
  localStorage.setItem('piano.learnLast', v);
  if (v.startsWith('b:')) {
    const meta = builtin.find(s => 'b:' + s.file === v);
    const buf = await (await fetch(v.slice(2))).arrayBuffer();
    const m = parseMidi(buf);
    assignHands(m.notes);
    return { title: meta.name, credit: `${meta.composer}. Ноти набрав ${meta.typesetBy} для Mutopia Project, ліцензія ${meta.license}.`, source: meta.source, notes: m.notes, pedal: m.pedal };
  }
  if (v.startsWith('mine:')) {
    const x = myList.find(s => 'mine:' + s.id === v);
    if (!x || !(x.file || x.lib)) return null;
    const meta = x.lib && builtin.find(s => s.file === x.lib);
    const buf = await (await fetch(x.file || x.lib)).arrayBuffer();
    const m = parseMidi(buf);
    assignHands(m.notes);
    const credit = meta ? `${meta.composer}. Ноти набрав ${meta.typesetBy} для Mutopia Project, ліцензія ${meta.license}.` : (x.credit || '');
    return { title: x.name, credit, source: meta ? meta.source : x.source, notes: m.notes, pedal: m.pedal };
  }
  if (v.startsWith('my:')) {
    const s = mySongs().find(x => 'my:' + x.id === v);
    return { title: s.name, credit: 'Твій файл', notes: unpack(s.notes), pedal: s.pedal || [] };
  }
  if (v.startsWith('sung:')) {
    const s = sungMelodies().find(x => 'sung:' + x.id === v);
    const sc = window.PianoMelody.build(s);
    const notes = [], open = {}, pedal = [];
    sc.events.forEach(e => {
      if (e.ped !== undefined) { pedal.push({ t: e.t, on: e.ped }); return; }
      if (e.on) open[e.n] = e;
      else if (open[e.n]) { const o = open[e.n]; delete open[e.n]; notes.push({ n: o.n, t: o.t, d: Math.max(0.05, e.t - o.t), v: o.v, h: o.mel ? 'r' : 'l' }); }
    });
    notes.sort((a, b) => a.t - b.t);
    return { title: s.name, credit: 'Твоя наспівана мелодія', notes, pedal };
  }
  return null;
}

// ================= Відтворення і навчання =================
const cv = $('fall'), g = cv.getContext('2d');
let song = null, t = 0, playing = false, last = 0, raf = 0;
let speed = +(localStorage.getItem('piano.learnSpeed') || 0.75);
let hands = localStorage.getItem('piano.learnHands') || 'both-listen';
let waitMode = localStorage.getItem('piano.learnWait') === '1';
let showNames = localStorage.getItem('piano.learnNames') !== '0';
const pressed = new Set();       // що людина тримає зараз
let pending = null;              // акорд, на який чекаємо
let stats = { ok: 0, total: 0 };
let soundingAuto = new Set(), idx = 0, pedIdx = 0, hinted = new Set();

const practiced = h => hands === 'both' || (hands === 'right' && h === 'r') || (hands === 'left' && h === 'l');
const autoPlays = h => hands === 'both-listen' || !practiced(h);

function chordsList() {
  if (!song) return [];
  const out = [];
  song.notes.filter(n => practiced(n.h)).forEach(n => {
    const c = out[out.length - 1];
    if (c && n.t - c.t < 0.04) c.notes.push(n); else out.push({ t: n.t, notes: [n], done: false });
  });
  return out;
}
let chords = [], chordIdx = 0;

function resetPosition(to) {
  releaseAuto();
  song.notes.forEach(n => { n._on = false; n._auto = false; });
  t = to; idx = 0; pedIdx = 0; chordIdx = 0; pending = null;
  while (idx < song.notes.length && song.notes[idx].t < t - 0.001) idx++;
  while (pedIdx < song.pedal.length && song.pedal[pedIdx].t < t) pedIdx++;
  chords.forEach(c => c.done = c.t < t - 0.001);
  while (chordIdx < chords.length && chords[chordIdx].done) chordIdx++;
  P.setSustain(false);
}
function releaseAuto() {
  soundingAuto.forEach(n => P.noteOff(n)); soundingAuto.clear();
  hinted.forEach(n => { P.keyHint(n, null); P.keyVisual(n, false); }); hinted.clear();
}

// хід мелодії рахує окремий таймер у фоновому потоці: грає далі, навіть коли вкладка не на екрані
let lastTick = performance.now();
function tick() {
  const now = performance.now();
  const dt = Math.min(0.25, (now - lastTick) / 1000); lastTick = now;
  if (!playing || !song) return;
  let nt = t + dt * speed;
  // режим очікування: зупиняємось на кожному акорді, поки його не зіграють
  if (waitMode && hands !== 'both-listen') {
    const c = chords[chordIdx];
    if (c && !c.done && nt >= c.t) {
      nt = c.t;
      if (!pending) { pending = { c, need: new Set(c.notes.map(n => n.n)), got: new Set() }; c.notes.forEach(n => { if (pressed.has(n.n)) pending.got.add(n.n); }); }
      if ([...pending.need].every(n => pending.got.has(n))) { c.done = true; chordIdx++; pending = null; stats.ok++; }
    }
  } else {
    while (chordIdx < chords.length && chords[chordIdx].t <= nt) { chords[chordIdx].done = true; chordIdx++; }
  }
  advance(nt);
  t = nt;
  if (t > song.end + 1) { playing = false; releaseAuto(); P.setSustain(false); updateBtn(); }
}
try {
  const wk = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 8);'], { type: 'text/javascript' })));
  wk.onmessage = tick;
} catch (e) { setInterval(tick, 8); }

function step() {
  raf = requestAnimationFrame(step);
  draw();
  $('lnTime').textContent = song ? `${fmt(t)} / ${fmt(song.end)}` : '';
  if (pw.classList.contains('fs')) $('fsTitle').textContent = song ? `${song.title} · ${fmt(t)} / ${fmt(song.end)}` : '';
  if (song && !seeking) $('lnSeek').value = Math.round(t / song.end * 1000);
}
const fmt = s => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;

function advance(nt) {
  // нові ноти
  while (idx < song.notes.length && song.notes[idx].t <= nt) {
    const n = song.notes[idx++];
    if (autoPlays(n.h)) { P.noteOn(n.n, n.pv || n.v, 'song'); soundingAuto.add(n.n); n._auto = true; }
    P.keyHint(n.n, n.h); hinted.add(n.n);
    n._on = true;
  }
  // кінці нот
  for (const n of song.notes) {
    if (n._on && n.t + n.d <= nt) {
      n._on = false;
      if (n._auto) { P.noteOff(n.n); soundingAuto.delete(n.n); n._auto = false; }
      if (!song.notes.some(m => m._on && m.n === n.n)) { P.keyHint(n.n, null); hinted.delete(n.n); }
    }
    if (n.t > nt) break;
  }
  while (pedIdx < song.pedal.length && song.pedal[pedIdx].t <= nt) P.setSustain(song.pedal[pedIdx++].on);
}

window.addEventListener('piano:user', e => {
  const { on, n } = e.detail;
  if (on) { pressed.add(n); if (pending && pending.need.has(n)) pending.got.add(n); }
  else pressed.delete(n);
});

// ---------- малювання нот, що падають ----------
function keyX() {
  const r = cv.getBoundingClientRect(), xs = {};
  for (let n = 21; n <= 108; n++) { const k = P.keyEls[n].getBoundingClientRect(); xs[n] = [k.left - r.left, k.width, P.keyEls[n].classList.contains('black')]; }
  return xs;
}
let XS = null;
const NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
function draw() {
  const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); XS = null; }
  if (!XS) XS = keyX();
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const light = document.documentElement.dataset.theme === 'light';
  // тонкі лінії октав
  g.strokeStyle = light ? '#3a2a1416' : '#ffffff0d'; g.lineWidth = 1;
  for (let n = 24; n <= 108; n += 12) { const x = XS[n][0] + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  if (!song) return;
  const span = 4.5;                       // скільки секунд мелодії видно зверху: ноти падають повільно
  const pps = h / span;
  for (const n of song.notes) {
    if (n.t > t + span) break;
    if (n.t + n.d < t - 0.2) continue;
    const [x, kw, black] = XS[n.n];
    const y2 = h - (n.t - t) * pps;
    let y1 = h - (n.t + n.d - t) * pps;
    // між нотами на одній клавіші завжди видно проміжок
    if (n._next !== null && n._next !== undefined) y1 = Math.max(y1, h - (n._next - t) * pps + 7);
    if (y2 - y1 < 4) y1 = y2 - 4;
    const pad = black ? 1 : 2;
    const col = light ? (n.h === 'r' ? [196, 146, 46] : [58, 128, 190]) : (n.h === 'r' ? [232, 201, 122] : [122, 176, 216]);
    const active = n.t <= t && n.t + n.d > t;
    const dim = !practiced(n.h) && hands !== 'both-listen' ? 0.35 : 1;
    g.shadowColor = `rgba(${col},${light ? 0.6 : 0.9})`; g.shadowBlur = active ? (light ? 8 : 12) : 0;
    g.fillStyle = `rgba(${col},${(active ? (light ? 0.7 : 0.55) : (light ? 0.24 : 0.16)) * dim})`;
    g.strokeStyle = `rgba(${col},${0.95 * dim})`; g.lineWidth = 1.5;
    const rx = x + pad, rw = Math.max(3, kw - pad * 2), ry = y1, rh = y2 - y1;
    if (ry > h) continue;
    g.beginPath(); g.roundRect ? g.roundRect(rx, ry, rw, rh, 4) : g.rect(rx, ry, rw, rh); g.fill(); g.stroke();
    g.shadowBlur = 0;
    if (showNames && rh > 14 && rw > 9) {
      g.fillStyle = `rgba(20,16,10,${0.9 * dim})`; g.font = '600 10px system-ui'; g.textAlign = 'center';
      g.fillText(NAMES[n.n % 12].replace('#', '♯'), rx + rw / 2, y2 - 5);
    }
  }
  // лінія удару
  const grd = g.createLinearGradient(0, h - 3, 0, h);
  const hc = light ? '176,132,44' : '232,201,122';
  grd.addColorStop(0, `rgba(${hc},0)`); grd.addColorStop(1, `rgba(${hc},0.8)`);
  g.fillStyle = grd; g.fillRect(0, h - 3, w, 3);
  if (pending) {
    g.fillStyle = light ? 'rgba(29,26,22,0.8)' : 'rgba(239,233,223,0.85)'; g.font = '500 14px Georgia, serif'; g.textAlign = 'center';
    g.fillText('Зіграй підсвічені клавіші', w / 2, 24);
  }
}
window.addEventListener('resize', () => { XS = null; });

// ================= Інтерфейс =================
const btn = $('lnPlay');
function updateBtn() { btn.textContent = playing ? 'Пауза' : 'Грати'; const f = $('fsPlay'); if (f) f.textContent = playing ? 'Пауза' : 'Грати'; }
async function openSong() {
  playing = false; updateBtn(); releaseAuto();
  $('lnInfo').textContent = 'Завантажую…';
  try {
    const s = await loadSelected();
    if (!s) { $('lnInfo').textContent = ''; return; }
    s.notes.forEach(n => { n._on = false; n._auto = false; });
    // на одній клавіші ноти не накладаються: прибираємо дублі й обрізаємо попередню перед наступною
    const byKey = {};
    s.notes.forEach(n => (byKey[n.n] = byKey[n.n] || []).push(n));
    const drop = new Set();
    Object.values(byKey).forEach(list => {
      list.sort((a, b) => a.t - b.t);
      for (let i = 0; i < list.length - 1; i++) {
        const a = list[i], b = list[i + 1];
        if (b.t - a.t < 0.03) { a.d = Math.max(a.d, b.d); a.v = Math.max(a.v, b.v); drop.add(b); list.splice(i + 1, 1); i--; continue; }
        const gap = Math.min(0.08, (b.t - a.t) * 0.25);
        if (a.t + a.d > b.t - gap) a.d = Math.max(0.04, b.t - a.t - gap);
      }
    });
    s.notes = s.notes.filter(n => !drop.has(n));
    Object.values(byKey).forEach(list => list.forEach((n, i) => n._next = list[i + 1] ? list[i + 1].t : null));
    s.end = Math.max(...s.notes.map(n => n.t + n.d), 1);
    // у файлі немає педалі: ставимо її на кожну нову басову ноту, як грає піаніст
    if (!s.pedal.length) {
      const bass = s.notes.filter(n => n.h === 'l' && n.n < 57).map(n => n.t);
      const on = []; bass.forEach(x => { if (!on.length || x - on[on.length - 1] > 0.35) on.push(x); });
      on.forEach((x, i) => { s.pedal.push({ t: Math.max(0, x - 0.01), on: false }, { t: x + 0.03, on: true }); });
      if (on.length) s.pedal.push({ t: s.end, on: false });
      s.pedal.sort((a, b) => a.t - b.t);
    }
    // баланс для відтворення: мелодія зверху виразніша, бас і супровід тихші
    const vs = s.notes.map(n => n.v), mean = vs.reduce((a, b) => a + b, 0) / vs.length;
    const flat = Math.sqrt(vs.reduce((a, b) => a + (b - mean) ** 2, 0) / vs.length) < 6;
    const groups = [];
    s.notes.slice().sort((a, b) => a.t - b.t).forEach(n => {
      const g = groups[groups.length - 1];
      if (g && n.t - g.t < 0.035) g.list.push(n); else groups.push({ t: n.t, list: [n] });
    });
    groups.forEach(g => {
      const right = g.list.filter(n => n.h === 'r'), top = right.length ? Math.max(...right.map(n => n.n)) : -1;
      g.list.forEach(n => {
        let k = n.h === 'l' ? 0.72 : (n.n === top ? 1.08 : 0.82);
        if (n.h === 'l' && n.n < 48) k *= 0.88;
        const base = flat ? 84 : n.v;
        n.pv = Math.max(12, Math.min(122, Math.round(base * k)));
      });
    });
    song = s; song.key = sel.value;
    chords = chordsList();
    resetPosition(-1.5);
    $('lnInfo').textContent = `${s.notes.length} нот · ${fmt(s.end)}`;
    $('lnCredit').textContent = s.credit || '';
    stats = { ok: 0, total: chords.length };
  } catch (e) { console.error(e); $('lnInfo').textContent = 'Не вдалося відкрити: ' + e.message; }
}
sel.addEventListener('change', openSong);
btn.addEventListener('click', async () => {
  if (sel.value && (!song || song.key !== sel.value)) { await openSong(); if (!song) return; P.unlock(); playing = true; updateBtn(); return; }
  if (!song) return;
  P.unlock();
  playing = !playing;
  if (playing && t >= song.end) resetPosition(-1.5);
  if (!playing) { releaseAuto(); P.setSustain(false); }
  updateBtn();
});
$('lnRestart').addEventListener('click', () => { if (!song) return; resetPosition(-1.5); stats.ok = 0; });
let seeking = false;
$('lnSeek').addEventListener('input', () => { if (!song) return; seeking = true; resetPosition($('lnSeek').value / 1000 * song.end); });
$('lnSeek').addEventListener('change', () => { seeking = false; });

const spd = $('lnSpeed'); spd.value = String(speed);
spd.addEventListener('change', () => { speed = +spd.value; localStorage.setItem('piano.learnSpeed', speed); });
const hs = $('lnHands'); hs.value = hands;
hs.addEventListener('change', () => { hands = hs.value; localStorage.setItem('piano.learnHands', hands); if (song) { chords = chordsList(); resetPosition(t); } });
const wm = $('lnWait'); wm.checked = waitMode;
wm.addEventListener('change', () => { waitMode = wm.checked; localStorage.setItem('piano.learnWait', waitMode ? '1' : '0'); pending = null; });
const sv = $('lnVol');
sv.value = localStorage.getItem('piano.learnVol') || 70;
const applySV = () => { P.setSongVolume(Math.pow(sv.value / 100, 1.6)); localStorage.setItem('piano.learnVol', sv.value); };
sv.addEventListener('input', applySV); applySV();
const nm = $('lnNames'); nm.checked = showNames;
nm.addEventListener('change', () => { showNames = nm.checked; localStorage.setItem('piano.learnNames', showNames ? '1' : '0'); });

// на весь екран: зверху падають ноти, знизу клавіатура
const pw = document.querySelector('.piano-wrap');
function setFs(on) {
  pw.classList.toggle('fs', on);
  document.body.classList.toggle('fs-on', on);
  fsSpd.value = spd.value; fsH.value = hs.value;
  XS = null; setTimeout(() => XS = null, 250);
}
function toggleFull() {
  if (pw.classList.contains('fs')) {
    setFs(false);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    return;
  }
  if (wrap.hidden) setLearn(true);
  setFs(true);
  const el = document.documentElement, rq = el.requestFullscreen || el.webkitRequestFullscreen;
  if (rq) { try { const p = rq.call(el); if (p && p.catch) p.catch(() => {}); } catch (e) {} }
}
$('lnFull').addEventListener('click', toggleFull);
$('fsExit').addEventListener('click', toggleFull);
$('fsPlay').addEventListener('click', () => btn.click());
const fsSpd = $('fsSpeed'); fsSpd.value = String(speed);
fsSpd.addEventListener('change', () => { spd.value = fsSpd.value; spd.dispatchEvent(new Event('change')); });
const fsH = $('fsHands'); fsH.value = hands;
fsH.addEventListener('change', () => { hs.value = fsH.value; hs.dispatchEvent(new Event('change')); });
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && pw.classList.contains('fs')) setFs(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && pw.classList.contains('fs')) setFs(false); });

// показати чи сховати режим навчання
const wrap = $('fallWrap');
function setLearn(on) {
  wrap.hidden = !on; $('learnBar').hidden = !on;
  $('learnToggle').textContent = on ? 'Сховати навчання' : 'Режим навчання';
  localStorage.setItem('piano.learnOn', on ? '1' : '0');
  XS = null;
  if (!on) { playing = false; updateBtn(); releaseAuto(); }
  else if (!song) openSong();
}
$('learnToggle').addEventListener('click', () => setLearn(wrap.hidden));
setLearn(localStorage.getItem('piano.learnOn') === '1');

// свої файли: MIDI як є, аудіо переводимо в ноти
$('lnFile').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  e.target.value = '';
  const isMidi = /\.midi?$/i.test(f.name) || /midi/.test(f.type);
  const info = $('lnInfo');
  try {
    let m;
    if (isMidi) { m = parseMidi(await f.arrayBuffer()); }
    else {
      info.textContent = 'Завантажую розпізнавач нот…';
      m = await audioToNotes(f, p => info.textContent = `Перетворюю аудіо в ноти… ${Math.round(p * 100)}%`);
    }
    if (!m.notes.length) throw new Error('нот не знайдено');
    assignHands(m.notes);
    const list = mySongs();
    const item = { id: Date.now().toString(36), name: f.name.replace(/\.[^.]+$/, ''), notes: pack(m.notes), pedal: m.pedal.slice(0, 5000) };
    list.unshift(item);
    try { localStorage.setItem(STORE, JSON.stringify(list)); }
    catch (err) { list.shift(); throw new Error('забагато файлів у браузері, видали якийсь старий'); }
    fillSongs('my:' + item.id);
    await openSong();
    if (!isMidi) info.textContent += ' · з аудіо, тож можуть бути зайві ноти';
  } catch (err) { console.error(err); info.textContent = 'Не вдалося: ' + err.message; }
});
$('lnDelete').addEventListener('click', () => {
  const v = sel.value; if (!v.startsWith('my:')) return;
  const s = mySongs().find(x => 'my:' + x.id === v);
  if (!s || !confirm(`Видалити «${s.name}» зі своїх файлів?`)) return;
  localStorage.setItem(STORE, JSON.stringify(mySongs().filter(x => 'my:' + x.id !== v)));
  fillSongs(); openSong();
});
sel.addEventListener('change', () => { $('lnDelete').hidden = !sel.value.startsWith('my:'); updateStatusBox(); });
function updateStatusBox() {
  const box = $('lnStatus'); if (!box) return;
  const x = myList.find(s => 'mine:' + s.id === sel.value);
  box.hidden = !x;
  if (x) box.value = myStatus(x);
}
if ($('lnStatus')) {
  $('lnStatus').innerHTML = STATUSES.map(s => `<option>${s}</option>`).join('');
  $('lnStatus').addEventListener('change', e => {
    const id = sel.value.slice(5); setMyStatus(id, e.target.value); fillSongs(sel.value);
  });
}
$('lnExport').addEventListener('click', () => {
  if (!song) return;
  // MIDI з двома доріжками: права і ліва рука
  const tpq = 480, qs = 0.5, tick = s => Math.max(0, Math.round(s / qs * tpq));
  const vlq = n => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
  const track = (filter, withPedal, name) => {
    const ev = [];
    song.notes.filter(filter).forEach(n => { ev.push([tick(n.t), [0x90, n.n, n.v]]); ev.push([tick(n.t + n.d), [0x80, n.n, 0]]); });
    if (withPedal) song.pedal.forEach(p => ev.push([tick(p.t), [0xb0, 64, p.on ? 127 : 0]]));
    ev.sort((a, b) => a[0] - b[0] || (a[1][0] === 0x80 ? -1 : 1));
    const nmB = [...new TextEncoder().encode(name)];
    const data = [0, 0xff, 0x03, ...vlq(nmB.length), ...nmB];
    let lt = 0; ev.forEach(([tt, m]) => { data.push(...vlq(tt - lt), ...m); lt = tt; });
    data.push(0, 0xff, 0x2f, 0);
    return [0x4d,0x54,0x72,0x6b,(data.length>>>24)&255,(data.length>>16)&255,(data.length>>8)&255,data.length&255,...data];
  };
  const tempo = [0x4d,0x54,0x72,0x6b,0,0,0,11, 0,0xff,0x51,3,0x07,0xa1,0x20, 0,0xff,0x2f,0];
  const bytes = [0x4d,0x54,0x68,0x64,0,0,0,6,0,1,0,3,(tpq>>8)&255,tpq&255, ...tempo,
                 ...track(n => n.h === 'r', true, 'Права рука'), ...track(n => n.h === 'l', false, 'Ліва рука')];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'audio/midi' }));
  a.download = (song.title || 'melody').replace(/[\\/:*?"<>|]+/g, '_') + '.mid'; a.click();
});

window.addEventListener('storage', () => fillSongs(sel.value));
window.PianoLearn = { refreshSongs: () => fillSongs(sel.value), parseMidi, assignHands };
raf = requestAnimationFrame(step);
})();
