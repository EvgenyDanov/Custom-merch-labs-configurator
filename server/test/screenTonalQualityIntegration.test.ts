import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyzeScreenRgbaV2,diagnoseScreenRgbaV2} from '../../shared/screenAnalysisV2';
import type {ScreenAnalysisOptions} from '../../shared/screenAnalysis';

const options:ScreenAnalysisOptions={fabricHex:'#191919',technology:'plastisol',maxForms:6,book:[{name:'Black',hex:'#000000'},{name:'Gray',hex:'#808080'},{name:'White',hex:'#ffffff'}]};
function pixels(w:number,h:number,fn:(x:number,y:number)=>readonly [number,number,number,number]){
  const data=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)data.set(fn(x,y),(y*w+x)*4);
  return data;
}
test('tonal quality augments the existing diagnostic only; compare independently of equipment and price',()=>{
  const w=160,h=100,d=pixels(w,h,(x,y)=>{
    const tone=Math.round(125+112*Math.sin(x/w*Math.PI*2)*Math.cos(y/h*Math.PI));
    return [tone,tone,tone,255];
  });
  const original=d.slice();
  const a=diagnoseScreenRgbaV2(d,w,h,options),b=diagnoseScreenRgbaV2(d,w,h,options,undefined,undefined,false);
  assert.deepEqual(a.analysis,b.analysis,'quality diagnostic never changes business result');
  assert.deepEqual(a.analysis,analyzeScreenRgbaV2(d,w,h,options));
  assert.equal(b.tonalQuality,undefined);
  assert.ok(a.tonalQuality,'neutral tonal fixture must reach diagnostic');
  const smaller=diagnoseScreenRgbaV2(d,w,h,{...options,maxForms:2});
  assert.deepEqual(smaller.tonalQuality,a.tonalQuality,'quality comparison is independent of press limit');
  assert.deepEqual(d,original);
});
test('literal one-ink or alpha-only author source preserves current pricing and has no invented toner count',()=>{
  const w=100,h=80,d=pixels(w,h,(x,y)=>[255,255,255,(x+y)%11===0?0:100+(x+y)%156]);
  const a=analyzeScreenRgbaV2(d,w,h,options),b=diagnoseScreenRgbaV2(d,w,h,options);
  assert.equal(a.inks.length,1);assert.equal(a.inks[0].role,'underbase');assert.equal(a.inks[0].whiteArtwork?.sourceHex,'#ffffff');
  assert.equal(a.formCountsUnconfirmed,undefined);
  assert.ok(!b.tonalQuality||b.tonalQuality.status==='not-applicable');
  assert.deepEqual(analyzeScreenRgbaV2(d,w,h,options),a);
});
test('a positive quality-preferred alternate toner recipe is not an authored ink or automatic additional form',()=>{
  const w=160,h=100,d=pixels(w,h,(x,y)=>{
    const base=x/w<.35?20+175*(Math.sin(x/w*Math.PI*7)*Math.cos(y/h*Math.PI)+1)/2:235+32*Math.sin(x*.48+y*.27);
    const texture=(Math.sin(x*2.7+y*.8)+Math.sin(y*1.7-x*1.1))*9;
    const g=Math.max(0,Math.min(255,Math.round(base+texture)));
    return [g,g,g,255];
  });
  const o={...options,fabricHex:'#ffffff'};
  const a=diagnoseScreenRgbaV2(d,w,h,o),q=a.tonalQuality;
  assert.equal(q?.status,'quality-preferred',JSON.stringify(q));
  assert.equal(q?.physicalInkCountCertified,false);
  assert.ok(q?.preferred&&q.current&&q.preferred.formCount>q.current.formCount);
  assert.ok(q!.preferred!.anchors.some(x=>!x.existing&&!x.independentPhysicalInkProved));
  assert.deepEqual(a.analysis,analyzeScreenRgbaV2(d,w,h,o));
  assert.equal(a.analysis.status,'ok');assert.equal(a.analysis.inks.length,1);
});
test('full-color photographic veto remains identical and has no competing tonal recipe',()=>{
  const w=160,h=160,d=pixels(w,h,(x,y)=>{
    const u=x/w,v=y/h,light=.5+.24*Math.sin(u*11+v*5)+.17*Math.cos(v*17-u*6);
    const hue=.5+.30*Math.sin(v*13+u*7)+.13*Math.cos(u*29-v*8);
    const texture=3*Math.sin(x*1.21+y*.73)+2*Math.cos(x*.91-y*1.03);
    const clamp=(n:number)=>Math.max(0,Math.min(255,Math.round(n)));
    return [clamp(72+176*light+texture),clamp(22+128*light+41*hue+texture),clamp(8+98*light+34*Math.sin(hue*1.5)+texture),255];
  });
  const a=diagnoseScreenRgbaV2(d,w,h,options);
  assert.ok(a.analysis.reviewCodes?.includes('photo'),JSON.stringify(a.analysis));
  assert.equal(a.tonalQuality,undefined);assert.equal(a.analysis.formCountsUnconfirmed,true);
  assert.deepEqual(a.analysis,analyzeScreenRgbaV2(d,w,h,options));
});
