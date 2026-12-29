#!/usr/bin/env python3
"""Summarize frozen authored-neutral holdout, from existing engine harness.
Do not score physically ambiguous monochrome/halftone as known form counts.
"""
import argparse,json,hashlib
from pathlib import Path
ROOT=Path(__file__).resolve().parent
def rgb(v):return tuple(bytes.fromhex(v[1:]))
def match(inks,colors):
 own={}
 def assign(i,seen):
  a=rgb(inks[i])
  candidates=sorted((max(abs(x-y) for x,y in zip(a,rgb(c))),j) for j,c in enumerate(colors))
  for d,j in candidates:
   if d>10 or j in seen:continue
   seen.add(j)
   if j not in own or assign(own[j],seen):own[j]=i;return True
  return False
 for i in range(len(inks)):assign(i,set())
 return len(own),[inks[i] for i in range(len(inks)) if i not in own.values()]
def summarize(result,manifest):
 out=[]
 for c in manifest['cases']:
  rows=[r for r in result['rows'] if r['id']==c['id'] and 'checks'in r]
  d={'id':c['id'],'category':c['category'],'samples':{}}
  for r in rows:
   q=next(c1 for c1 in r['checks'] if c1['cap']==6)
   # Special exact cloth-match white/black route deliberately not exact count policy.
   expected=c['inks'] if c['id']!='gray-black-white' else ['#6d6d6d']
   n=len(expected)+int(c['fabric']!='#ffffff') if c['category']=='known-exact' and c['id']!='gray-black-white' else None
   matched,missing=match(expected,q['colors'])
   # Lossy/alpha author intent: missing independently supported source gray is a diagnostic
   # concern; no fixed physical form count assumption. Manual/unconfirmed allowed.
   d['samples'][r['sample']]={'status':q['status'],'count':q['count'],'confirmed':q['confirmed'],'colors':q['colors'],'codes':q['codes'],'ink_roles':[(x['role'],x['sourceHex'],x.get('whiteArtwork')) for x in q['inks']],
    'matched':matched,'missing':missing,'expectedExactForms':n,'exactConfirmedCorrect':n is not None and q['count']==n and q['confirmed'] and not missing,
    'wrongExactConfirmed':n is not None and q['confirmed'] and (q['count']!=n or bool(missing)),
    'capInvariant':r.get('capInvariant'),'ms':q['ms'],'unchanged':r.get('sourceUnchanged') and not q.get('mutated',False)}
  out.append(d)
 return out
def main():
 ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--result',required=True,type=Path);ap.add_argument('--compare',type=Path);ap.add_argument('--out',required=True,type=Path);args=ap.parse_args()
 manifest_path=ROOT/'check-screen-gray-plateau-frozen.json';m=json.loads(manifest_path.read_text())
 r=json.loads(args.result.read_text());rows=summarize(r,m)
 out={'manifestSha':hashlib.sha256(manifest_path.read_bytes()).hexdigest(),'engineManifestSha':r['engineManifestSha'],'rows':rows}
 if args.compare:
  other=summarize(json.loads(args.compare.read_text()),m);diff=[]
  for a,b in zip(other,rows):
   for sample,q in b['samples'].items():
    p=a['samples'].get(sample)
    if p is None:continue
    keys=['status','count','confirmed','colors','codes','ink_roles','missing','capInvariant']
    if any(p[k]!=q[k] for k in keys):
     diff.append({'id':a['id'],'sample':sample,'before':{k:p[k] for k in keys},'after':{k:q[k] for k in keys}})
  out['differences']=diff
 args.out.write_text(json.dumps(out,indent=2)+'\n')
if __name__=='__main__':main()
