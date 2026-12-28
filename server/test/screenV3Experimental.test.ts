import {test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseScreenRgbaV3,experimentalV3References} from '../../shared/screenAnalysisV3Experimental';
import {analyzeScreenRgbaV2,} from '../../shared/screenAnalysisV2';
import {screenSourceInks,type ScreenAnalysisOptions} from '../../shared/screenAnalysis';
const opts:ScreenAnalysisOptions={fabricHex:'#ffffff',technology:'plastisol',maxForms:6,book:[{name:'R',hex:'#c74628'},{name:'G',hex:'#478640'},{name:'B',hex:'#1b4ebc'},{name:'R2',hex:'#cc5331'},{name:'M',hex:'#7d6340'}]};
function raster(w:number,h:number,fn:(x:number,y:number)=>number[]){const d=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set(fn(x,y),(y*w+x)*4);return d;}
test('v3 shadow hypotheses cannot alter a confirmed independent flat-color quote or source pixels',()=>{
 const w=96,h=64,d=raster(w,h,(x,y)=>x===34&&y===35?[27,78,188,255]:x<48?[199,70,40,255]:[125,99,64,255]),source=d.slice();
 const r=diagnoseScreenRgbaV3(d,w,h,opts),a=experimentalV3References(r,opts),base=analyzeScreenRgbaV2(d,w,h,opts);
 assert.notEqual(r.decision,'validated-alternative');assert.deepEqual(a.inks.map(c=>c.sourceHex).sort(),base.inks.map(c=>c.sourceHex).sort());assert.deepEqual(d,source);
});
test('v3 does not use color mixture hypotheses to promote a full continuous-tone result',()=>{
 const w=144,h=128,d=raster(w,h,(x,y)=>[25+210*x/w,45+170*y/h,35+195*(.5+.5*Math.sin(x/18+y/14)),255]);
 const r=diagnoseScreenRgbaV3(d,w,h,opts),a=experimentalV3References(r,opts);
 assert.equal(a.status,'manual');assert.notEqual(r.decision,'validated-alternative');
});
test('v3 alpha textures can propose alternatives but the public-reference form stays unconfirmed if selected',()=>{
 const w=192,h=192,levels=[255,225,199,171,141,100],d=raster(w,h,(x,y)=>{const a=levels[(Math.floor(x/4)+2*Math.floor(y/4))%6],c=x<w/2?[204,83,49]:[27,78,188];return [...c.map(v=>Math.round(v*(.15+.85*a/255))),a];});
 const r=diagnoseScreenRgbaV3(d,w,h,opts),a=experimentalV3References(r,opts);
 if(r.decision==='validated-alternative'){assert.equal(a.status,'manual');assert.equal(a.formCountsUnconfirmed,true);assert.ok(screenSourceInks(a.inks).length<=screenSourceInks(r.baseline.analysis.inks).length);}
 else assert.deepEqual(a,r.baseline.analysis);
});
