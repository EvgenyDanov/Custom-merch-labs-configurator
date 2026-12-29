"""Offline diagnostic: explicit local source manifest, never store source pixels.
Manifest maps short identifiers to paths. Generate three independent synthetic
controls, optional repeated photo controls; process RGBA before source resizing.
No worker group geometry, source matte removal or inferred physical ink count."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import tempfile
import numpy as np
from PIL import Image

def gray(a, alpha=255):
    a=np.clip(a,0,255).astype('uint8')
    alpha=np.broadcast_to(alpha,a.shape).astype('uint8')
    return Image.fromarray(np.stack([a,a,a,alpha],-1))

def sources(paths, repeated):
    imgs={}
    for k,p in paths.items():
        if not re.fullmatch(r'[A-Za-z0-9_-]+', k):
            raise ValueError(f'Invalid short identifier {k}')
        with Image.open(p) as im:
            if im.width*im.height>25_000_000:
                raise ValueError('Source exceeds diagnostic bound')
            imgs[k]=im.convert('RGBA')
    n=768;y,x=np.mgrid[:n,:n]
    imgs['ramp']=gray(np.clip(20+240*x/n,77,184))
    imgs['alpha-ramp']=gray(np.full((n,n),184),np.clip(x*255/n,0,255))
    imgs['halftone']=gray(np.where((x%9-4)**2+(y%9-4)**2<16*x/n,184,0))
    for k in repeated:
        im=imgs[k].copy();im.thumbnail((350,350),Image.Resampling.LANCZOS)
        c=Image.new('RGBA',(im.width*2,im.height*2))
        for j in range(2):
            for i in range(2):c.paste(im,(i*im.width,j*im.height))
        imgs['Repeated-'+k]=c
    return imgs

def run(paths,repeated,root):
    with tempfile.TemporaryDirectory(prefix='screen-gray-rotation-') as tmp:
        for k,im in sources(paths,repeated).items():
            for angle in [0,11,27,45]:
                rot=im if angle==0 else im.rotate(angle,Image.Resampling.BICUBIC,expand=True,fillcolor=(0,0,0,0))
                for res in [256,512,768]:
                    c=rot.copy();c.thumbnail((res,res),Image.Resampling.LANCZOS)
                    c.save(Path(tmp)/f'{k}-{angle}-{res}.png')
        process=subprocess.run(['node','--import','tsx',str(root/'deploy/check-screen-gray-plateau-rotation.mts'),tmp],cwd=root,text=True,stdout=subprocess.PIPE,check=True)
    rows=[json.loads(line) for line in process.stdout.splitlines()]
    return aggregate(rows)

def aggregate(rows):
    results={}
    for row in rows:
        k,ang,res=row['f'][:-4].rsplit('-',2)
        results.setdefault(k,[]).append({'angle':int(ang),'maxSide':int(res),'width':row['w'],'height':row['h'],'modes':row['m']})
    for k in results:results[k].sort(key=lambda q:(q['angle'],q['maxSide']))
    return {'method':'RGBA native bicubic rotate-expand (transparent exterior), Lanczos source-fit, frozen TS plateau helper; no worker geometry/fabric/physical inference',
            'cases':results,'probeCount':len(rows)}
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest',type=Path)
    parser.add_argument('--repeat',nargs='*',default=[])
    args=parser.parse_args()
    paths=json.loads(args.manifest.read_text())
    if not isinstance(paths,dict) or not 1<=len(paths)<=24:raise ValueError('Expected 1..24 source identifiers and local paths')
    print(json.dumps(run(paths,args.repeat,Path(__file__).resolve().parents[1]),ensure_ascii=False,indent=2))
if __name__=='__main__':main()
