"""Готує інструменти для сайту: обрізка, петлі для довгих нот, Opus, manifest.json.
python3 -I tools/build_inst.py analyze | build [id ...]"""
import os, sys, json, subprocess, math
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from inst_sources import INSTS
from dl import local  # завантажувач семплів із raw.githubusercontent.com

SR = 48000
NOTES = {'c': 0, 'd': 2, 'e': 4, 'f': 5, 'g': 7, 'a': 9, 'b': 11}
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'inst')

def name_midi(s):
    s = s.lower(); n = NOTES[s[0]]; i = 1
    if s[i] == '#': n += 1; i += 1
    elif s[i] == 'b': n -= 1; i += 1
    return n + 12 * (int(s[i:]) + 1)

def decode(path):
    ch = int(subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', path], capture_output=True, text=True).stdout.strip())
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', str(min(ch, 2)), '-ar', str(SR), '-'], capture_output=True).stdout
    x = np.frombuffer(raw, dtype=np.float32).reshape(-1, min(ch, 2)).copy()
    return x

def yin(x, fmin=27, fmax=4400, th=0.12):
    n = len(x); W = n // 2
    tmax = int(SR / fmin); tmin = int(SR / fmax)
    if tmax >= W: tmax = W - 1
    # різницева функція YIN через автокореляцію
    A = np.fft.rfft(x[:W], 2 * n); B = np.fft.rfft(x, 2 * n)
    r = np.fft.irfft(np.conj(A) * B)[:tmax + 1]
    cs = np.concatenate([[0], np.cumsum(x * x)])
    tau = np.arange(tmax + 1)
    d = cs[W] + (cs[tau + W] - cs[tau]) - 2 * r
    d[0] = 0
    cm = d[1:] * np.arange(1, tmax + 1) / np.maximum(np.cumsum(d[1:]), 1e-12)
    cm = np.concatenate([[1], cm])
    t = None
    for i in range(tmin, tmax):
        if cm[i] < th:
            while i + 1 < tmax and cm[i + 1] < cm[i]: i += 1
            t = i; break
    if t is None: t = tmin + int(np.argmin(cm[tmin:tmax]))
    if 1 <= t < tmax:
        a, b, c = cm[t - 1], cm[t], cm[t + 1]
        den = a - 2 * b + c
        t = t + (0.5 * (a - c) / den if den != 0 else 0)
    return SR / t

def onset(x, db=-45):
    env = np.abs(x).max(axis=1)
    pk = env.max()
    i = int(np.argmax(env > pk * 10 ** (db / 20)))
    return max(0, i - int(0.002 * SR))

def detect(x, st, sustain):
    m = x.mean(axis=1)
    a = st + int((0.35 if sustain else 0.06) * SR)
    seg = m[a:a + int(0.45 * SR)]
    if len(seg) < 4000: seg = m[st:st + int(0.45 * SR)]
    f = yin(seg.astype(np.float64))
    return 69 + 12 * math.log2(f / 440)

def frames(x, hop):
    m = np.sqrt((x ** 2).mean(axis=1))
    n = len(m) // hop
    return np.sqrt((m[:n * hop].reshape(n, hop) ** 2).mean(axis=1))

def analyze(I):
    res = []
    for f in I['files']:
        x = decode(local(f)); st = onset(x)
        d = detect(x, st, I['kind'] == 'sustain')
        res.append((f, name_midi(f['note']), d))
    return res

def offsets(res):
    """зсув октави для кожної групи файлів: у різних бібліотеках по-різному рахують октави"""
    by = {}
    for f, nm, d in res: by.setdefault(f['grp'], []).append(d - nm)
    return {g: int(round(np.median(v) / 12) * 12) for g, v in by.items()}

def make_loop(x, st, I):
    hop = int(0.05 * SR)
    r = frames(x[st:], hop)
    mx = r.max()
    R = len(r) - 1
    while R > 0 and r[R] < 0.45 * mx: R -= 1          # кінець сталої частини
    lvl = np.median(r[: R + 1]) if R > 0 else mx
    A = int(np.argmax(r >= 0.6 * lvl)) + 5              # атака + 0,25 с
    if R - A < 16: return None                          # менше 0,8 с сталої частини
    a, e = st + A * hop, st + R * hop - int(0.05 * SR)
    X = int(min(0.5 * SR, 0.25 * (e - a)))
    ls = a + X
    m = x.mean(axis=1)
    # підбираємо кінець петлі, щоб хвиля збігалася з початком
    w = int(0.02 * SR); ref = m[ls:ls + w]
    best, bi = -2, e
    for k in range(e - int(0.03 * SR), e):
        seg = m[k:k + w]
        if len(seg) < w: break
        c = np.dot(seg, ref) / (np.linalg.norm(seg) * np.linalg.norm(ref) + 1e-12)
        if c > best: best, bi = c, k
    le = bi
    y = x[st:le].copy()
    s0, s1 = ls - st, le - st
    t = np.linspace(0, 1, X)[:, None]
    fo, fi = np.cos(t * np.pi / 2), np.sin(t * np.pi / 2)   # рівна потужність
    if best > 0.9: fo, fi = 1 - t, t                       # хвилі збігаються: лінійний перехід
    y[s1 - X:s1] = y[s1 - X:s1] * fo + x[ls - X:ls] * fi
    return y, s0 / SR, s1 / SR, best

def oneshot(x, st, I):
    hop = int(0.02 * SR)
    r = frames(x[st:], hop)
    mx = r.max()
    idx = np.nonzero(r > mx * 10 ** (-62 / 20))[0]
    end = min(len(x) - st, (idx[-1] + 1) * hop if len(idx) else len(x) - st, int(I['maxlen'] * SR))
    y = x[st:st + end].copy()
    fl = min(int(0.6 * SR), end // 3)
    y[-fl:] *= np.cos(np.linspace(0, np.pi / 2, fl))[:, None] ** 2
    return y

def encode(y, path):
    ch = y.shape[1]
    br = '64k' if ch == 1 else '96k'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', str(ch), '-i', '-',
                    '-c:a', 'libopus', '-b:a', br, '-vbr', 'on', '-application', 'audio', path],
                   input=np.ascontiguousarray(y.astype(np.float32)).tobytes(), check=True)

def fine(x, st, root):
    """точне налаштування за найсильнішою з перших гармонік поблизу очікуваної ноти"""
    m = x.mean(axis=1)[st + int(0.08 * SR): st + int(0.9 * SR)]
    if len(m) < 8000: return 0.0
    S = np.abs(np.fft.rfft(m * np.hanning(len(m)), 8 * len(m))); fr = np.fft.rfftfreq(8 * len(m), 1 / SR)
    best = None
    for k in (1, 2, 3):
        f0 = 440 * 2 ** ((root - 69) / 12) * k
        if f0 > SR / 2.2: break
        sel = (fr > f0 * 2 ** (-0.5 / 12)) & (fr < f0 * 2 ** (0.5 / 12))
        if not sel.any(): continue
        i = np.nonzero(sel)[0][np.argmax(S[sel])]
        if best is None or S[i] > best[0]: best = (S[i], 1200 * math.log2(fr[i] / f0))
    return best[1] if best else 0.0

def build(I, res):
    off = dict(offsets(res), **I.get('off', {}))
    print(I['id'], 'зсув октав:', off)
    lay_map = I.get('lay_map', {})
    rng = I.get('ranges')
    items = []
    for f, nm, d in res:
        root = nm + off[f['grp']]
        cents = (d - root) * 100
        if rng:
            lo, hi = rng[f['grp']]
            if not (lo <= root <= hi): continue
        items.append(dict(f=f, root=root, cents=cents, lay=lay_map.get(f['lay'], f['lay'])))
    od = f'{OUT}/{I["id"]}'
    os.makedirs(od, exist_ok=True)
    for old in os.listdir(od): os.remove(f'{od}/{old}')
    loud, nL = {}, len(I['layers'])
    layers = []
    k = 0
    prepared = []   # (li, regs-index, y, name, reg)
    for li, L in enumerate(I['layers']):
        lo = round(1 + li * 127 / nL); hi = round((li + 1) * 127 / nL) if li < nL - 1 else 127
        its = sorted([it for it in items if it['lay'] == L], key=lambda it: it['root'])
        uniq = {}
        for it in its: uniq.setdefault(it['root'], it)
        its = list(uniq.values())
        regs = []
        for j, it in enumerate(its):
            x = decode(local(it['f'])); st = onset(x)
            loop = None
            if I['kind'] == 'sustain':
                lp = make_loop(x, st, I)
                if lp:
                    y, s0, s1, corr = lp; loop = [round(s0, 5), round(s1, 5)]
                else:
                    y = oneshot(x, st, dict(maxlen=8)); print('  без петлі:', it['f']['path'])
            else:
                y = oneshot(x, st, I)
            name = f's{k:03d}'; k += 1
            a = 21 if j == 0 else (its[j - 1]['root'] + it['root']) // 2 + 1
            b = 108 if j == len(its) - 1 else (it['root'] + its[j + 1]['root']) // 2
            c = fine(x, st, it['root']) if I['kind'] == 'oneshot' and not I.get('notune') else 0.0
            tune = -c if 6 < abs(c) < 45 else 0.0
            reg = [a, b, it['root'], name, round(tune, 1), 0.0]
            if loop: reg += loop
            regs.append(reg)
            w0, w1 = (int(0.3 * SR), int(1.3 * SR)) if I['kind'] == 'sustain' else (0, int(0.3 * SR))
            seg = y[w0:w1] if len(y) > w0 + 2000 else y
            prepared.append(dict(li=li, y=y, name=name, metric=float(np.sqrt((seg ** 2).mean())) + 1e-9))
        layers.append(dict(lo=lo, hi=hi, c=(lo + hi) / 2, regions=regs))
    # рівна гучність по всій клавіатурі в межах шару (записи різних нот і секцій мають різний рівень)
    def lmetric(y):
        w0, w1 = (int(0.3 * SR), int(1.3 * SR)) if I['kind'] == 'sustain' else (0, int(0.4 * SR))
        seg = y[w0:w1] if len(y) > w0 + 2000 else y
        return float(np.sqrt((seg ** 2).mean())) + 1e-9
    for li in range(nL):
        ps = [p for p in prepared if p['li'] == li]
        if not ps: continue
        med = float(np.median([p['metric'] for p in ps]))
        for p in ps: p['y'] = p['y'] * min(4.0, max(0.25, med / p['metric']))
    # загальний рівень: середній шар приблизно як рояль, без перевантаження
    mid = [p for p in prepared if p['li'] == nL // 2] or prepared
    target = 0.09 if I['kind'] == 'sustain' else 0.13
    G = target / float(np.median([lmetric(p['y']) for p in mid]))
    G = min(G, 0.97 / max(float(np.abs(p['y']).max()) for p in prepared))
    print(f'  загальне підсилення {G:.2f}')
    for p in prepared:
        y = p['y'] * G
        encode(y, f'{od}/{p["name"]}.ogg')
        loud[p['name']] = round(lmetric(y), 5)
    man = dict(layers=layers, loud=loud,
               env=dict(att=I.get('att', 0), rel=I['rel'], vf=bool(I.get('vf')), gain=I.get('gain', 1.0), sus=I['kind'] == 'sustain', ring=bool(I.get('ring'))))
    with open(f'{od}/manifest.json', 'w') as fh: json.dump(man, fh, separators=(',', ':'))
    tot = sum(os.path.getsize(f'{od}/{x}') for x in os.listdir(od))
    print(f'  {k} семплів, {tot/1e6:.1f} МБ')

if __name__ == '__main__':
    mode = sys.argv[1]; ids = sys.argv[2:]
    for I in INSTS:
        if ids and I['id'] not in ids: continue
        res = analyze(I)
        if mode == 'analyze':
            off = offsets(res)
            print(I['id'], off)
            for f, nm, d in res:
                r = nm + off[f['grp']]
                flag = '  <<' if abs(d - r) > 0.5 else ''
                print(f"   {f['grp']:7s} {f['note']:4s} {f['lay']:3s} name={nm} det={d:6.2f} root={r} c={(d-r)*100:+5.0f}{flag}")
        else:
            build(I, res)
