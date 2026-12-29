#!/usr/bin/env python3
"""Synthetic independent density regularization; no physical-count claims.

Requires NumPy and SciPy for offline diagnostics only. Anchor masks stand in
for already established independent source-region evidence, not plate refs.
"""
import json
import numpy as np
from scipy.sparse import coo_matrix, diags
from scipy.sparse.linalg import spsolve


def solve(source, h, confidence, fixed, fixed_values, smooth=1.5, edge_aware=True):
    height, width, _ = source.shape
    size = height * width
    idx = np.arange(size).reshape(height, width)
    rgb = source.reshape(size, 3)
    a = np.r_[idx[:-1].ravel(), idx[:, :-1].ravel()]
    b = np.r_[idx[1:].ravel(), idx[:, 1:].ravel()]
    delta = np.linalg.norm(rgb[a] - rgb[b], axis=1)
    weights = np.exp(-(delta / .09)**2) if edge_aware else np.ones_like(delta)
    if edge_aware:
        weights[delta > .25] = 0
    W = coo_matrix((np.r_[weights, weights], (np.r_[a,b], np.r_[b,a])), shape=(size,size)).tocsr()
    L = diags(np.asarray(W.sum(axis=1)).ravel()) - W
    out = np.empty_like(h)
    for role in range(h.shape[-1]):
        c = confidence[...,role].ravel()
        pins = fixed[...,role].ravel()
        free = np.flatnonzero(~pins)
        pin_indices = np.flatnonzero(pins)
        u = fixed_values[...,role].ravel().copy()
        mat = diags(c + 1e-8) + smooth * L
        rhs = c * h[...,role].ravel()
        if free.size:
            u[free] = spsolve(mat.tocsr()[free][:,free], rhs[free] - mat.tocsr()[free][:,pin_indices] @ u[pin_indices])
        out[...,role] = u.reshape(height,width)
    return np.clip(out,0,1)


def make_case(seed, size):
    rng=np.random.default_rng(seed)
    H=size; W=size*2
    y,x=np.mgrid[:H,:W] / (H-1)
    inside=(y>.1)&(y<.9)&(x>.05)&(x<1.22)
    t=np.clip((x-.1)/1.08,0,1)
    # Synthetic reflective attenuation produces a continuous set of B+Y
    # densities. This is illustrative, not calibrated ink physics.
    b=.88*(1-t/2); yy=.88*(.5+t/2)
    trb=np.array([.22,.72,.92]); try_=np.array([.92,.88,.18])
    source=np.ones((H,W,3))*.97
    source[inside]=(1-b[inside,None]*(1-trb))*(1-yy[inside,None]*(1-try_))
    ref=np.zeros((H,W,3)); ref[...,0]=b*inside;ref[...,1]=yy*inside
    # Isolated spot is physically independent by construction, but has the
    # same visible RGB as one central valid overlap color.
    accent=(x>1.45)&(x<1.7)&(y>.39)&(y<.62)
    color=(1-.66*(1-trb))*(1-.66*(1-try_))
    source[accent]=color;ref[...,2]=accent
    # Provisional classifier confuses the accent and has local noisy fields.
    h=np.zeros_like(ref)
    h[...,0]=np.where(inside,b+.19*rng.standard_normal((H,W)),0)
    h[...,1]=np.where(inside,yy+.19*rng.standard_normal((H,W)),0)
    h[accent]=[.66,.66,0]
    h=np.clip(h,0,1)
    # Source evidence here is simulated by observable region/geometry: flat
    # separated component known independent, outside verified foreground,
    # and two deep interior trusted role bands. No target masks read by solve.
    boundary=~(inside|accent)
    fixed=np.broadcast_to(boundary[...,None],h.shape).copy()
    values=h.copy();values[boundary]=0
    fixed[accent]=True;values[accent]=[0,0,1]
    anchors=inside&((x<.14)|(x>1.14))
    fixed[anchors]=True;values[anchors,:2]=np.column_stack((b[anchors],yy[anchors]));values[anchors,2]=0
    confidence=np.broadcast_to(np.where(inside,.26,.95)[...,None],h.shape).copy()
    return source, h, confidence, fixed, values, ref, inside, accent


def metrics(u, ref, inside, accent):
    return {'pairMse':round(float(np.mean((u[inside,:2]-ref[inside,:2])**2)),6),
            'pairOverlapFraction':round(float(np.mean(np.min(u[inside,:2],axis=1)>.25)),6),
            'independentSpotMean':round(float(np.mean(u[accent,2])),6),
            'falsePairOnSpotMean':round(float(np.mean(u[accent,:2])),6),
            'foregroundLeakMean':round(float(np.mean(u[~(inside|accent)])),6)}


def main():
    rows=[]
    for size in (32,64,96):
        for seed in range(3):
            src,h,c,pins,vals,ref,inside,accent=make_case(seed,size)
            no_pin=pins.copy();no_pin[accent]=False
            baseline=metrics(h,ref,inside,accent)
            u=solve(src,h,c,pins,vals)
            result=metrics(u,ref,inside,accent)
            without=metrics(solve(src,h,c,no_pin,vals),ref,inside,accent)
            assert result['pairMse'] < baseline['pairMse']
            assert result['pairOverlapFraction']>.97 and result['independentSpotMean']==1 and result['falsePairOnSpotMean']==0
            # RGB alone does not establish independent ink identity.
            assert without['independentSpotMean']==0 and without['falsePairOnSpotMean']>.6
            rows.append({'size':size,'seed':seed,'before':baseline,'after':result,'withoutIndependentAnchor':without})
    print(json.dumps({'scope':'synthetic, assumed correct source anchors only; no physical recipe or count','cases':rows},indent=2))

if __name__=='__main__':main()
