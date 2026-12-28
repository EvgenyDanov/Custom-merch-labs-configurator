#!/usr/bin/env python3
"""Offline comparison with the unmodified author's RGBXY implementation.
Optional developer benchmark only; not imported by the application.
Requires NumPy, SciPy and Pillow. The caller supplies the pinned author checkout.
No external upload. Real fixtures are optional, local, and are not saved.
"""
import argparse,contextlib,io,json,os,pathlib,resource,sys,tempfile,time
import numpy as np
import scipy
from PIL import Image

parser=argparse.ArgumentParser();parser.add_argument('repo');parser.add_argument('case');parser.add_argument('--size',type=int,default=128);parser.add_argument('--real',help='optional local artwork directory');parser.add_argument('--mode',choices=['masked','gui','fixed'],default='masked');args=parser.parse_args()
sys.path.insert(0,str(pathlib.Path(args.repo).resolve()))
from layer_engine import LayerEngine
from Additive_mixing_layers_extraction import Hull_Simplification_determined_version
from RGBXY_method import RGBXY_extraction
size=args.size
assert 16 <= size <= 512, "This offline benchmark is bounded to 16–512 px"
palette=np.array([[20,20,20],[240,30,30],[25,230,30],[30,35,240],[80,80,80],[132,130,30]],dtype=np.uint8)
# The last two authored colors are inside/on the tetrahedron. Their area may be tiny, but exact ground-truth distinct colors.
expected=None
if args.case in ['2flat','3flat','4flat','6flat','6flat-shift','6alpha','ramp2']:
    rgb=np.zeros((size,size,3),dtype=np.uint8);aa=np.full((size,size),255,dtype=np.uint8)
    rgb[:]=palette[0]
    if args.case=='2flat':rgb[:,size//2:]=palette[1];expected=palette[:2]
    elif args.case=='3flat':rgb[:,size//3:2*size//3]=palette[1];rgb[:,2*size//3:]=palette[2];expected=palette[:3]
    elif args.case=='ramp2':
        rgb[:]=np.round(np.linspace(palette[0],palette[1],size)).astype(np.uint8)[None,:,:];expected=palette[:2]
    else:
        rgb[:size//2,:size//2]=palette[0];rgb[:size//2,size//2:]=palette[1];rgb[size//2:,:size//2]=palette[2];rgb[size//2:,size//2:]=palette[3];expected=palette[:4]
        if '6' in args.case:
            y,x=size//5,size//4
            rgb[y:y+2,x:x+2]=palette[4]
            rgb[size//2-size//8:size//2+size//8,:size//4]=palette[5]
            if args.case=='6flat-shift':rgb[:size//3,:]=palette[1];rgb[size//3+1:size//3+3,4:6]=palette[4]
            if args.case=='6alpha':aa[:size//10]=0;rgb[:size//10]=[255,255,255];aa[:size//10,::2]=0;rgb[:size//10,::2]=[240,10,220]
            expected=palette
    rgba=np.dstack([rgb,aa]);
else:
    assert args.real and pathlib.Path(args.case).name==args.case, 'Provide local --real directory and basename'
    files=list(pathlib.Path(args.real).glob(args.case+'.*'));assert len(files)==1, 'Expected one local fixture'
    im=Image.open(files[0]).convert('RGBA');b=im.getchannel('A').getbbox();im=im.crop(b);im.thumbnail((size,size),Image.Resampling.LANCZOS);rgba=np.asarray(im).copy()
rgb=rgba[:,:,:3];visible=rgba[:,:,3]>0
result={'case':args.case,'mode':args.mode,'shape':list(rgba.shape[:2]),'visible_pixels':int(visible.sum()),'rgb_unique_visible':int(len(np.unique(rgb[visible],axis=0))),'rank_visible':int(np.linalg.matrix_rank(rgb[visible].astype(float)-rgb[visible][0])),'versions':[np.__version__,scipy.__version__],'expected_count':None if expected is None else len(expected),'initial_rss_kb':resource.getrusage(resource.RUSAGE_SELF).ru_maxrss}
start=time.perf_counter();stage='init'
# No author source modifications. Don't retain author logs or private data files. Author automatically emits one intermediate mesh, in temporary dir only.
with tempfile.TemporaryDirectory() as td, contextlib.redirect_stdout(io.StringIO()) as logs:
    os.chdir(td)
    try:
        if args.mode=='gui':
            e=LayerEngine();stage='5D-preprocessing';s=time.perf_counter();e.load_image(rgba.shape[1],rgba.shape[0],rgba.tobytes());result['pre_ms']=round((time.perf_counter()-s)*1000,1);result['hull_5d']=len(e.data_hull.vertices)
            stage='palette';s=time.perf_counter();p=np.array(json.loads(e.automatically_compute_palette())['vs'])/255;result['palette_ms']=round((time.perf_counter()-s)*1000,1)
            stage='weights';s=time.perf_counter();weights=np.frombuffer(e.layers(json.dumps((p*255).tolist())),dtype=np.uint8).reshape((*rgb.shape[:2],len(p)))[visible].astype(float)/255;result['weight_ms']=round((time.perf_counter()-s)*1000,1)
        else:
            stage='palette';s=time.perf_counter();
            if args.mode=='fixed':
                assert expected is not None
                p=expected.astype(float)/255
            else:
                p=Hull_Simplification_determined_version(rgb[visible].astype(float)/255,'./mesh-',SAVE=False)
            result['palette_ms']=round((time.perf_counter()-s)*1000,1)
            result['palette_count']=len(p);result['palette_rgb']=np.rint(p*255).astype(int).tolist()
            stage='5D+weights';s=time.perf_counter();weights=RGBXY_extraction('dummy.png',p,rgb.astype(float)/255,mask=visible.astype(np.uint8),SAVE=False).reshape(-1,len(p));result['weight_ms']=round((time.perf_counter()-s)*1000,1)
        result['palette_count']=len(p);result['palette_rgb']=np.rint(p*255).astype(int).tolist()
        if expected is not None:
            d=np.linalg.norm(expected[:,None,:].astype(float)-p[None,:,:]*255,axis=2)
            result['expected_nearest_rgb_error']=[round(float(i),2) for i in d.min(axis=1)]
            result['expected_recalled_within_rgb15']=sum(d.min(axis=1)<=15).item()
        rec=weights@p*255;truth=rgb[visible].astype(float)
        errors=np.linalg.norm(truth-rec,axis=1);result['rmse_rgb']=round(float((errors**2).mean()**.5),3);result['p95_rgb']=round(float(np.quantile(errors,.95)),3);result['max_rgb']=round(float(errors.max()),3)
        result['finite']=bool(np.isfinite(weights).all());result['weight_sum_error']=round(float(np.max(np.abs(weights.sum(axis=1)-1))),5)
        if expected is not None:
            result['per_authored_color']=[{'rgb':p0.tolist(),'pixels':int(len(er)), 'rmse':None if not len(er) else round(float((er**2).mean()**.5),3),'avg_weights':np.round(weights[np.all(truth==p0,axis=1)].mean(axis=0),3).tolist() if len(er) else []} for p0 in expected if len(er:=errors[np.all(truth==p0,axis=1)])]
        result['status']='ok'
    except Exception as e:
        result.update(status='error',stage=stage,error=type(e).__name__,message=str(e).split('\n')[0][:150])
    result['total_ms']=round((time.perf_counter()-start)*1000,1);result['peak_rss_kb']=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
print(json.dumps(result,ensure_ascii=False))
