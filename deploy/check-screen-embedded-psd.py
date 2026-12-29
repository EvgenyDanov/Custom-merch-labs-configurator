"""Research-only reader of RGB composite + named spot planes *in one PSD*.
Native center-point sampling, explicit recipe manifest (no automatic channel count).
Raw/RLE composites only, 8/16 bit PSD not PSB. No proprietary plugin or color calibration.
Outputs aggregate JSON; optional PRIVATE NPZ carries source/mask samples, never commit it.
"""
import argparse, io, json, struct, hashlib
from pathlib import Path
import numpy as np


def packbits(data, expected):
    out=bytearray(); p=0
    while p<len(data):
        n=data[p];p+=1
        if n<=127:
            count=n+1
            if p+count>len(data):raise ValueError('truncated RLE literal')
            out.extend(data[p:p+count]);p+=count
        elif n>=129:
            count=257-n
            if p>=len(data):raise ValueError('truncated RLE repeat')
            out.extend(bytes([data[p]])*count);p+=1
        if len(out)>expected:raise ValueError('oversized RLE row')
    if len(out)!=expected:raise ValueError('wrong RLE row length')
    return out


def resources_info(raw):
    p=0; blocks={}
    while p<len(raw):
        if p+12>len(raw):raise ValueError('truncated resource record')
        sig,rid=struct.unpack_from('>4sH',raw,p);p+=6
        if sig not in (b'8BIM',b'MeSa'):raise ValueError('invalid resource signature')
        n=raw[p];p+=(n+2)&~1
        if p+4>len(raw):raise ValueError('truncated resource length')
        size=struct.unpack_from('>I',raw,p)[0];p+=4
        if p+size>len(raw):raise ValueError('truncated resource block')
        if rid in (1006,1045,1007,1077,1039,1053):
            if rid in blocks:raise ValueError('ambiguous duplicate metadata block')
            blocks[rid]=raw[p:p+size]
        p+=(size+1)&~1
    names=[];p=0;b=blocks.get(1006,b'')
    while p<len(b):
        n=b[p];p+=1
        if p+n>len(b):raise ValueError('truncated Pascal alpha name')
        names.append(b[p:p+n].decode('latin1'));p+=n
    uni=[];p=0;b=blocks.get(1045,b'')
    while p<len(b):
        if p+4>len(b):raise ValueError('truncated Unicode alpha name')
        n=struct.unpack_from('>I',b,p)[0];p+=4
        if p+2*n>len(b):raise ValueError('truncated Unicode alpha name')
        uni.append(b[p:p+2*n].decode('utf-16-be').rstrip('\x00'));p+=2*n
    if uni and names and uni!=names:
        # Unicode names may be true localized spelling, preserve both. Channel
        # indexing is not changed by alt strings; reject ambiguous count.
        if len(uni)!=len(names):raise ValueError('name metadata count mismatch')
    display=[]
    if 1077 in blocks:
        b=blocks[1077]
        if len(b)<4 or struct.unpack_from('>I',b)[0]!=1 or (len(b)-4)%13:raise ValueError('unsupported new spot display metadata')
        for p in range(4,len(b),13):
            space,c1,c2,c3,c4,opacity,kind=struct.unpack_from('>6HB',b,p)
            display.append({'colorSpace':space,'rawColor16':[c1,c2,c3,c4],'displayOpacityPercent':opacity,'kind':kind})
    elif 1007 in blocks:
        b=blocks[1007]
        if len(b)%14:raise ValueError('unsupported old spot metadata')
        for p in range(0,len(b),14):
            space,c1,c2,c3,c4,opacity,kind,pad=struct.unpack_from('>6HBB',b,p)
            display.append({'colorSpace':space,'rawColor16':[c1,c2,c3,c4],'displayOpacityPercent':opacity,'kind':kind})
    ids=[]
    if 1053 in blocks:
        b=blocks[1053]
        if len(b)%4:raise ValueError('invalid alpha ID metadata')
        ids=list(struct.unpack(f'>{len(b)//4}I',b))
    icc={'present':1039 in blocks,'converted':False}
    if 1039 in blocks:
        b=blocks[1039];icc.update({'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()})
        try:
            from PIL import ImageCms
            profile=ImageCms.ImageCmsProfile(io.BytesIO(b));icc['description']=ImageCms.getProfileDescription(profile).strip()
        except Exception:icc['description']='profile metadata read unavailable'
    return {'names':uni or names,'pascalNames':names,'unicodeNames':uni,'display':display,'channelIds':ids,'icc':icc}


def read_embedded_psd(path,side=768):
    total=path.stat().st_size
    if total>1_500_000_000:raise ValueError('PSD byte cap')
    with path.open('rb') as f:
        def read(n):
            b=f.read(n)
            if len(b)!=n:raise ValueError('truncated PSD')
            return b
        def u32():return struct.unpack('>I',read(4))[0]
        sig,version,_,count,h,w,depth,mode=struct.unpack('>4sH6sHIIHH',read(26))
        if (sig,version)!=(b'8BPS',1) or mode!=3 or depth not in (8,16) or not 4<=count<=24 or not 1<=w<=30000 or not 1<=h<=30000 or w*h>100_000_000:raise ValueError('unsupported RGB+spot PSD header')
        color=u32();f.seek(color,1);n=u32()
        if n>16_000_000:raise ValueError('resource cap')
        meta=resources_info(read(n)); names=meta['names']; display=meta['display']
        # All extras must be explicitly named Spot channels. Never mistake
        # transparency alpha for a film. This narrowly supports in-file RGB+spot.
        if len(names)!=count-3 or len(display)!=count-3 or any(x['kind']!=2 for x in display):raise ValueError('extra channels not verified as named spot planes')
        if meta['channelIds'] and len(meta['channelIds'])!=len(names):raise ValueError('channel ID count mismatch')
        layers=u32();layer_start=f.tell();layer_count=None
        if layers>=6:
            layer_info=u32()
            if layer_info>=2:layer_count=struct.unpack('>h',read(2))[0]
        if layer_start+layers>total:raise ValueError('truncated layers')
        f.seek(layer_start+layers)
        compression=struct.unpack('>H',read(2))[0]
        row_bytes=w*(depth//8)
        if compression==1:
            lengths=np.frombuffer(read(h*count*2),dtype='>u2').astype(np.int64);offsets=np.r_[0,np.cumsum(lengths)]
        elif compression!=0:raise ValueError('unsupported composite compression')
        start=f.tell()
        expected=int(offsets[-1]) if compression==1 else count*h*row_bytes
        if start+expected>total:raise ValueError('truncated composite planes')
        sy=min(h,max(1,round(side*h/max(w,h))));sx=min(w,max(1,round(side*w/max(w,h))))
        yy=np.floor((np.arange(sy)+.5)*h/sy).astype(int);xx=np.floor((np.arange(sx)+.5)*w/sx).astype(int)
        out=np.empty((sy,sx,count),dtype=np.float32)
        for c in range(count):
            for i,y in enumerate(yy):
                k=c*h+int(y)
                if compression==1:
                    f.seek(start+int(offsets[k]));b=packbits(read(int(lengths[k])),row_bytes)
                else:
                    f.seek(start+k*row_bytes);b=read(row_bytes)
                row=np.frombuffer(b,dtype='>u2' if depth==16 else 'u1');out[i,:,c]=row[xx]/(65535 if depth==16 else 255)
        return out,{'size':[w,h],'depth':depth,'sampleShape':[sy,sx],'compositeChannels':count,'colorMode':'RGB','compression':compression,'layerCountSigned':layer_count,'sourceAlpha':False,'registration':'all native composite planes share PSD canvas and identical point coordinates','sourceInterpretation':'in-file composite RGB; not independently verified pre-separation pristine artwork',**meta}


def corr(a,b):
    a=np.asarray(a,dtype=np.float64).ravel();b=np.asarray(b,dtype=np.float64).ravel()
    return float(np.corrcoef(a,b)[0,1]) if np.std(a)>1e-8 and np.std(b)>1e-8 else None

def summarize(data,meta,routes,substrates,artwork_region=None):
    names=meta['names'];report=[];density=1-data[...,3:];rgb=data[...,:3];alpha=np.ones(rgb.shape[:2],dtype=np.float32)
    # Explicit human-verified rectangular scope excludes printing calibration
    # bars/registration marks. Never infer a source per-pixel knockout.
    box=[0,0,1,1] if artwork_region is None else artwork_region
    if not isinstance(box,list) or len(box)!=4 or not all(isinstance(v,(int,float)) and np.isfinite(v) and 0<=v<=1 for v in box) or not box[0]<box[2] or not box[1]<box[3]:raise ValueError('invalid explicit artwork region')
    h,w=alpha.shape;yy,xx=np.indices((h,w));region=((xx+.5)/w>=box[0])&((xx+.5)/w<box[2])&((yy+.5)/h>=box[1])&((yy+.5)/h<box[3])
    # PSD spot density semantics are black=included. Shirt reference channels
    # provide an additional in-file polarity cross-check; not production forms.
    shirts=[]
    for i in substrates:
        if not isinstance(i,int) or not 0<=i<len(names):raise ValueError('invalid substrate index')
        q=density[...,i]; shirts.append({'index':i,'name':names[i],'meanDensity':float(q.mean()),'fullOver95':float((q>.95).mean())})
    if not shirts or min(x['fullOver95'] for x in shirts)<.95:raise ValueError('shirt reference cannot establish black-included polarity')
    routeids=set();private=None
    for route in routes:
        rid=route['id'];sel=route['selected'];idx=[x['index'] for x in sel];roles=[x['role'] for x in sel]
        if rid in routeids or len(idx)!=len(set(idx)) or not idx or any(not isinstance(i,int) or not 0<=i<len(names) or i in substrates for i in idx):raise ValueError('invalid explicit route selection')
        routeids.add(rid);m=density[...,idx];active=(m.max(-1)>.05)&region
        if active.sum()<300:raise ValueError('insufficient active native points')
        mm=m[active];rr=rgb[active];l=rr@np.array([.2126,.7152,.0722]);chroma=rr.max(-1)-rr.min(-1)
        nonwhite=[i for i,k in enumerate(roles) if k not in ('underbase-white','highlight-white')]
        chromaidx=[i for i,k in enumerate(roles) if k=='chromatic-ink']
        pairs=[];channels=[]
        for i,k in enumerate(idx):
            q=mm[:,i];channels.append({'index':k,'name':names[k],'role':roles[i],'meanDensity':float(q.mean()),'support5':float((q>.05).mean()),'support20':float((q>.20).mean()),'lumaCorr':corr(q,l),'chromaCorr':corr(q,chroma),'previewDisplay':meta['display'][k]})
            for j in range(i):
                other=mm[:,j];pairs.append({'indices':[idx[j],k],'a':names[idx[j]],'b':names[k],'densityContainment':float(np.minimum(q,other).sum()/max(1e-8,min(q.sum(),other.sum())))})
        overlap=lambda ix:float(((mm[:,ix]>.10).sum(-1)>1).mean()) if len(ix)>=2 else None
        report.append({'id':rid,'substrate':route['substrate'],'selectionEvidence':route['selectionEvidence'],'selectedCandidateFormCount':len(idx),'activeNativePoints':int(active.sum()),'activeFractionCanvas':float(active.mean()),'activeFractionArtworkRegion':float(active.sum()/region.sum()),'densityPolarity':'black-included (1 minus stored sample), verified with full shirt references','selectedChannels':channels,'otherIndices':[i for i in range(len(names)) if i not in idx],
           'multipleAllOver10':overlap(list(range(len(idx)))),'multipleNonwhiteOver10':overlap(nonwhite),'multipleChromaticOver10':overlap(chromaidx),'meanConcurrentAllOver10':float((mm>.1).sum(-1).mean()),'oracleExclusiveDensityMaeLowerBound8':float((mm.sum(-1)-mm.max(-1)).mean()/len(idx)*255),'pairwiseDensityContainment':pairs})
        if private is None:private={'rgb':rgb,'alpha':alpha,'active':active,'masks':density,'names':np.array(names),'selected_indices':np.array(idx),'selected_roles':np.array(roles),'selected_route':np.array(rid),'artwork_region':region,'source_roi':region}
    alternatives=[]
    vi=[i for i,n in enumerate(names) if 'underbase' in n.lower()]
    for i in range(len(vi)):
        for j in range(i):
            a,b=density[...,vi[j]],density[...,vi[i]];alternatives.append({'indices':[vi[j],vi[i]],'meanAbsDensityDifference8':float(np.mean(np.abs(a-b))*255),'differentU8Fraction':float((np.abs(a-b)>.5/255).mean()),'correlation':corr(a,b),'densityContainment':float(np.minimum(a,b).sum()/max(1e-8,min(a.sum(),b.sum()))),'artworkRegionMeanAbsDensityDifference8':float(np.mean(np.abs(a[region]-b[region]))*255),'artworkRegionCorrelation':corr(a[region],b[region])})
    return {'shirtReferences':shirts,'artworkRegionNormalizedXYXY':box,'artworkRegionEvidence':'explicit manifest rectangle; checked source/artwork vs technical marks; no per-pixel knockout' if artwork_region is not None else 'whole canvas; technical marks may be present','routes':report,'underbaseAlternatives':alternatives},private


def file_sha256(path):
    digest=hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda:stream.read(1_048_576),b''):digest.update(chunk)
    return digest.hexdigest()

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('manifest',type=Path);p.add_argument('--out',type=Path,required=True);p.add_argument('--private-samples-dir',type=Path);p.add_argument('--side',type=int,default=768,choices=(256,512,768,1024));a=p.parse_args()
    jobs=json.loads(a.manifest.read_text());out=[];seen=set()
    if not isinstance(jobs,list) or not 1<=len(jobs)<=30:raise ValueError('manifest job count')
    for job in jobs:
        ident=job['id']
        if not ident or not all(c.isalnum() or c in '-_' for c in ident) or ident in seen:raise ValueError('invalid job id')
        seen.add(ident);path=(a.manifest.parent/job['path']).resolve()
        data,meta=read_embedded_psd(path,a.side);result,private=summarize(data,meta,job['routes'],job['substrateIndices'],job.get('artworkRegion'))
        row={'id':ident,'metadata':meta,'fileSha256':file_sha256(path),**result};out.append(row)
        if a.private_samples_dir:
            a.private_samples_dir.mkdir(parents=True,exist_ok=True);np.savez_compressed(a.private_samples_dir/f'{ident}-sample.npz',**private)
        print(ident,meta['size'],[(r['id'],r['selectedCandidateFormCount'],round(r['multipleAllOver10'],3),round(r['multipleNonwhiteOver10'],3) if r['multipleNonwhiteOver10'] is not None else None) for r in result['routes']],flush=True)
    a.out.write_text(json.dumps({'caveat':'same-file native digital points only, explicit hypothetical route choices, neither physical form count nor actual executed print order certified; display opacity and color metadata are not calibrated pigment','jobs':out},indent=2,ensure_ascii=False,allow_nan=False))
if __name__=='__main__':main()
