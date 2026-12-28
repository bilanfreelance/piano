"""Вибір семплів для нових інструментів: шлях у репозиторії-джерелі, назва ноти, шар сили удару."""
import re, os

SRC = {
    'vsco':  ('sgossner/VSCO-2-CE', '52ceb8232052f43e60090dbdccc6eff7d0252ac2'),
    'vcsl':  ('sgossner/VCSL', '7f9e4b50cf48d03092cbcb8091c77bc67cd81409'),
    'shiny': ('sfzinstruments/karoryfer.shinyguitar', '57243cca85277dbcc120ce17c6178032f93c80f3'),
    'emily': ('sfzinstruments/karoryfer.emilyguitar', 'b4920dc662fd9cad6dcaccdeecffdd91c8725d8c'),
    'meat':  ('sfzinstruments/karoryfer.meatbass', 'ac9e859564bda286ab5ec672d00ff1aa2fef2895'),
}
LISTS = {'vsco': 'vsco', 'vcsl': 'vcsl', 'shiny': 'karoryfer.shinyguitar', 'emily': 'karoryfer.emilyguitar', 'meat': 'karoryfer.meatbass'}

def files(src):
    with open(f'/tmp/src/{LISTS[src]}.files') as f:
        return [l.rstrip('\n') for l in f]

def pick(src, regex, group=None):
    """regex з групами note і lay; для однакових (note, lay) береться перший файл"""
    out, seen = [], set()
    rx = re.compile(regex)
    for p in sorted(files(src)):
        m = rx.search(p)
        if not m: continue
        k = (m.group('note').lower(), m.group('lay'))
        if k in seen: continue
        seen.add(k)
        out.append({'src': src, 'path': p, 'note': m.group('note'), 'lay': m.group('lay'), 'grp': group or src})
    return out

N = r'(?P<note>[A-Ga-g](?:#|b)?-?\d)'

INSTS = [
  dict(id='gtr_acoustic', kind='oneshot', maxlen=6.0, rel=0.18, att=0, gain=1.0,
       layers=['1','2','3','4'],
       files=pick('shiny', r'Samples/acoustic/' + N + r'_vl(?P<lay>\d)_rr1_\d\.wav$')),
  dict(id='gtr_jazz', kind='oneshot', maxlen=6.0, rel=0.18, att=0, gain=1.0,
       layers=['1','2','3','4'],
       files=pick('shiny', r'Samples/electric/' + N + r'_vl(?P<lay>\d)_rr1_\d\.wav$')),
  dict(id='gtr_electric', kind='oneshot', maxlen=7.0, rel=0.15, att=0, gain=1.0,
       layers=['p','mp','mf','f'],
       files=pick('emily', r'^notes/' + N + r'_(?P<lay>p|mp|mf|f)_rr1\.wav$')),
  dict(id='bass', kind='oneshot', maxlen=4.5, rel=0.12, att=0, gain=1.0,
       layers=['1','2','3','4'],
       files=pick('meat', r'Samples/pizz/' + N + r'_vl(?P<lay>\d)_rr1\.wav$')),
  dict(id='strings', kind='sustain', att=0.09, rel=0.45, vf=True, gain=0.8,
       layers=['1','2'],
       files=pick('vsco', r'Cello Section/susvib/susvib_' + N + r'_v(?P<lay>1|3)_1\.wav$', 'cello')
           + pick('vsco', r'Viola Section/susvib/ViolaEns_susvib_' + N + r'_v(?P<lay>1|2)_1\.wav$', 'viola')
           + pick('vsco', r'Violin Section/susVib/VlnEns_susVib_' + N + r'_v(?P<lay>1|2)\.wav$', 'violin'),
       lay_map={'3': '2'},
       ranges={'cello': (0, 50), 'viola': (51, 56), 'violin': (57, 127)}),
  dict(id='pizz', kind='oneshot', maxlen=2.5, rel=0.25, att=0, gain=1.0,
       layers=['1','2'],
       files=pick('vsco', r'Cello Section/pizzT/pizzT_' + N + r'_v(?P<lay>1|2)_RR1\.wav$', 'cello')
           + pick('vsco', r'Violin Section/Pizz/VlnEns_Pizz_' + N + r'_v(?P<lay>1|2)_rr1\.wav$', 'violin'),
       ranges={'cello': (0, 56), 'violin': (57, 127)}),
  dict(id='harp', kind='oneshot', ring=True, maxlen=7.0, rel=0.9, att=0, gain=1.0,
       layers=['mf','f'],
       files=pick('vcsl', r'Concert Harp/KSHarp_' + N + r'_(?P<lay>mf|f)\d\.wav$')),
  dict(id='organ', kind='sustain', off={'q': 12, 'l': 12}, att=0.05, rel=0.35, vf=False, gain=0.6,
       layers=['q','l'],
       files=
             [dict(f, lay='q', grp='q') for f in pick('vcsl', r'Pipe Organ/Quiet/NT5_Man3Quiet_' + N + r'(?P<lay>)_rr1\.wav$')]
           + [dict(f, lay='l', grp='l') for f in pick('vcsl', r'Pipe Organ/Loud/Rode_Man3Open_' + N + r'(?P<lay>)\.wav$')]),
  dict(id='flute', kind='sustain', att=0.06, rel=0.25, vf=True, gain=0.8,
       layers=['1'],
       files=pick('vsco', r'Flute/susvib/LDFlute_susvib_' + N + r'_v(?P<lay>1)_1\.wav$')),
  dict(id='horn', kind='sustain', att=0.06, rel=0.3, vf=True, gain=0.8,
       layers=['1','2','3'],
       files=pick('vsco', r'F Horn/sus/MOHorn_sus_' + N + r'_v(?P<lay>1|2|3)_1\.wav$')),
  dict(id='sax', kind='sustain', att=0.03, rel=0.18, vf=True, gain=0.8,
       layers=['v'],
       files=[dict(f, lay='v') for f in pick('vcsl', r'Tenor Saxophone/Vibrato/BrettTenor_Vib_Main_' + N + r'(?P<lay>)_var\d\.wav$')]),
  dict(id='marimba', kind='oneshot', ring=True, maxlen=3.5, rel=0.6, att=0, gain=1.0,
       layers=['soft','med','loud'],
       files=pick('vcsl', r'Struck Idiophones/Marimba/Marimba_hit_Outrigger_' + N + r'_(?P<lay>soft|med|loud)_01\.wav$')),
  dict(id='vibes', kind='oneshot', maxlen=8.0, rel=0.5, att=0, gain=1.0,
       layers=['s1','s2','h2','h3'],
       files=[dict(f, lay='s' + f['lay']) for f in pick('vcsl', r'Soft Mallets/Vibes_soft_' + N + r'_v(?P<lay>1|2)_rr\d_Main\.wav$')]
           + [dict(f, lay='h' + f['lay']) for f in pick('vcsl', r'Hard Mallets/Vibes_hard_' + N + r'_v(?P<lay>2|3)_rr1_Main\.wav$')]),
  dict(id='glock', kind='oneshot', ring=True, maxlen=5.0, rel=1.2, att=0, gain=1.0,
       layers=['soft','medium','loud'],
       files=pick('vcsl', r'Glockenspiel/glock_(?P<lay>soft|medium|loud)_' + N + r'_\d\d\.wav$')),
  dict(id='kalimba', kind='oneshot', ring=True, notune=True, maxlen=5.0, rel=0.8, att=0, gain=1.0,
       layers=['m'],
       files=[dict(f, lay='m') for f in pick('vcsl', r'Kalimba, Tanzania/MBira3_pluck_Main_' + N + r'(?P<lay>)_k\d+(?:alt)?_50_100_rr2\.wav$')]),
  dict(id='bells', kind='oneshot', ring=True, off={'vcsl': 0}, notune=True, maxlen=9.0, rel=1.5, att=0, gain=1.0,
       layers=['2','4'],
       files=pick('vcsl', r'Tubular Bells 2/TB_hit_' + N + r'_v(?P<lay>2|4)_\d\.wav$')),
  dict(id='harpsi', kind='oneshot', maxlen=6.0, rel=0.12, att=0, gain=1.0,
       layers=['h'],
       files=[dict(f, lay='h') for f in pick('vcsl', r'Harpsichord, Flemish/Sustains/High/HarpsiRH_High_Far_' + N + r'(?P<lay>)_rr\d\.wav$')]),
]

if __name__ == '__main__':
    for I in INSTS:
        print(I['id'], len(I['files']), sorted(set(f['lay'] for f in I['files'])))
