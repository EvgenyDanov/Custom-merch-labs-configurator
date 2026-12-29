"""Bounded native point sampling of explicitly identified RGB+alpha PSD layers.
Research diagnostic only; Photoshop PSD, raw/RLE 8/16-bit. No plugin code.
Layer records validated; same global canvas coordinates as embedded spot sampling.
Private NPZ output optional; do not commit source/mask samples.
"""
import argparse,struct,json,hashlib,io
from pathlib import Path
import importlib.util
import numpy as np
from PIL import Image,ImageCms
# use generic shared parser, path supplied for standalone prototype or adjacent repo

def load_helper(path):
 spec=importlib.util.spec_from_file_location('embedded',path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m

def parse_layer_records(f,helper):
 def read(n):
  b=f.read(n)
  if len(b)!=n:raise ValueError('truncated PSD data')
  return b
 def u32():return struct.unpack('>I',read(4))[0]
 sig,ver,_,count,h,w,depth,mode=struct.unpack('>4sH6sHIIHH',read(26))
 if (sig,ver)!=(b'8BPS',1) or depth not in (8,16) or mode!=3 or not 1<=w<=30000 or not 1<=h<=30000 or w*h>100_000_000:raise ValueError('unsupported layer source header')
 n=u32();f.seek(n,1);nr=u32()
 if nr>16_000_000:raise ValueError('resources too large')
 resources=read(nr);meta=helper.resources_info(resources);icc=None;p=0
 while p+12<=len(resources):
  s,rid=struct.unpack_from('>4sH',resources,p);p+=6;p+=(resources[p]+2)&~1;n=struct.unpack_from('>I',resources,p)[0];p+=4
  if rid==1039:icc=resources[p:p+n]
  p+=(n+1)&~1
 outer=u32();outer_start=f.tell();inner=u32();inner_start=f.tell()
 if inner<2 or inner>outer:raise ValueError('invalid layer info size')
 signed_count=struct.unpack('>h',read(2))[0];layers=[]
 if not 1<=abs(signed_count)<=256:raise ValueError('unsupported layer count')
 for i in range(abs(signed_count)):
  top,left,bottom,right=struct.unpack('>4i',read(16));n=struct.unpack('>H',read(2))[0]
  if n>64:raise ValueError('too many layer channels')
  ch=[{'id':k,'size':sz} for k,sz in (struct.unpack('>hI',read(6)) for j in range(n))]
  sig,blend=read(4),read(4);opacity,clip,flags,fill=struct.unpack('>4B',read(4));e=u32()
  if e>20_000_000:raise ValueError('layer extra metadata cap')
  extra=read(e);p=0
  for k in range(2):
   if p+4>len(extra):raise ValueError('truncated layer extras')
   n=struct.unpack_from('>I',extra,p)[0];p+=4+n
  if p>=len(extra):raise ValueError('truncated layer name')
  n=extra[p];name=extra[p+1:p+1+n].decode('latin1');p+=((1+n+3)//4)*4
  while p+12<=len(extra):
   s,key=struct.unpack_from('>4s4s',extra,p);size=struct.unpack_from('>I',extra,p+8)[0];p+=12;d=extra[p:p+size];p+=(size+1)&~1
   if key==b'luni' and len(d)>=4:
    L=struct.unpack_from('>I',d)[0]
    if len(d)<4+2*L:raise ValueError('truncated Unicode layer name')
    name=d[4:4+2*L].decode('utf-16-be',errors='strict')
  layers.append({'index':i,'name':name,'rectYX':[top,left,bottom,right],'visible':not bool(flags&2),'opacity8':opacity,'blend':blend.decode('latin1'),'channels':ch})
 offset=f.tell()
 for layer in layers:
  for ch in layer['channels']:
   ch['offset']=offset;offset+=ch['size']
 if offset>inner_start+inner or inner_start+inner>outer_start+outer:raise ValueError('layer channels exceed declared section')
 return {'sizeWH':[w,h],'depth':depth,'layerCountSigned':signed_count,'layers':layers,'icc':meta['icc']},icc

def sample_layer(path,helper,index,side=768):
 if path.stat().st_size>1_500_000_000:raise ValueError('PSD byte cap')
 with path.open('rb') as f:
  meta,icc=parse_layer_records(f,helper);w,h=meta['sizeWH'];depth=meta['depth']
  if not 0<=index<len(meta['layers']):raise ValueError('layer index out of bounds')
  layer=meta['layers'][index];top,left,bottom,right=layer['rectYX'];lh,lw=bottom-top,right-left
  if not 1<=lh<=30000 or not 1<=lw<=30000 or lh*lw>100_000_000:raise ValueError('layer dimensions invalid')
  channels={x['id']:x for x in layer['channels']}
  if not all(k in channels for k in (0,1,2)):raise ValueError('selected layer lacks RGB')
  sy=min(h,max(1,round(side*h/max(w,h))));sx=min(w,max(1,round(side*w/max(w,h))))
  yy=np.floor((np.arange(sy)+.5)*h/sy).astype(int);xx=np.floor((np.arange(sx)+.5)*w/sx).astype(int)
  yi=np.flatnonzero((yy>=top)&(yy<bottom));xi=np.flatnonzero((xx>=left)&(xx<right));ly=yy[yi]-top;lx=xx[xi]-left
  out=np.zeros((sy,sx,4),np.float32);row_bytes=lw*(depth//8)
  for ci,k in enumerate((0,1,2,-1)):
   if k==-1 and k not in channels:out[np.ix_(yi,xi,[3])]=1;continue
   ch=channels[k];data_start=ch['offset'];data_end=data_start+ch['size'];f.seek(data_start);comp=struct.unpack('>H',f.read(2))[0]
   if comp==1:
    lengths=np.frombuffer(f.read(lh*2),dtype='>u2').astype(np.int64);offsets=np.r_[0,np.cumsum(lengths)];start=f.tell()
    if start+int(offsets[-1])>data_end:raise ValueError('layer row table exceeds channel size')
   elif comp==0:
    start=f.tell()
    if start+lh*row_bytes>data_end:raise ValueError('layer raw channel too short')
   else:raise ValueError('unsupported layer channel compression')
   for pos,y in zip(yi,ly):
    if comp==1:f.seek(start+int(offsets[y]));b=helper.packbits(f.read(int(lengths[y])),row_bytes)
    else:f.seek(start+int(y)*row_bytes);b=f.read(row_bytes)
    row=np.frombuffer(b,dtype='>u2' if depth==16 else 'u1');out[pos,xi,ci]=row[lx]/(65535 if depth==16 else 255)
  srgb=None
  if icc:
   try:
    im=Image.fromarray(np.rint(out[...,:3]*255).astype(np.uint8),'RGB');srgb=np.asarray(ImageCms.profileToProfile(im,ImageCms.ImageCmsProfile(io.BytesIO(icc)),ImageCms.createProfile('sRGB'),outputMode='RGB'),np.float32)/255
   except Exception:pass
  return out,srgb,{'sourceLayer':layer,'referenceCanvasSize':[w,h],'sampleShape':[sy,sx],'sourceICC':meta['icc'],'srgbConversionAvailable':srgb is not None,'layers':[{'index':y['index'],'name':y['name'],'rectYX':y['rectYX'],'visible':y['visible'],'opacity8':y['opacity8'],'blend':y['blend']} for y in meta['layers']]}

def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('psd',type=Path);p.add_argument('--helper',type=Path,default=Path(__file__).with_name('check-screen-embedded-psd.py'));p.add_argument('--layer',type=int,required=True);p.add_argument('--side',type=int,choices=(256,512,768,1024),default=768);p.add_argument('--out',type=Path,required=True);p.add_argument('--private-samples',type=Path);a=p.parse_args();h=load_helper(a.helper)
 layer,srgb,meta=sample_layer(a.psd,h,a.layer,a.side);a.out.write_text(json.dumps(meta,indent=2,ensure_ascii=False))
 if a.private_samples:
  data,spots=h.read_embedded_psd(a.psd,a.side);v={'rgb':layer[...,:3],'alpha':layer[...,3],'masks':1-data[...,3:],'names':spots['names'],'embedded_rgb':data[...,:3]}
  if srgb is not None:v['rgb_srgb']=srgb
  np.savez_compressed(a.private_samples,**v)
if __name__=='__main__':main()
