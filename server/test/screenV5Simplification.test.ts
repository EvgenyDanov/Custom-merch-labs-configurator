import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildV5Simplification} from '../../shared/screenV5Simplification';
import type {V2Rgb} from '../../shared/screenV2Regions';
const A:V2Rgb=[34,134,69],B:V2Rgb=[212,52,29],C:V2Rgb=[229,196,119],R:V2Rgb=[65,110,239],G:V2Rgb=[11,222,140];
const w=156,h=112;
const hex=(c:V2Rgb)=>c.join(',');
function fixture(){const d=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++){
 let c:V2Rgb=[23,233,99],a=0;
 if(x>=8&&x<99&&y>=8&&y<105){c=x<40?A:x<58?[52,153,81]:[25,110,54];a=255;}
 if(x>=100&&x<150&&y>=8&&y<105){c=y<40?B:y<77?[174,35,20]:C;a=255;}
 if(x===27&&y>=20&&y<43){c=R;a=255;}
 if(x>=104&&x<106&&y>=70&&y<85){c=G;a=38;}
 if(x>=8&&x<12&&y>=8&&y<105)a=55+40*(x-8);
 d.set([...c,a],4*(y*w+x));
 }return d;}
function verify(original:Uint8ClampedArray,r:ReturnType<typeof buildV5Simplification>){assert.equal(r.status,'complete');assert.equal(r.complete,true);assert.ok(r.variants.length>0);assert.equal(r.physicalInkCountCertified,false);for(const v of r.variants){
 assert.equal(v.requiresExplicitSelection,true);assert.equal(v.automaticPriceAllowed,false);assert.equal(v.protectedAlteredPixels,0);assert.equal(v.quality.alphaMatches,true);assert.equal(v.hypotheticalColors,v.palette.length);const set=new Set(v.palette.map(hex)),protect=new Set(r.protected.map(a=>hex(a.rgb)));
 for(let i=0;i<original.length;i+=4){assert.equal(v.predicted[i+3],original[i+3]);const c=[...original.subarray(i,i+3)].join(','),p=[...v.predicted.subarray(i,i+3)].join(',');if(original[i+3]===0||protect.has(c))assert.equal(p,c);else assert.ok(set.has(p));}
 assert.ok(v.quality.mean>=0&&v.quality.p95>=0&&v.quality.spatialP95.length===2);}
}
test('original RGBA remains byte identical; optional previews use exact selected source colors and strict alpha',()=>{const d=fixture(),before=d.slice(),r=buildV5Simplification(d,w,h);verify(d,r);assert.deepEqual(d,before);assert.ok(r.originalVisibleColors>r.variants[0].hypotheticalColors);assert.ok(r.variants.some(v=>v.hypotheticalColors<r.originalVisibleColors));});
test('independently authored opaque thin accent and low-alpha coherent mark remain exact in every preview',()=>{const d=fixture(),r=buildV5Simplification(d,w,h);verify(d,r);assert.ok(r.protected.some(x=>hex(x.rgb)===hex(R)));assert.ok(r.protected.some(x=>hex(x.rgb)===hex(G)));for(const v of r.variants){assert.ok(v.palette.some(x=>hex(x)===hex(R)));assert.ok(v.palette.some(x=>hex(x)===hex(G)));}});
test('same source gives identical quality frontier and render regardless of equipment cap supplied externally',()=>{const d=fixture(),sig=(cap:number)=>{const a=buildV5Simplification(d,w,h,{maxForms:cap} as any);return {steps:a.steps,protected:a.protected,variants:a.variants.map(x=>({mode:x.mode,palette:x.palette,predicted:x.predicted,quality:x.quality}))};};assert.deepEqual(sig(2),sig(6));assert.deepEqual(sig(6),sig(12));});
test('perceptual objective improves monotonically as literal source colors are added',()=>{const r=buildV5Simplification(fixture(),w,h);for(let i=1;i<r.steps.length;i++){assert.ok(r.steps[i].histogramMeanDeltaE<=r.steps[i-1].histogramMeanDeltaE+1e-8);assert.ok(r.steps[i].histogramP95DeltaE<=r.steps[i-1].histogramP95DeltaE+1e-8);assert.equal(r.steps[i].hypotheticalColors,r.steps[i-1].hypotheticalColors+1);}});
test('explicit user-selected rare color protected and nonexistent color not fabricated',()=>{const d=fixture(),r=buildV5Simplification(d,w,h,{protectedColors:[A]});verify(d,r);assert.ok(r.protected.find(x=>hex(x.rgb)===hex(A))?.reason==='explicit');assert.equal(buildV5Simplification(d,w,h,{protectedColors:[[0,0,1]]}).status,'invalid-input');});
test('large coherent changes surface spatial quality instead of hiding behind histogram averages',()=>{const d=fixture(),r=buildV5Simplification(d,w,h,{maxPaletteCandidates:3,protectedColors:[R,G]});verify(d,r);assert.ok(r.variants[0].quality.coherentResidualComponents>0||r.variants[0].quality.spatialP95.some(x=>x>7));assert.equal(r.variants[0].lowVisualRisk,false);});
test('literal opaque black and white remain actual palette colors when explicitly protected',()=>{const d=new Uint8ClampedArray(32*32*4);for(let i=0;i<32*32;i++)d.set([...(i%32<16?[0,0,0]:[255,255,255]),255],i*4);const r=buildV5Simplification(d,32,32,{protectedColors:[[0,0,0],[255,255,255]]});verify(d,r);assert.deepEqual(r.variants.at(-1)?.palette,[[0,0,0],[255,255,255]]);});
test('optional ordered dither changes RGB only to exact selected palette and is separately labelled',()=>{const d=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const t=x/(w-1),c=A.map((v,k)=>Math.round(v+(B[k]-v)*t));d.set([...c,255],4*(y*w+x));}const r=buildV5Simplification(d,w,h,{maxPaletteCandidates:3,includeDither:true});verify(d,r);assert.ok(r.variants.some(v=>v.mode==='ordered-dither'));for(const v of r.variants)assert.equal(v.physicalInkCountCertified,false);});
test('too many protected colors refuse palette reduction instead of deleting a protected feature',()=>{const d=fixture(),r=buildV5Simplification(d,w,h,{maxPaletteCandidates:2,protectedColors:[A,B,C]});assert.equal(r.status,'too-many-protected-colors');assert.equal(r.variants.length,0);});
test('budget, dimensions and all-transparent source fail closed',()=>{const d=fixture();assert.equal(buildV5Simplification(d,w,h,{maxWork:4}).status,'work-limit');assert.equal(buildV5Simplification(d,w+1,h).status,'invalid-input');assert.equal(buildV5Simplification(new Uint8Array(100),5,5).status,'empty');});
test('noisy chromatically distinct rare regions retain a literal source representative and reliable support, even without exact RGB cores',()=>{
 const d=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  let c:V2Rgb=x<w/2?A:[55,151,82];
  if(x>=23&&x<34&&y>=22&&y<33)c=[211+(x+y)%5,35+(x*3+y)%5,38+(x+y*3)%5];
  if(x>=115&&x<127&&y>=75&&y<84)c=[42+(x+y)%5,102+(x*2+y)%5,219+(x+y*2)%5];
  d.set([...c,255],4*(y*w+x));
 }
 const r=buildV5Simplification(d,w,h);verify(d,r);assert.ok(r.protected.some(p=>p.regionPixels&&p.rgb[0]>180&&p.rgb[1]<70));assert.ok(r.protected.some(p=>p.regionPixels&&p.rgb[2]>180&&p.rgb[0]<80));assert.ok(r.variants.every(v=>v.protectedRegionPixels>0));
});
