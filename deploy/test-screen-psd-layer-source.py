import importlib.util,struct,tempfile,unittest
from pathlib import Path
import numpy as np
ROOT=Path(__file__).parent
spec=importlib.util.spec_from_file_location('r',ROOT/'check-screen-psd-layer-source.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
HELPER=ROOT/'check-screen-embedded-psd.py'
helper=m.load_helper(HELPER)
def make(path,depth,compress):
 h,w=12,16;layers=[];records=[];blobs=[];maximum=65535 if depth==16 else 255
 for j,(top,left,lh,lw) in enumerate(((0,0,12,16),(2,3,7,9))):
  yy,xx=np.indices((lh,lw));a=np.empty((lh,lw,4),dtype=np.uint16 if depth==16 else np.uint8);a[...,0]=xx*maximum//max(1,lw-1);a[...,1]=yy*maximum//max(1,lh-1);a[...,2]=maximum//3;a[...,3]=np.where(xx%2==0,maximum,maximum//2)
  ch=[]
  for ci,k in enumerate((0,1,2,-1)):
   rows=[a[y,:,ci].astype('>u2' if depth==16 else 'u1').tobytes() for y in range(lh)]
   if compress:
    rows=[bytes([len(x)-1])+x for x in rows];payload=struct.pack(f'>{lh}H',*[len(x) for x in rows])+b''.join(rows)
   else:payload=b''.join(rows)
   data=struct.pack('>H',compress)+payload;ch.append(struct.pack('>hI',k,len(data)));blobs.append(data)
  nm=f'Layer {j}'.encode();pas=bytes([len(nm)])+nm;pas+=b'\0'*((-len(pas))%4);extra=struct.pack('>II',0,0)+pas
  rec=struct.pack('>4iH',top,left,top+lh,left+lw,4)+b''.join(ch)+b'8BIMnorm'+bytes([255,0,8,0])+struct.pack('>I',len(extra))+extra;records.append(rec);layers.append((top,left,a.astype(np.float32)/maximum))
 inner=struct.pack('>h',len(records))+b''.join(records)+b''.join(blobs);outer=struct.pack('>I',len(inner))+inner+struct.pack('>I',0)
 hdr=struct.pack('>4sH6sHIIHH',b'8BPS',1,b'\0'*6,3,h,w,depth,3)
 path.write_bytes(hdr+struct.pack('>II',0,0)+struct.pack('>I',len(outer))+outer)
 return (h,w),layers
class Test(unittest.TestCase):
 def test_exact_native_rgb_and_alpha_offsets(self):
  with tempfile.TemporaryDirectory() as d:
   for comp in (0,1):
    for depth in (8,16):
     p=Path(d)/'data.psd';(h,w),layers=make(p,depth,comp)
     for i,(y,x,a) in enumerate(layers):
      out,srgb,meta=m.sample_layer(p,helper,i,768);truth=np.zeros((h,w,4),np.float32);truth[y:y+a.shape[0],x:x+a.shape[1]]=a
      np.testing.assert_array_equal(out,truth);self.assertEqual(meta['sourceLayer']['index'],i);self.assertEqual(meta['sourceLayer']['name'],f'Layer {i}');self.assertEqual(meta['referenceCanvasSize'],[w,h]);self.assertIsNone(srgb)
 def test_reject_invalid_layer_index_and_truncation(self):
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/'data.psd';make(p,8,1)
   with self.assertRaises(ValueError):m.sample_layer(p,helper,3)
   p.write_bytes(p.read_bytes()[:-100]);
   with self.assertRaises(ValueError):m.sample_layer(p,helper,1)
if __name__=='__main__':unittest.main()
