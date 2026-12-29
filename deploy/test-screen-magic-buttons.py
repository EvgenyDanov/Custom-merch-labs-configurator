import importlib.util
from pathlib import Path
import struct
import tempfile
import unittest
import numpy as np
p=Path(__file__).with_name("check-screen-magic-buttons.py")
spec=importlib.util.spec_from_file_location("magic",p)
magic=importlib.util.module_from_spec(spec);spec.loader.exec_module(magic)

def fixture(path, arr, mode, names, depth=8):
    h,w,c=arr.shape
    body=b"".join(bytes([len(n)])+n.encode() for n in names)
    resource=b"8BIM"+struct.pack(">H",1006)+b"\x00\x00"+struct.pack(">I",len(body))+body+(b"\x00" if len(body)%2 else b"")
    if depth==16:
        data=np.rint(arr*65535).astype(">u2").transpose(2,0,1).copy().tobytes()
    else:
        data=np.rint(arr*255).astype("u1").transpose(2,0,1).copy().tobytes()
    path.write_bytes(struct.pack(">4sH6sHIIHH",b"8BPS",1,b"\x00"*6,c,h,w,depth,mode)+struct.pack(">II",0,len(resource))+resource+struct.pack(">IH",0,0)+data)

class TestMagic(unittest.TestCase):
    def test_native_16_bit_and_8_bit_masks(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d); h=w=320
            y,x=np.mgrid[:h,:w]; val=(x+y)/(2*(w-1))
            source=np.stack([val,val,val],axis=2)
            mask=np.stack([np.zeros_like(val),1-val, val],axis=2)
            fixture(root/"source.psd",source,3,[],16);fixture(root/"seps.psd",mask,7,["Background","White","Gray"])
            r=magic.compare(root/"source.psd",root/"seps.psd")
            self.assertEqual(r["physical_ink_channels"],2)
            self.assertGreater(r["channels"][0]["luma_correlation"],.99)
            self.assertLess(r["channels"][1]["luma_correlation"],-.99)
            self.assertGreater(r["oracle_exclusive_ink_mae_lower_bound"],0)
            self.assertLess(r["within_artwork_holdout_mae_255"]["tone"],255/18)
    def test_nonmatching_grid_and_polarity_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);a=np.zeros((200,200,3));fixture(root/"source.psd",a,3,[])
            fixture(root/"seps.psd",np.zeros((201,200,2)),7,["Background","White"])
            with self.assertRaisesRegex(ValueError,"unverified"):magic.compare(root/"source.psd",root/"seps.psd")
            fixture(root/"seps.psd",np.ones((200,200,2)),7,["Background","White"])
            with self.assertRaisesRegex(ValueError,"polarity"):magic.compare(root/"source.psd",root/"seps.psd")
    def test_extra_source_channel_not_assumed_alpha(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d); fixture(root/"source.psd",np.zeros((200,200,4)),3,["Spot"])
            fixture(root/"seps.psd",np.zeros((200,200,2)),7,["Background","White"])
            with self.assertRaisesRegex(ValueError,"transparency"):magic.compare(root/"source.psd",root/"seps.psd")

if __name__=="__main__":unittest.main()
