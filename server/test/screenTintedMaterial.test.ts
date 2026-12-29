import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyzeScreenRgba,screenSourceInks,screenRgbToLab,screenDeltaE2000,type ScreenAnalysis,type ScreenAnalysisOptions} from '../../shared/screenAnalysis';
import {analyzeScreenRgbaV2} from '../../shared/screenAnalysisV2';

type RGB=readonly [number,number,number];
const W=320,H=240,clip=(v:number)=>Math.max(0,Math.min(255,Math.round(v)));
const options:ScreenAnalysisOptions={fabricHex:'#191919',technology:'plastisol',maxForms:12,book:[
  {name:'warm base',hex:'#d2c6ae'},{name:'yellow',hex:'#d29c3e'},
  {name:'mint base',hex:'#aed2c6'},{name:'green',hex:'#3ed29c'},
  {name:'olive base',hex:'#c6d2ae'},{name:'olive',hex:'#9cd23e'},
  {name:'pink base',hex:'#d2aec6'},{name:'pink',hex:'#f65fae'},
  {name:'blue base',hex:'#aec6d2'},{name:'blue',hex:'#5faef6'},
  {name:'red micro',hex:'#e11218'},
]};
const cases:[RGB,RGB][]=[
  [[210,198,174],[210,156,62]],
  [[174,210,198],[62,210,156]],
  [[198,210,174],[156,210,62]],
  [[210,174,198],[246,95,174]],
  [[174,198,210],[95,174,246]],
];
const lab=(s:string)=>screenRgbToLab([1,3,5].map(i=>parseInt(s.slice(i,i+2),16)) as [number,number,number]);
const C=(s:string)=>Math.hypot(...lab(s).slice(1));
function art(base:RGB,vivid:RGB,geometry:'edge'|'ramp'|'one',micro=false){
  const d=new Uint8ClampedArray(W*H*4);
  // Frozen authored material geometry, independent noise/texture; two
  // separate chroma modes may overlap in lightness without exact repeated
  // RGB interiors. Control replaces the hard edge with a continuous ramp.
  for(let y=10;y<H-10;y++)for(let x=10;x<W-10;x++){
    const t=(42*Math.sin(x*.027)*Math.sin(y*.08)+10*Math.sin(x*11+y*13))*.7;
    const z=geometry==='one'?0:geometry==='ramp'?(x-10)/(W-20):Number(x>=W*.48);
    d.set([...base.map((v,k)=>clip(v+(vivid[k]-v)*z+t)),255],(y*W+x)*4);
  }
  if(micro)for(let x=150;x<166;x++)d.set([225,18,24,255],((H/2+Math.floor((x-150)/4))*W+x)*4);
  return d;
}
function assertMaterials(a:ScreenAnalysis,base:RGB,vivid:RGB){
  const s=screenSourceInks(a.inks);
  assert.equal(s.length,2,JSON.stringify(a));
  assert.equal(a.inks.filter(x=>x.role==='underbase').length,1,JSON.stringify(a));
  assert.ok(s.some(i=>i.tonalRole==='main'&&C(i.sourceHex)<=27&&screenDeltaE2000(lab(i.sourceHex),screenRgbToLab(base))<7),JSON.stringify(a));
  assert.ok(s.some(i=>i.tonalRole==='main'&&C(i.sourceHex)>=39&&screenDeltaE2000(lab(i.sourceHex),screenRgbToLab(vivid))<7),JSON.stringify(a));
}
test('distinct same-hue textured materials preserve both muted base and vivid ink, not merely brightness shadows',()=>{
  for(const [base,vivid] of cases){
    const d=art(base,vivid,'edge'),original=d.slice();
    assertMaterials(analyzeScreenRgba(d,W,H,options),base,vivid);
    for(const maxForms of [2,6,12]){
      const a=analyzeScreenRgbaV2(d,W,H,{...options,maxForms});
      assertMaterials(a,base,vivid);
      assert.equal(a.status,maxForms===2?'manual':'ok',JSON.stringify(a));assert.ok(!a.formCountsUnconfirmed,JSON.stringify(a));
    }
    assert.deepEqual(d,original);
  }
});
test('single muted pigment and a continuous same-hue chroma ramp do not create an extra tinted material form',()=>{
  for(const [base,vivid] of cases.slice(0,3))for(const geometry of ['ramp','one'] as const){
    const d=art(base,vivid,geometry);
    const a=analyzeScreenRgba(d,W,H,options);
    assert.equal(screenSourceInks(a.inks).length,1,JSON.stringify(a));
    const b=analyzeScreenRgbaV2(d,W,H,options);
    if(b.status==='ok')assert.equal(screenSourceInks(b.inks).length,1,JSON.stringify(b));
  }
});
test('independent opaque micro accent remains visible after tinted-material separation',()=>{
  const [base,vivid]=cases[0];
  const d=art(base,vivid,'edge',true),a=analyzeScreenRgbaV2(d,W,H,options),s=screenSourceInks(a.inks);
  assert.equal(a.status,'ok',JSON.stringify(a));assert.equal(s.length,3,JSON.stringify(a));
  assert.ok(s.some(i=>i.sourceHex==='#e11218'||screenDeltaE2000(lab(i.sourceHex),screenRgbToLab([225,18,24]))<3),JSON.stringify(a));
  assertMaterials({...a,inks:a.inks.filter(i=>i.role==='underbase'||screenDeltaE2000(lab(i.sourceHex),screenRgbToLab([225,18,24]))>=3)},base,vivid);
});
