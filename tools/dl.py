import os, sys, subprocess, urllib.parse, hashlib
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from inst_sources import INSTS, SRC

def local(f):
    h = hashlib.sha1((f['src'] + f['path']).encode()).hexdigest()[:16]
    return f'/tmp/dl/{f["src"]}/{h}.wav'

def get(f):
    dst = local(f)
    if os.path.exists(dst) and os.path.getsize(dst) > 1000: return 'ok'
    repo, sha = SRC[f['src']]
    url = f'https://raw.githubusercontent.com/{repo}/{sha}/' + urllib.parse.quote(f['path'])
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    r = subprocess.run(['curl', '-sS', '-f', '--retry', '3', '-o', dst + '.part', url], capture_output=True, text=True)
    if r.returncode: return 'FAIL ' + f['path'] + ' ' + r.stderr.strip()
    os.rename(dst + '.part', dst)
    return 'ok'

if __name__ == '__main__':
    jobs = [f for I in INSTS for f in I['files']]
    with ThreadPoolExecutor(10) as ex:
        res = list(ex.map(get, jobs))
    bad = [r for r in res if r != 'ok']
    print(len(jobs), 'files,', len(bad), 'failed'); print('\n'.join(bad[:20]))
