#!/usr/bin/env python3
import importlib.util
import unittest
from pathlib import Path
import numpy as np

spec = importlib.util.spec_from_file_location('compare', Path(__file__).with_name('check-screen-designer-vector-logic.py'))
compare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(compare)


class DesignerReferenceLogic(unittest.TestCase):
    def test_selective_underbase_and_internal_black(self):
        # Pure synthetic author IDs: 1 border matte, 2 visible white,
        # 3 and 4 spots, 5 enclosed printed black line. Plate W = 2/3/4.
        A=np.ones((80,100),np.uint8)
        A[10:70,15:85]=2
        A[15:35,20:48]=3
        A[27:50,52:78]=4
        A[52:60,25:75]=5
        R=np.array([np.isin(A,[2,3,4]), A==3, A==4, A==5],dtype=np.float32)
        out=compare.analyze(A,[{'id':i} for i in range(1,7)],R,3,1,[1],5)
        self.assertTrue(out['diagnostic_only'])
        self.assertGreater(out['registration']['anchor_iou'],.98)
        self.assertEqual(len(out['paint_plate_matrix'][0]),6) # unpainted authored 6 present
        self.assertTrue(out['paint_plate_matrix'][2][3]['held_out_from_registration'])
        self.assertGreater(out['paint_plate_matrix'][2][3]['iou'],.95)
        self.assertEqual(out['paint_plate_matrix'][0][4]['paint_core_covered'],0)
        self.assertGreater(out['paint_plate_matrix'][0][1]['paint_core_covered'],.99)
        for conn in out['matte_artist_black_topology']:
            self.assertEqual(conn['by_paint'][1]['border_connected_pixels'],0)
        self.assertFalse(out['registration']['exact_registration'])

    def test_mismatched_anchor_refuses(self):
        A=np.ones((80,100),np.uint8)
        A[10:70,15:85]=2
        # Same bbox but a thin perimeter ring is not the filled original.
        R=np.zeros((1,80,100),np.float32)
        R[:,10,15:85]=1;R[:,69,15:85]=1;R[:,10:70,15]=1;R[:,10:70,84]=1
        with self.assertRaises(ValueError):
            compare.analyze(A,[{'id':1},{'id':2}],R,2,0,[],None)

if __name__=='__main__':
    unittest.main()
