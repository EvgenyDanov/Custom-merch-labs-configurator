import importlib.util, struct, tempfile, unittest
from pathlib import Path
import numpy as np
spec=importlib.util.spec_from_file_location('extract',Path(__file__).with_name('check-screen-embedded-psd.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
def resource(rid,data):return b'8BIM'+struct.pack('>H',rid)+b'\0\0'+struct.pack('>I',len(data))+data+(b'\0' if len(data)%2 else b'')
def make_psd(path,compress,kind=2,depth=8):
 h,w=48,64;names=['Black Shirt','Underbase','Yellow','Highlight White'];cs=3+len(names);maximum=65535 if depth==16 else 255
 yy,xx=np.indices((h,w));arr=np.empty((h,w,cs),dtype=np.uint16 if depth==16 else np.uint8)
 arr[...,0]=xx*maximum//63;arr[...,1]=yy*maximum//47;arr[...,2]=maximum//3
 arr[...,3]=0;arr[...,4]=maximum//4;arr[...,5]=np.where(xx<40,maximum//2,maximum);arr[...,6]=np.where(yy<24,0,maximum)
 pas=resource(1006,b''.join(bytes([len(x)])+x.encode() for x in names));uni=resource(1045,b''.join(struct.pack('>I',len(x)+1)+(x+'\0').encode('utf-16-be') for x in names));di=resource(1077,struct.pack('>I',1)+b''.join(struct.pack('>6HB',0,0,0,0,0,100,kind) for x in names));ids=resource(1053,struct.pack('>4I',5,9,10,11));res=pas+uni+di+ids
 rows=[arr[y,:,k].astype('>u2' if depth==16 else 'u1').tobytes() for k in range(cs) for y in range(h)]
 if compress:
    rows=[b''.join(bytes([len(r[i:i+128])-1])+r[i:i+128] for i in range(0,len(r),128)) for r in rows];payload=struct.pack(f'>{len(rows)}H',*[len(r) for r in rows])+b''.join(rows)
 else:payload=b''.join(rows)
 path.write_bytes(struct.pack('>4sH6sHIIHH',b'8BPS',1,b'\0'*6,cs,h,w,depth,3)+struct.pack('>I',0)+struct.pack('>I',len(res))+res+struct.pack('>I',0)+struct.pack('>H',compress)+payload)
 return arr.astype(np.float32)/maximum
class Test(unittest.TestCase):
 def test_packbits_literal_repeat_and_nop(self):
    self.assertEqual(bytes(m.packbits(bytes([2,4,5,6,254,9,128]),6)),bytes([4,5,6,9,9,9]))
    for b in (bytes([2,4]),bytes([254]),bytes([254,1])):
      with self.assertRaises(ValueError):m.packbits(b,1)
 def test_raw_rle_depth_and_registration(self):
    with tempfile.TemporaryDirectory() as d:
      for compress in (0,1):
       for depth in (8,16):
        p=Path(d)/'data.psd';arr=make_psd(p,compress,depth=depth);out,meta=m.read_embedded_psd(p,768)
        np.testing.assert_array_equal(out,arr);self.assertEqual(meta['size'],[64,48]);self.assertEqual(meta['names'],['Black Shirt','Underbase','Yellow','Highlight White']);self.assertEqual(meta['channelIds'],[5,9,10,11]);self.assertFalse(meta['sourceAlpha'])
 def test_route_excludes_shirt_and_overlap(self):
    with tempfile.TemporaryDirectory() as d:
      p=Path(d)/'data.psd';make_psd(p,1);out,meta=m.read_embedded_psd(p,768)
      r={'id':'dark','substrate':'black','selectionEvidence':'synthetic known route','selected':[{'index':1,'role':'underbase-white'},{'index':2,'role':'chromatic-ink'},{'index':3,'role':'highlight-white'}]}
      rep,private=m.summarize(out,meta,[r],[0]);self.assertEqual(rep['routes'][0]['selectedCandidateFormCount'],3);self.assertEqual(rep['shirtReferences'][0]['fullOver95'],1);self.assertGreater(rep['routes'][0]['multipleAllOver10'],.7);self.assertEqual(private['masks'].shape[-1],4);np.testing.assert_equal(private['selected_indices'],[1,2,3]);self.assertTrue(np.all(private['alpha']==1))
      rep,private=m.summarize(out,meta,[r],[0],[0,.25,1,.75]);self.assertEqual(rep['artworkRegionNormalizedXYXY'],[0,.25,1,.75]);self.assertEqual(private['source_roi'].sum(),64*24);self.assertEqual(private['active'].sum(),64*24);self.assertFalse(private['source_roi'][:12].any());self.assertTrue(np.all(private['masks'][...,0]==1))
      with self.assertRaises(ValueError):m.summarize(out,meta,[{**r,'selected':[{'index':0,'role':'black-ink'}]}],[0])
 def test_reject_unnamed_nonspot_or_truncated(self):
    with tempfile.TemporaryDirectory() as d:
      p=Path(d)/'data.psd';make_psd(p,1,kind=0)
      with self.assertRaises(ValueError):m.read_embedded_psd(p)
      make_psd(p,1);p.write_bytes(p.read_bytes()[:-2]);
      with self.assertRaises(ValueError):m.read_embedded_psd(p)
if __name__=='__main__':unittest.main()
