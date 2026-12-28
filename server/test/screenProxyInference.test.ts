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
  const configs:ScreenAnalysisOptions[]=[options,{...options,fabricHex:'#191919'},{...options,maxForms:2},{...options,technology:'water'},{...options,book:[{name:'Replacement',hex:'#ab2019'}]},{...options,fabricHex:'#eeeeee'},{...options,fabricHex:'#405a80'},{...options,fabricHex:'#fefefe'}];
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
