#!/usr/bin/env python3
import importlib.util
from pathlib import Path
import unittest
import numpy as np
spec=importlib.util.spec_from_file_location('reg',Path(__file__).with_name('check-screen-designer-registration.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)


def design():
    h,w=96,120;y,x=np.indices((h,w));p1=(((x-42)/22)**2+((y-39)/17)**2<1).astype(np.float32);p2=((x>60)&(x<95)&(y>43)&(y<71)).astype(np.float32);p3=((x>28)&(x<38)&(y>60)&(y<76)).astype(np.float32)
    a=np.maximum.reduce([p1,p2,p3]);s=np.zeros((h,w,4),dtype=np.float32);s[...,0]=p1*.8+p2*.12+p3*.9;s[...,1]=p1*.13+p2*.72+p3*.86;s[...,2]=p1*.22+p2*.82+p3*.2;s[...,3]=a
    return s,[p1,p2,p3]

class RegistrationTest(unittest.TestCase):
    def test_premultiplied_registration_known_crop(self):
        s,planes=design();p=(1.12,1.12,-17.4,-12.1);ref=np.stack([m.warp(r,p,(90,115)) for r in planes]);before=s.copy();mask_before=ref.copy();d,im,mask,wp=m.fit(s,ref,[.10,.10,.10]);fit=d['transform_source_to_ref_xy']
        np.testing.assert_array_equal(before,s);np.testing.assert_array_equal(mask_before,ref)
        self.assertLess(max(abs(fit[i]/p[i]-1) for i in [0,1]),.02);self.assertLess(max(abs(fit[i]-p[i]) for i in [2,3]),2)
        self.assertGreater(d['heldout_edge_cosine'],.9);self.assertGreater(d['heldout_support']['iou'],.85);self.assertTrue(d['provisional_local_registration_usable'])
        self.assertEqual(im.shape,(90,115,4)); self.assertEqual(mask.shape,(90,115));self.assertTrue(np.all(im[...,3]>=0));self.assertTrue(np.all(im[...,3]<=1));self.assertTrue(np.isfinite(im).all());self.assertGreater(mask.sum(),0)

    def test_unrelated_artwork_refuses_candidate_evidence(self):
        s,_=design();y,x=np.indices((90,115));p1=((x-56)**2+(y-44)**2<35**2).astype(np.float32);p2=((x-56)**2+(y-44)**2<15**2).astype(np.float32)
        d,*_=m.fit(s,np.stack([p1,p2]),[.10,.10,.10]);self.assertFalse(d['provisional_local_registration_usable'])

    def test_resize_pixel_centers_preserved(self):
        np.testing.assert_allclose(m.scaled_params([1,1,0,0],(100,50),(50,25)),[.5,.5,-.25,-.25])

if __name__=='__main__':unittest.main()
