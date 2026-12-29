import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ScreenProxyInference} from '../lib/screenProxyInference';
import {analyzeScreenRgbaV2} from '../../shared/screenAnalysisV2';
import type {ScreenAnalysisOptions} from '../../shared/screenAnalysis';
const options:ScreenAnalysisOptions={fabricHex:'#ffffff',maxForms:6,technology:'plastisol',book:[{name:'R',hex:'#ab2019'},{name:'G',hex:'#4e8125'},{name:'W',hex:'#ffffff'}]};
function fixture(w:number,h:number){
  const data=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const rgb=x<w/3?[171,32,25]:x<w*2/3?[78,129,37]:[255,255,255];
    const noise=(x+y)%17===0?2:0;
    data.set([Math.min(255,rgb[0]+noise),rgb[1],rgb[2],y===0?0:255],(y*w+x)*4);
  }
  return data;
}
test('worker inference cache equals uncached inference across exact bytes, layout, book, fabric and form limits',()=>{
  const w=84,h=60,data=fixture(w,h),cache=new ScreenProxyInference();
  const configs:ScreenAnalysisOptions[]=[options,{...options,fabricHex:'#191919'},{...options,fabricHex:'#191919',technology:'discharge'},{...options,fabricHex:'#405a80',technology:'discharge'},{...options,fabricHex:'#191919',technology:'water'},{...options,maxForms:2},{...options,technology:'water'},{...options,book:[{name:'Replacement',hex:'#ab2019'}]},{...options,fabricHex:'#eeeeee'},{...options,fabricHex:'#405a80'},{...options,fabricHex:'#fefefe'}];
  for(const opts of configs){assert.deepEqual(cache.analyze(data,w,h,opts),analyzeScreenRgbaV2(data,w,h,opts));}
  for(const opts of configs.reverse()){assert.deepEqual(cache.analyze(data,w,h,opts),analyzeScreenRgbaV2(data,w,h,opts));}
  data.set([30,80,205,255],(w*20+20)*4);
  assert.deepEqual(cache.analyze(data,w,h,options),analyzeScreenRgbaV2(data,w,h,options));
  assert.deepEqual(cache.analyze(data,h,w,options),analyzeScreenRgbaV2(data,h,w,options));
  // Subviews include only their visible bytes; backing buffer prefix/suffix must not influence identity.
  const bytes=new Uint8Array(data.length+16);bytes.set(data,8);
  assert.deepEqual(cache.analyze(bytes.subarray(8,8+data.length),w,h,options),analyzeScreenRgbaV2(data,w,h,options));
});
test('worker cache never exposes mutable analysis objects or reuses opacity changes',()=>{
  const w=56,h=48,data=fixture(w,h),cache=new ScreenProxyInference();
  const a=cache.analyze(data,w,h,options),expected=structuredClone(a);
  a.inks.splice(0);a.reason='modified';
  assert.deepEqual(cache.analyze(data,w,h,options),expected);
  for(let i=3;i<data.length;i+=4)data[i]=0;
  assert.equal(cache.analyze(data,w,h,options).status,'empty');
});
test('proof cache does not cross distinct substrate/technology edge hypotheses',()=>{
  const w=96,h=96,data=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const edge=Math.min(x-5,y-5,90-x,90-y);
    let rgb=x<48?[175,23,37]:[20,120,130],alpha=255;
    if(edge<0){alpha=0;rgb=[255,255,255];}
    else if(edge<4){const t=(4-edge)/5;rgb=rgb.map(v=>Math.round(v+(255-v)*t));alpha=240;}
    data.set([...rgb,alpha],(y*w+x)*4);
  }
  const opts={...options,fabricHex:'#191919',book:[{name:'R',hex:'#af1725'},{name:'B',hex:'#147882'},{name:'W',hex:'#ffffff'}]};
  const plastisol=opts,discharge={...opts,technology:'discharge' as const},other={...discharge,fabricHex:'#354c75'};
  const p=analyzeScreenRgbaV2(data,w,h,plastisol),d=analyzeScreenRgbaV2(data,w,h,discharge);
  assert.notEqual(p.evidence?.modeledCoverage,d.evidence?.modeledCoverage,'fixture must exercise different reconstruction hypotheses');
  for(const order of [[plastisol,discharge,other],[other,discharge,plastisol]]){
    const cache=new ScreenProxyInference();
    for(const o of order)assert.deepEqual(cache.analyze(data,w,h,o),analyzeScreenRgbaV2(data,w,h,o));
  }
});
test('source-only density proof has consistent uncached results under changes in fabrication options',()=>{
  const w=256,h=256,data=new Uint8ClampedArray(w*h*4);
  const levels=[255,225,199,171,141,100],inks=[[204,83,49],[27,78,188]];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const a=levels[(Math.floor(x/4)+2*Math.floor(y/4))%6],c=inks[Math.floor(2*x/w)],t=1-.85*(1-a/255);
    data.set([...c.map(v=>Math.round(t*v)),a],4*(y*w+x));
  }
  const opts={...options,book:[{name:'R',hex:'#cc5331'},{name:'B',hex:'#1b4ebc'}]};
  const cache=new ScreenProxyInference(),original=data.slice();
  for(const o of [opts,{...opts,maxForms:1},{...opts,fabricHex:'#191919'},{...opts,fabricHex:'#191919',technology:'discharge' as const}]){
    assert.deepEqual(cache.analyze(data,w,h,o),analyzeScreenRgbaV2(data,w,h,o));
  }
  assert.deepEqual(data,original);
  data.set([26,230,30,15],4*(30*w+30));
  assert.deepEqual(cache.analyze(data,w,h,opts),analyzeScreenRgbaV2(data,w,h,opts));
});
