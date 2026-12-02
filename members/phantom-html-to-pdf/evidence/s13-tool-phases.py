import re,sys,collections
from datetime import datetime
def T(s): 
    h,m,x=s.split(':'); return int(h)*3600+int(m)*60+float(x)
shims={}   # shim pid -> dict
host2shim={}
for ln in open(sys.argv[1]):
    m=re.match(r'(\S+) (\w+)/(\d+) (.*)',ln.rstrip())
    if not m: continue
    t,role,pid,rest=T(m[1]),m[2],m[3],m[4]
    if role=='shim' and rest.startswith('start'): shims[pid]={'shim':t}
    elif role=='shim':
        mm=re.match(r'spawn node .*gb-host.js .*=> (\d+)',rest)
        if mm and pid in shims: host2shim[mm[1]]=pid; shims[pid]['spawn']=t
        if rest.startswith('exit code') and pid in shims: shims[pid]['shimexit']=t
    elif role=='host' and pid in host2shim:
        d=shims[host2shim[pid]]
        if rest.startswith('start'): d['host']=t
        elif rest=='acquire ok' or rest.startswith('acquire ok'): d['acq']=t
        elif rest.startswith('lease ok'): d['lease']=t
        elif rest.startswith('connect ok'): d['conn']=t
        elif rest.startswith('exit code'): d['hostexit']=t
rows=[]
for p,d in shims.items():
    if all(k in d for k in ('spawn','host','acq','lease','conn','hostexit','shimexit')):
        rows.append((d['shim'],[d['spawn']-d['shim'],d['host']-d['spawn'],d['acq']-d['host'],d['lease']-d['acq'],d['conn']-d['lease'],d['hostexit']-d['conn'],d['shimexit']-d['hostexit']]))
rows.sort()
print('short-lived spawns (dedicated-process): seconds per phase; columns = shim node startup->spawn host | host node startup | host requires->acquire ok | lease | connect | script run+render+exit | host exit->shim exit | total')
for s,r in rows: print(' '.join('%6.3f'%x for x in r),'| total %.3f'%sum(r))
import statistics
if rows:
    cols=list(zip(*[r for _,r in rows]))
    print('median ',' '.join('%6.3f'%statistics.median(c) for c in cols),'| total %.3f'%statistics.median([sum(r) for _,r in rows]))
