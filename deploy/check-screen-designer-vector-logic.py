#!/usr/bin/env python3
"""Offline comparison of an author's exact opaque PDF paints with a *set of
already supplied designer REF preview masks*. One plate/paint pair trains a
single axis-aligned affine registration; all other plates are held out.
Reports aggregate geometry/coverage only. It never writes raw artwork or masks,
modifies files, or treats lossy preview registration as film-level proof.
Requires pypdf, PyMuPDF, NumPy, Pillow and SciPy.
"""
from __future__ import annotations
import argparse
import collections
import importlib.util
import io
import json
from pathlib import Path
import fitz
import numpy as np
import pypdf
from pypdf.generic import FloatObject, NameObject
from PIL import Image
from scipy import ndimage, optimize

_parser_path = Path(__file__).with_name('check-screen-v4-vector-evidence.py')
_spec = importlib.util.spec_from_file_location('literal_vector', _parser_path)
if not _spec or not _spec.loader:
    raise RuntimeError('missing static vector evidence parser')
_v = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_v)


def exact_ids(path: Path, side: int):
    if path.stat().st_size > _v.MAX_PDF or not 128 <= side <= 2048:
        raise ValueError('unsupported file/side')
    rd = pypdf.PdfReader(path)
    if rd.is_encrypted or len(rd.pages) != 1:
        raise ValueError('single nonencrypted page required')
    pg = rd.pages[0]
    ops = pg.get_contents().operations
    if len(ops) > _v.MAX_OPERATORS:
        raise ValueError('too many operations')
    why = _v.safety(rd, pg, ops)
    if why:
        raise ValueError('; '.join(why))
    paints = _v.sequence(ops)
    keys = list(dict.fromkeys(c for pair in paints for c in pair if c is not None))
    ids = _v.identifiers(keys)
    with fitz.open(path) as original:
        page = original[0]
        draw = [d for d in page.get_drawings(extended=True) if d.get('type') in ('f', 's', 'fs')]
        if page.get_images(full=True) or page.get_text() or len(draw) != len(paints):
            raise ValueError('rendered source outside literal opaque path subset')
        rgb = collections.defaultdict(set)
        n = collections.Counter()
        for (f, s), d in zip(paints, draw):
            for k, field in ((f, 'fill'), (s, 'color')):
                if k is not None:
                    color = d.get(field)
                    if color is None or len(color) != 3:
                        raise ValueError('paint identity mismatch')
                    rgb[k].add(tuple(round(float(v), 6) for v in color))
                    n[k] += 1
    writer = pypdf.PdfWriter(clone_from=rd)
    page = writer.pages[0]
    new_ops = []
    def color(k, op):
        return ([FloatObject(x / 255) for x in ids[k]], b'RG' if op in _v.STROKE else b'rg')
    if _v.DEFAULT in ids:
        new_ops.extend([color(_v.DEFAULT, b'g'), color(_v.DEFAULT, b'G')])
    for args, op in ops:
        if op in _v.DIRECT and (k := _v.direct_key(args, op)) in ids:
            new_ops.append(color(k, op))
        else:
            new_ops.append((args, op))
    stream = page.get_contents()
    stream.operations = new_ops
    page.replace_contents(stream)
    if '/OutputIntents' in writer.root_object:
        del writer.root_object[NameObject('/OutputIntents')]
    buf = io.BytesIO()
    writer.write(buf)
    fitz.TOOLS.set_aa_level(0)
    with fitz.open(stream=buf.getvalue(), filetype='pdf') as doc:
        page = doc[0]
        scale = side / max(page.rect.width, page.rect.height)
        pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=True, annots=False)
        a = np.frombuffer(pix.samples, dtype=np.uint8).reshape((pix.height, pix.width, pix.n))
        if pix.n != 4:
            raise ValueError('expected RGBA')
        labels = np.zeros(a.shape[:2], dtype=np.uint8)
        for i, k in enumerate(keys, 1):
            mask = (a[..., 3] == 255) & np.all(a[..., :3] == ids[k], axis=-1)
            labels[mask] = i
        if np.any((a[..., 3] != 0) & (labels == 0)):
            raise ValueError('ambiguous diagnostic raster')
    values = [{**_v.fmt(k), 'id': i, 'rgb_float': sorted(rgb[k]), 'paint_commands': n[k],
               'id_pixels': int((labels == i).sum())} for i, k in enumerate(keys, 1)]
    return labels, values


def load_ref(paths):
    arr = []
    for p in paths:
        if p.stat().st_size > 16 * 1024 * 1024:
            raise ValueError('preview too large')
        with Image.open(p) as im:
            if max(im.size) > 2048 or im.width * im.height > 2_000_000:
                raise ValueError('preview dimensions outside limit')
            arr.append(1 - np.asarray(im.convert('L'), dtype=np.float32) / 255)
    if not arr or len(arr) > 16 or len({a.shape for a in arr}) != 1:
        raise ValueError('1-16 equal-size REF previews required')
    return np.array(arr)


def bbox(a):
    y, x = np.where(a >= .5)
    if len(x) < 25 or np.ptp(x) < 5 or np.ptp(y) < 5:
        raise ValueError('anchor too small')
    return x.min(), y.min(), x.max(), y.max()


def align(labels, ref, anchor_paint, anchor_plate, paint_count):
    a = (labels == anchor_paint).astype(np.float32)
    x0, y0, x1, y1 = bbox(a)
    X0, Y0, X1, Y1 = bbox(ref[anchor_plate])
    sx, sy = (X1 - X0) / (x1 - x0), (Y1 - Y0) / (y1 - y0)
    t0 = np.array([sx, sy, X0 - sx*x0, Y0 - sy*y0], dtype=float)
    if not .25 <= sx/sy <= 4 or min(sx,sy) < .02 or max(sx,sy) > 10:
        raise ValueError('anchor geometry not plausible')
    shape = ref.shape[1:]
    def warp(mask, v):
        sx, sy, tx, ty = v
        return ndimage.affine_transform(mask, np.diag([1/sy, 1/sx]), offset=[-ty/sy, -tx/sx],
                                        output_shape=shape, order=1, prefilter=False, cval=0)
    target = ref[anchor_plate]
    def loss(v):
        q = warp(a, v)
        return 1 - 2*float((q*target).sum())/max(1e-8, float((q*q).sum()+(target*target).sum()))
    # Modest corrections only; reject grossly mismatched source/previews.
    b = [(sx*.985, sx*1.015), (sy*.985, sy*1.015), (t0[2]-6,t0[2]+6), (t0[3]-6,t0[3]+6)]
    opt = optimize.minimize(loss, t0, method='Powell', bounds=b,
                           options={'maxiter':12,'maxfev':1000,'xtol':1e-4,'ftol':1e-7})
    v = opt.x
    res = [warp((labels == i).astype(np.float32), v) >= .5 for i in range(1, paint_count+1)]
    anchor = res[anchor_paint-1]
    anchor_iou = float((anchor & (target>=.5)).sum()) / max(1, int((anchor | (target>=.5)).sum()))
    if anchor_iou < .8:
        raise ValueError(f'anchor registration too weak: {anchor_iou:.3f}')
    meta = {'training_plate_index':anchor_plate,'training_paint_id':anchor_paint,
            'transform_source_to_preview':list(map(float,v)), 'anchor_iou':anchor_iou,
            'same_transform_all_plates':True,'exact_registration':False,
            'nfev':opt.nfev,'optimizer_success':bool(opt.success)}
    return np.array(res), meta


def analyze(labels, paint_values, ref, anchor_paint, anchor_plate, matte_ids, black_id, union_plate=None, union_paints=()):
    if not 1 <= anchor_paint <= len(paint_values) or not 0 <= anchor_plate < len(ref):
        raise ValueError('invalid anchor id/index')
    if any(not 1 <= i <= len(paint_values) for i in [*matte_ids, *([black_id] if black_id else [])]):
        raise ValueError('invalid matte/artist-black IDs')
    M, reg = align(labels, ref, anchor_paint, anchor_plate, len(paint_values))
    D = ref >= .5
    matrix = []
    for j, b in enumerate(D):
        row = []
        for i, a in enumerate(M,1):
            both = int((a&b).sum()); pure = ndimage.binary_erosion(a, iterations=2)
            row.append({'paint_id':i, 'plate_index':j,'held_out_from_registration':j!=anchor_plate,
                        'intersection':both,'paint_pixels':int(a.sum()),'plate_pixels':int(b.sum()),
                        'iou':both/max(1,int((a|b).sum())),
                        'plate_precision_vs_paint':both/max(1,int(b.sum())),
                        'paint_recall_in_plate':both/max(1,int(a.sum())),
                        'paint_core_pixels':int(pure.sum()),
                        'paint_core_covered':float(b[pure].mean()) if pure.any() else None,
                        'paint_core_mean_density':float(ref[j][pure].mean()) if pure.any() else None})
        matrix.append(row)
    overlap = [[float((a&b).sum())/max(1,int(a.sum())) for b in D] for a in D]
    connectivity = None
    if matte_ids and black_id:
        near_black = np.isin(labels, [*matte_ids, black_id])
        margin = max(1, min(20,int(min(labels.shape)*.02)))
        perim=np.zeros(labels.shape,bool);perim[:margin,:]=perim[-margin:,:]=True;perim[:,:margin]=perim[:,-margin:]=True
        connectivity=[]
        for c in (1,2):
            C,n=ndimage.label(near_black, structure=ndimage.generate_binary_structure(2,c))
            border_ids=np.unique(C[near_black & perim]); border=np.isin(C,border_ids)&near_black
            connectivity.append({'connectivity':4 if c==1 else 8,'components':n,'border_components':len(border_ids),
              'near_black_id_group_explicit_not_rgb_inferred':True,
              'by_paint':[{'paint_id':i,'pixels':int((labels==i).sum()),'border_connected_pixels':int((border&(labels==i)).sum())} for i in [*matte_ids,black_id]]})
    union_result=None
    if union_plate is not None:
        if not 0 <= union_plate < len(D) or not union_paints or any(not 1 <= i <= len(M) for i in union_paints):
            raise ValueError('invalid union request')
        U=np.any(M[np.array(union_paints,dtype=int)-1],axis=0); B=D[union_plate]; both=int((U&B).sum())
        union_result={'plate_index':union_plate,'paint_ids':list(union_paints),'intersection':both,'union_paint_pixels':int(U.sum()),'plate_pixels':int(B.sum()),
                      'iou':both/max(1,int((U|B).sum())),'plate_precision_vs_union':both/max(1,int(B.sum())),'union_recall_in_plate':both/max(1,int(U.sum()))}
    return {'diagnostic_only':True,'reference_provenance':'caller-supplied REF preview masks, black-on-white',
            'warning':'Approximate aligned lossy previews, not exact designer film or universal physical plate proof. Author-device color not measured press ink.',
            'source_shape_hw':list(labels.shape),'ref_shape_hw':list(ref.shape[1:]),
            'authored_paints':paint_values,'registration':reg,'paint_plate_matrix':matrix,
            'plate_overlap_conditional_support':overlap,'matte_artist_black_topology':connectivity,'explicit_paint_union_comparison':union_result}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('pdf',type=Path);p.add_argument('refs',type=Path,nargs='+')
    p.add_argument('--anchor-paint',type=int,required=True,help='one-based author key order from static parser')
    p.add_argument('--anchor-plate',type=int,required=True,help='zero-based index in refs args')
    p.add_argument('--side',type=int,default=2048)
    p.add_argument('--matte-ids',type=int,nargs='*',default=[]);p.add_argument('--artist-black',type=int)
    p.add_argument('--union-plate',type=int);p.add_argument('--union-paints',type=int,nargs='*',default=[])
    args=p.parse_args()
    labels, values=exact_ids(args.pdf,args.side)
    ref=load_ref(args.refs)
    report=analyze(labels,values,ref,args.anchor_paint,args.anchor_plate,args.matte_ids,args.artist_black,args.union_plate,args.union_paints)
    print(json.dumps(report,indent=2,ensure_ascii=False,allow_nan=False))

if __name__=='__main__':
    main()
