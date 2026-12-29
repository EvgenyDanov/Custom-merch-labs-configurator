"""Generate private point sample from authorized native PSD cache for TS tests.
Never commit output (source tone/actual plate density pixels)."""
import numpy as np,json,argparse
from pathlib import Path
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--samples-dir',type=Path,required=True);p.add_argument('--out',type=Path,required=True);args=p.parse_args();src=args.samples_dir.resolve()
out=[]
for n in ('Face','Panther','Propeller'):
 z=np.load(src/f'{n}-sample.npz',allow_pickle=False)
 g=np.floor((z['rgb']*255) @ np.array([.2126,.7152,.0722])+.5).astype(np.uint8)
 active=z['active'] & (z['alpha']>.94)
 # deterministic coordinate decimation, separate held-out spatial quarter.
 y,x=np.indices(g.shape);h,w=g.shape
 ok=active & (y%4==0)&(x%4==0)&((y*4//h+2*(x*4//w))%4==0)
 d=np.rint(z['masks'][...,1:][ok]*255).astype(np.uint8)
 roles=['light-midtone','dark-gray','black'] if n!='Propeller' else ['white-base','light-midtone','dark-gray','black']
 out.append({'name':n,'recipe':'light-neutral' if n!='Propeller' else 'dark-neutral','roles':roles,'tone':g[ok].tolist(),'actual':d.tolist()})
args.out.write_text(json.dumps(out))
