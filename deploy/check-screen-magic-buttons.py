"""Research-only: compare public/source-authorized PSD originals and multichannel spot files.

Reads composite planes at identical native coordinates. No Photoshop/plugin installation
or execution, no print pricing or color calibration. Install numpy and psd-tools in an
isolated Python environment for RLE support. The input JSON is a list of
{"id": "...", "original": "...", "separation": "..."} with local paths, relative to
the manifest. Data are never uploaded; output contains metrics and channel names only.
"""
import argparse
import json
from pathlib import Path
import struct
import numpy as np


def read_psd(path, side=768):
    with path.open("rb") as stream:
        def read(n):
            value = stream.read(n)
            if len(value) != n:
                raise ValueError("truncated PSD")
            return value
        def u32():
            return struct.unpack(">I", read(4))[0]
        signature, version, _, count, height, width, depth, mode = struct.unpack(">4sH6sHIIHH", read(26))
        if (signature, version) != (b"8BPS", 1) or depth not in (8, 16) or not 1 <= count <= 16 or not 1 <= width <= 30_000 or not 1 <= height <= 30_000 or not 1 <= width*height <= 100_000_000:
            raise ValueError("unsupported PSD header")
        stream.seek(u32(), 1)
        n = u32()
        if n > 16_000_000:
            raise ValueError("oversized image resources")
        resources = read(n)
        pos, names = 0, []
        while pos+12 <= len(resources):
            _, rid = struct.unpack_from(">4sH", resources, pos)
            pos += 6
            pos += (resources[pos]+2) & ~1
            size = struct.unpack_from(">I", resources, pos)[0]
            pos += 4
            if pos+size > len(resources):
                raise ValueError("truncated image resource")
            if rid == 1006:
                q = pos
                while q < pos+size:
                    length = resources[q]
                    q += 1
                    if q+length > pos+size:
                        raise ValueError("truncated channel name")
                    names.append(resources[q:q+length].decode("latin1"))
                    q += length
            pos += (size+1) & ~1
        stream.seek(u32(), 1)
        compression = struct.unpack(">H", read(2))[0]
        row_size = width*(depth//8)
        sy = min(height, max(1, round(side*height/max(width,height))))
        sx = min(width, max(1, round(side*width/max(width,height))))
        yy = ((np.arange(sy)+.5)*height/sy).astype(int)
        xx = ((np.arange(sx)+.5)*width/sx).astype(int)
        if compression == 1:
            from psd_tools.compression import _rle
            lengths = np.frombuffer(read(2*height*count), dtype=">u2").astype(np.int64)
            offsets = np.r_[0,np.cumsum(lengths)]
        elif compression != 0:
            raise ValueError("only raw and RLE composites supported")
        start = stream.tell()
        output = np.empty((sy,sx,count), dtype=np.float32)
        for k in range(count):
            for iy, y in enumerate(yy):
                index = k*height+y
                if compression == 1:
                    stream.seek(start+int(offsets[index]))
                    raw = _rle.decode(read(int(lengths[index])), row_size)
                else:
                    stream.seek(start+index*row_size)
                    raw = read(row_size)
                row = np.frombuffer(raw, dtype=">u2" if depth == 16 else "u1")
                output[iy,:,k] = row[xx]/(65535 if depth == 16 else 255)
        return output, {"width":width,"height":height,"depth":depth,"mode":mode,"names":names,"compression":compression}


def cross_validation(rgb, target, positions):
    y = rgb @ np.array([.2126,.7152,.0722])
    c = rgb.max(axis=1)-rgb.min(axis=1)
    h = (np.arctan2(np.sqrt(3)*(rgb[:,1]-rgb[:,2]),2*rgb[:,0]-rgb[:,1]-rgb[:,2])/(2*np.pi)+1)%1
    light=np.minimum((y*18).astype(int),17)
    hue=np.minimum((h*12).astype(int),11)
    saturation=np.minimum((c*8).astype(int),7)
    folds=((positions[:,0]//64)*5+positions[:,1]//64)%5
    output={}
    for name,key in {"tone":light,"color":hue*8+saturation,"tone_color":(light*12+hue)*8+saturation}.items():
        error=np.zeros(target.shape[1])
        for fold in range(5):
            train=folds!=fold
            test=~train
            if not train.any() or not test.any():
                raise ValueError("insufficient disjoint spatial blocks")
            count=np.bincount(key[train],minlength=int(key.max())+1)
            pred=np.stack([np.bincount(key[train],weights=target[train,j],minlength=len(count)) for j in range(target.shape[1])],1)/np.maximum(count[:,None],1)
            test_pred=pred[key[test]]
            test_pred[count[key[test]]==0]=target[train].mean(axis=0)
            error+=np.abs(target[test]-test_pred).sum(axis=0)
        output[name]=round(float(error.mean()/len(target)*255),3)
    return output


def compare(original,separation,side=768):
    source, a = read_psd(original,side)
    plate, b = read_psd(separation,side)
    if a["mode"]!=3 or source.shape[-1] not in (3,4) or b["mode"]!=7 or (a["width"],a["height"])!=(b["width"],b["height"]) or plate.shape[-1]!=len(b["names"]) or b["names"][0].lower()!="background":
        raise ValueError("unverified pair, grid or channel order")
    density=1-plate
    if density[:,:,0].mean()<.95:
        raise ValueError("background plate does not establish black=included polarity")
    active=density[:,:,1:].max(axis=2)>.05
    if source.shape[-1]==4:
        if a["names"] != ["Transparency"]:
            raise ValueError("source extra channel not verified as transparency")
        active &= source[:,:,3]>.95
    rgb=source[:,:,:3][active]
    m=density[:,:,1:][active]
    if len(m)<300:
        raise ValueError("insufficient active native samples")
    names=b["names"][1:]
    nonwhite=[i for i,n in enumerate(names) if n.strip().lower()!="white"]
    y=rgb@np.array([.2126,.7152,.0722])
    channels=[]
    for i,name in enumerate(names):
        values=m[:,i]
        corr=float(np.corrcoef(values,y)[0,1]) if values.std()>1e-8 and y.std()>1e-8 else None
        channels.append({"name":name,"mean_density":round(float(values.mean()),6),"support_over_5pct":round(float((values>.05).mean()),6),"luma_correlation":None if corr is None else round(corr,4)})
    overlaps=[]
    for i in range(len(names)):
        for j in range(i+1,len(names)):
            overlaps.append({"a":names[i],"b":names[j],"weighted_overlap_smaller":round(float(np.minimum(m[:,i],m[:,j]).sum()/max(1e-8,min(m[:,i].sum(),m[:,j].sum()))),4)})
    rest=m[:,nonwhite]
    return {"source":a,"separation":b,"physical_ink_channels":len(names),"active_samples":len(m),"channels":channels,
            "nonwhite_overlap_over_10pct":round(float(((rest>.1).sum(axis=1)>1).mean()),4) if nonwhite else None,
            "oracle_exclusive_ink_mae_lower_bound":round(float((m.sum(axis=1)-m.max(axis=1)).mean()/m.shape[1]*255),3),
            "oracle_white_plus_one_ink_mae_lower_bound":round(float((rest.sum(axis=1)-rest.max(axis=1)).mean()/m.shape[1]*255),3) if nonwhite else None,
            "within_artwork_holdout_mae_255":cross_validation(rgb,m,np.argwhere(active)),"pairwise_overlap":overlaps}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest",type=Path)
    parser.add_argument("--out",type=Path,required=True)
    parser.add_argument("--side",type=int,default=768,choices=(512,768,1024))
    args=parser.parse_args()
    jobs=json.loads(args.manifest.read_text())
    if not isinstance(jobs,list) or not 1<=len(jobs)<=30:
        raise ValueError("manifest must contain 1–30 known pairs")
    rows=[]
    for j in jobs:
        try:
            rows.append({"id":j["id"],**compare(args.manifest.parent/j["original"],args.manifest.parent/j["separation"],args.side)})
        except (ValueError,OSError) as exc:
            rows.append({"id":j["id"],"skipped":str(exc)})
    with args.out.open("x",encoding="utf-8") as f:
        json.dump({"caveat":"Known paired PSD spot densities, digital only, sampled coordinates; no calibrated ink colors or novel-image predictor.","jobs":rows},f,ensure_ascii=False,indent=2,allow_nan=False)
    print(json.dumps({"pairs":len(rows),"valid":sum("skipped" not in r for r in rows),"channels":sum(r.get("physical_ink_channels",0) for r in rows)},ensure_ascii=False))


if __name__=="__main__":
    main()
