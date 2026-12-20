"""Verify production inputs and export measured CSS samples without page contents."""
from pathlib import Path
from statistics import median
from collections import Counter
from csv import DictWriter, QUOTE_ALL, QUOTE_MINIMAL
import json
import re
import sys

root, out = map(Path, sys.argv[1:])
out.mkdir(exist_ok=True)
site, pilot = root / 'site', root / 'pilot'
read = lambda path: json.loads(path.read_bytes())


def files(base):
    return {p.relative_to(base): p.read_bytes() for p in base.rglob('*') if p.is_file()}


def save(name, rows):
    with (out / (name + '.tsv')).open('w', newline='') as f:
        # Preserve empty final fields without trailing whitespace in versioned TSV files.
        quoting = QUOTE_ALL if name in ('navigation', 'pixels') else QUOTE_MINIMAL
        writer = DictWriter(f, list(rows[0]), delimiter='\t', lineterminator='\n', quoting=quoting)
        writer.writeheader()
        writer.writerows(rows)


a, b = [files(p / 'dist') for p in [site, pilot / 'b']]
assert a.keys() == b.keys()
assert a == files(pilot / 'a/dist')
assert files(site / 'build/api/server/data') == files(pilot / 'b/build/api/server/data')
changes = {Path(p['route'][1:]) / 'index.html': p for p in read(pilot / 'cost.json') if p['choice'] != 'unchanged'}
css = rb'<link rel="stylesheet" href="/assets/[\w-]+\.css">'
for path in a:
    if path in changes:
        tags = re.findall(css, a[path])
        assert tags and tags == re.findall(css, b[path])
        assert b''.join(tags) + b'<script type="module" src=' in b[path]
        assert re.sub(css, b'', a[path]) == re.sub(rb'<style data-at-copy>.*?</style>', b'', re.sub(css, b'', b[path]), flags=re.S)
    elif path.name == 'article-trace.json':
        x, y = json.loads(a[path]), json.loads(b[path])
        for trace, dist in [(x, a), (y, b)]:
            assert trace['page'].pop('bytes') == len(dist[path.parent / 'index.html'])
        assert x == y
    elif path.as_posix() == '.vite/manifest.json':
        assert json.loads(a[path]) == json.loads(b[path])
    else:
        assert a[path] == b[path], path
print('files, A, B, traces', len(a), sum(map(len,a.values())), sum(map(len,b.values())), sum(p.name == 'article-trace.json' for p in a))


def sent(s):
    return Counter((r['path'], r['bytes'] if r['path'] != s['route'] else 0) for r in s['sent'])


def urls(s):
    return [p for p in s['styles'] if p != 'inline']


def pair(x, y, allow_new_script=False):
    extra = sent(y) - sent(x)
    assert not sent(x) - sent(y)
    if allow_new_script:
        assert all(name.startswith('/assets/activate-') and name.endswith('.js') for name, _ in extra)
    else:
        assert not extra, (x['route'], extra)
    assert urls(x) == urls(y) and x['title'] == y['title']
    assert not x['disabled'] and not y['disabled']


cold, cache, pixels = [], [], []
datasets = ['trial', 'second', 'third', 'third/h1', 'third/h2', 'fourth', 'pilot', 'refine', 'atomic', 'observe', 'observe/policy']
for name in datasets:
    file = root / (name + '.json') if '/' in name else root / name / 'navigation.json'
    d = read(file)
    if name=='observe/policy':
        assert d['issues'] and all(e['group']=='o' and 'Content Security Policy' in e['message'] for e in d['issues'])
    else:
        assert not d['issues'], d['issues'][:2]
    runs = d['samples']
    counts = Counter((s['width'],s['route'],s['group']) for s in runs)
    assert counts and all(n == (7 if name == 'pilot' else 6 if name.startswith('third/') else 2 if name == 'observe/policy' else 4) for n in counts.values())
    baseline = {(s['width'], s['route'], s['round']): s for s in runs if s['group']=='a'}
    for s in runs:
        if name in ('pilot','atomic','observe','observe/policy'):
            pair(baseline[s['width'],s['route'],s['round']], s, name=='atomic')
            if name.startswith('observe'):
                assert not s['inactive'] and not s['activeCopies']
            if name=='atomic':
                assert not s['unactivated'] and not s['temporary']
        by = lambda ext: sum(r['bytes'] for r in s['sent'] if r['path'].endswith(ext))
        css_files = [r for r in s['resources'] if r['path'].endswith('.css')]
        cold.append(dict(stage=name, group=s['group'], width=s['width'], route=s['route'], run=s['round'],
                         protocol=s.get('protocol','http/1.1'), body=s['bytes'], requests=len(s['sent']),
                         html=by('/'), js=by('.js'), css=by('.css'), fonts=by(('.woff','.woff2','.ttf')),
                         images=by(('.webp','.svg','.png','.jpg','.avif')),
                         sheets=sum(r['path'].endswith('.css') for r in s['sent']),
                         blocking=sum(r.get('blocking')=='blocking' for r in css_files),
                         cssEnd=round(max((r['end'] for r in css_files),default=0),2),
                         fcp=s['fcp'], lcp=s['lcp'], element=s.get('lcpElement',''),
                         hydration=round(s['hydration'],2), shifts=round(s['cls'],8),
                         pendingAtHydration=s.get('delayed',''), pendingAtEnd=s.get('unactivated',''),
                         largestSource=next((source.get('node','') for shift in sorted(s.get('shifts',[]), key=lambda e:-e['value']) for source in shift['sources']),'')))
    print(name,len(runs))
    if name not in ['trial','third','fourth','pilot','atomic','observe']:
        continue
    data=read(root / name / ('cache.json' if name=='pilot' else 'cache-fixed.json'))
    assert not data['issues']
    assert len(data['paths'])=={'trial':21,'third':6,'fourth':9,'pilot':36,'atomic':24,'observe':12}[name]
    def key(path):
        return path['width'], path['steps'][0]['route'], path['round']
    ref = {key(path):path for path in data['paths'] if path['group']=='a'}
    for p in data['paths']:
        unique=set()
        for i, s in enumerate(p['steps']):
            orig=ref[key(p)]['steps'][i]
            sameOrder=urls(orig)==urls(s)
            if name=='pilot' and not sameOrder:
                # Report this as a failed comparison. Only classify the known
                # prepend-vs-append error, not arbitrary reorderings or lost sheets.
                assert p['spa'] and i > 0 and urls(orig)[-1:]+urls(orig)[:-1]==urls(s)
                assert sent(orig)==sent(s) and orig['title']==s['title'] and not s['disabled']
            elif name in ('pilot','atomic','observe','observe/policy'):
                pair(orig,s,name=='atomic')
            if name.startswith('observe'):
                assert not s['inactive'] and not s['activeCopies']
            if name=='atomic':
                assert not s['unactivated'] and not s['temporary']
            sheets=[r['path'] for r in s['sent'] if r['path'].endswith('.css')]
            duplicate=len(sheets)-len(set(sheets)-unique)
            if name in ('pilot','atomic','observe','observe/policy'):
                assert not duplicate
            unique.update(sheets)
            # A history restore or SPA step can expose timings from an earlier navigation.
            new_doc=i==0 or (not p['spa'] and i<len(p['steps'])-1)
            cache.append(dict(stage=name, group=p['group'], width=p['width'], run=p['round'],
                              first=p['steps'][0]['route'], spa=int(p['spa']), step=i, route=s['route'],
                              body=s['bytes'], requests=len(s['sent']), css=len(sheets), duplicates=duplicate,
                              fcp=s.get('fcp','') if new_doc else '',lcp=s.get('lcp','') if new_doc else '',
                              hydration=round(s['hydration'],2) if new_doc else '',
                              sameOrder=int(sameOrder),order=','.join(u.split('/')[-1] for u in urls(s))))
for phase in ['fold/visual','fourth/review','guarded/review','pilot/confirm','pilot/partial','atomic/partial','atomic/fault']:
    d=read(root / phase / 'pixels.json')
    if phase=='atomic/fault':
        assert d['issues'] and all('/assets/activate-' in message or '404' in message for _,message in d['issues'])
    else:
        assert not d['issues']
    for s in d['results']:
        pixels.append(dict(stage=phase,**{**s,'pending':s.get('pending','')}))
print('FAILED style order checks by stage and group', Counter((s['stage'],s['group']) for s in cache if not s['sameOrder']))
save('navigation',cold)
save('paths',cache)
save('pixels',pixels)
summary=[]
pairs = {'pilot': ('ab', 6), 'third/h1': ('ae', 5), 'third/h2': ('ae', 5),
         'atomic': ('ag', 3), 'observe': ('ao', 3)}
for name,width,route in dict.fromkeys((s['stage'],s['width'],s['route']) for s in cold if s['stage'] in pairs):
    groups=[[s for s in cold if (s['stage'],s['width'],s['route'],s['group'])==(name,width,route,g) and s['run']>=0] for g in pairs[name][0]]
    assert [s['run'] for s in groups[0]]==[s['run'] for s in groups[1]]==list(range(pairs[name][1]))
    for metric in ['fcp','lcp','hydration','shifts','cssEnd']:
        x,y=[[s[metric] for s in samples] for samples in groups]
        diff=[round(j-i,5) for i,j in zip(x,y)]
        summary.append(dict(stage=name,width=width,route=route,metric=metric,
                            a=round(median(x),8),aMin=min(x),aMax=max(x),candidate=round(median(y),8),bMin=min(y),bMax=max(y),
                            delta=round(median(diff),5),deltaMin=min(diff),deltaMax=max(diff),faster=sum(v<0 for v in diff)))
save('pairs',summary)
