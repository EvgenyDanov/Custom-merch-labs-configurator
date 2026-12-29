#!/usr/bin/env python3
import importlib.util
import pathlib
import unittest
import numpy as np
path=pathlib.Path(__file__).with_name("check-screen-designer-inverse.py")
spec=importlib.util.spec_from_file_location("designer_inverse",path)
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class TestInverse(unittest.TestCase):
    def test_feature_shapes(self):
        rgb=np.asarray([[0,0,0],[1,1,1],[.7,.2,.1]],np.float32)
        f=m.features(rgb,np.ones(3,np.float32))
        self.assertEqual(len(f["hue_only"]),3)
        self.assertTrue(all(np.isfinite(v).all() for v in f.values()))
        self.assertTrue(np.allclose(m.lab(rgb)[[0,1],0],[0,100],atol=.03))

    def test_actual_overlap_requires_independent_outputs(self):
        y,x=np.indices((80,80));t=(x/79).ravel().astype(np.float32)
        rgb=np.stack([t,t,t],axis=1);alpha=np.ones_like(t)
        truth=np.stack([.3+.6*t,.9-.4*t],axis=1) # both real plates active, sum often > 1
        f=m.features(rgb,alpha)["tone_only"]
        folds=((x//8+y//8)%5).ravel();p=np.zeros_like(truth)
        for k in range(5):p[folds==k]=m.fit(f,truth,folds!=k,folds==k)
        exclusive=p.copy();idx=p.argmax(axis=1);exclusive[np.arange(len(p)),1-idx]=0
        self.assertLess(m.metrics(truth,p)["mae_255"],5)
        self.assertGreater(m.metrics(truth,exclusive)["mae_255"],30)

    def test_flat_partition_and_rare_plate_metrics(self):
        truth=np.zeros((100,3),float);truth[:50,0]=1;truth[50:99,1]=1;truth[99,2]=1
        pred=truth.copy();pred[99,2]=0
        a=m.metrics(truth,pred)
        self.assertLess(a["mae_255"],1)
        self.assertEqual(a["plates"][2]["recall"],0)
        self.assertLess(a["macro_iou_at_25pct"],.7)

if __name__=="__main__":unittest.main()
