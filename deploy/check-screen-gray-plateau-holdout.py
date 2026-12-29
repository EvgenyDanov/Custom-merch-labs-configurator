#!/usr/bin/env python3
"""Frozen synthetic author-intent controls for neutral plateaus vs tonal ramps.
Reference digital ink identities are not unique physical plate counts for
continuous and lossy sources. No input from the engine or user artwork.
"""
import argparse, hashlib, json
from pathlib import Path
import numpy as np
from PIL import Image
W,H=792,704
Y,X=np.mgrid[:H,:W];u=(X+.5)/W;v=(Y+.5)/H
def oval(cx,cy,rx,ry):return ((u-cx)/rx)**2+((v-cy)/ry)**2<=1
def shape(rgb,alpha,mask,c,a=255):
 rgb[mask]=c;alpha[mask]=a if np.isscalar(a) else a[mask]
def blank():return np.broadcast_to(np.array([73,105,159],np.uint8),(H,W,3)).copy(),np.zeros((H,W),np.uint8)
def sha(x):return hashlib.sha256(x).hexdigest()
def cases():
 def pack(id,rgb,alpha,expected,fabric,category='known-exact',encoding='png',quality=84,notes=''):
  return dict(id=id,rgb=rgb,alpha=alpha,inks=expected,fabric=fabric,category=category,encoding=encoding,quality=quality,notes=notes)
 for j,fabric in enumerate(['#ffffff','#151515']):
  rgb,a=blank();shape(rgb,a,oval(.29,.48,.21,.34),[68]*3);shape(rgb,a,oval(.71,.52,.21,.34),[170]*3)
  yield pack('gray-islands-'+str(j),rgb,a,['#444444','#aaaaaa'],fabric)
  rgb,a=blank();m=oval(.5,.5,.38,.42)
  shape(rgb,a,m& (u<.51),[103,102,101]);shape(rgb,a,m&(u>=.51),[163,162,161])
  yield pack('gray-adjacent-'+str(j),rgb,a,['#676665','#a3a2a1'],fabric)
  rgb,a=blank();m=(u>.09)&(u<.91)&(v>.12)&(v<.87);shape(rgb,a,m,[50]*3)
  shape(rgb,a,m&(v>.44),[137]*3);shape(rgb,a,(np.abs(Y-H*.61)<1.6)&(u>.25)&(u<.76),[194]*3)
  yield pack('gray-fine-'+str(j),rgb,a,['#323232','#898989','#c2c2c2'],fabric,notes='intentional separately drawn 3px stroke')
  rgb,a=blank();m=oval(.5,.5,.43,.38);shape(rgb,a,m,[132]*3)
  shape(rgb,a,m&((u+v)<.97),[86]*3);shape(rgb,a,m&oval(.48,.4,.048,.045),[157]*3)
  yield pack('gray-close-'+str(j),rgb,a,['#565656','#848484','#9d9d9d'],fabric,notes='close but digital author intended separately drawn gray')
 for j in range(2):
  rgb=np.full((H,W,3),[9,9,9] if j==0 else [241,241,241],np.uint8);a=np.full((H,W),255,np.uint8)
  m=oval(.5,.51,.4,.37);shape(rgb,a,m,[177,177,177]);shape(rgb,a,oval(.46,.51,.28,.23),[72,73,71])
  shape(rgb,a,oval(.53,.60,.075,.09),[117,118,116])
  yield pack('gray-lossy-'+str(j),rgb,a,['#090909' if j==0 else '#f1f1f1','#b1b1b1','#484947','#757674'],'#151515' if j==0 else '#ffffff',category='known-lossy-intent',encoding='jpeg',quality=78 if j==0 else 91,notes='independent neutral plateaus with lossy edges; count may be manual')
 # One authored gray, binary distress plus genuine other gray in a broad island.
 rgb,a=blank();rng=np.random.default_rng(1284);m=oval(.45,.5,.36,.38);m &= ((X+2*Y)%17<12)&(rng.random((H,W))>.09)
 shape(rgb,a,m,[91]*3);shape(rgb,a,oval(.75,.72,.10,.08),[167]*3)
 yield pack('gray-distressed-two',rgb,a,['#5b5b5b','#a7a7a7'],'#151515',notes='real second gray distinct from holes')
 rgb,a=blank();m=oval(.5,.5,.4,.39);a1=np.uint8(np.rint(np.clip(.4+.56*np.sin(u*6)*np.cos(v*4),.15,1)*255))
 shape(rgb,a,m,[93]*3,a1);shape(rgb,a,oval(.68,.46,.085,.11),[176]*3)
 yield pack('gray-alpha-two',rgb,a,['#5d5d5d','#b0b0b0'],'#ffffff',category='known-alpha-intent',notes='one variable-density gray and a distinct opaque second')
 # Continuous-tone sources: latent digital graphic may represent one screened ink
 # or multiple pigments. Neither a large range of L nor author history implies unique forms.
 for j,fabric in enumerate(['#ffffff','#151515']):
  rgb,a=blank();m=oval(.5,.5,.39,.39);c=np.uint8(np.rint(45+155*np.clip((u-.1)/.8,0,1)));rgb[m]=np.repeat(c[...,None],3,axis=-1)[m];a[m]=255
  yield pack('gray-smooth-'+str(j),rgb,a,[],fabric,category='ambiguous-tonal')
  rgb,a=blank();m=oval(.5,.5,.42,.42);rng=np.random.default_rng(927+j)
  d=(.5+.25*np.sin(u*14+v*6)+.14*np.cos(v*17-u*9)+.09*np.sin(u*69+v*43)+.049*rng.normal(size=(H,W)))
  c=np.uint8(np.rint(25+205*np.clip(d,0,1)));rgb[:]=np.repeat(c[...,None],3,axis=-1);a[:]=255
  yield pack('gray-optical-'+str(j),rgb,a,[],fabric,category='ambiguous-tonal',encoding='jpeg' if j else 'png')
 rgb,a=blank();m=oval(.5,.5,.41,.38);shape(rgb,a,m,[111]*3)
 shape(rgb,a,m&((X+Y)%9<2),[125]*3)
 yield pack('gray-ordered-halftone',rgb,a,[],'#ffffff',category='ambiguous-tonal',notes='regular chromatically neutral fine texture; no unique pigment interpretation')
 # A fabric-matched black background alongside neutral, with white source underbase artwork.
 rgb,a=blank();m=oval(.5,.5,.42,.42);shape(rgb,a,m,[0]*3);shape(rgb,a,m&(u<.46),[109]*3);shape(rgb,a,m&(u>.59),[255]*3)
 yield pack('gray-black-white',rgb,a,['#000000','#6d6d6d','#ffffff'],'#000000',notes='black source may use fabric; white merges underbase; do not treat as fixed count')
def main():
 ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--dir',required=True,type=Path);ap.add_argument('--manifest',required=True,type=Path);args=ap.parse_args();args.dir.mkdir(parents=True,exist_ok=True)
 out=[]
 for c in cases():
  rgb,a=c.pop('rgb'),c.pop('alpha');im=Image.fromarray(np.dstack((rgb,a)));p=args.dir/(c['id']+('.jpg' if c['encoding']=='jpeg' else '.png'))
  if c['encoding']=='jpeg':im.convert('RGB').save(p,quality=c['quality'],subsampling=0)
  else:im.save(p)
  out.append({**c,'w':W,'h':H,'sourceSha':sha(p.read_bytes()),'rgbaSha':sha(np.array(Image.open(p).convert('RGBA')).tobytes())})
 args.manifest.write_text(json.dumps({'schema':1,'cases':out},indent=2)+'\n')
if __name__=='__main__':main()
