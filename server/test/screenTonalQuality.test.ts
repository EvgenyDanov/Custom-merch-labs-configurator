import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assessScreenTonalQuality,type ScreenTonalQualityOptions} from '../../shared/screenTonalQuality';
const opts:ScreenTonalQualityOptions={fabricHex:'#ffffff',technology:'plastisol',currentInks:[{role:'ink',sourceHex:'#000000'}]};
const clamp=(v:number)=>Math.max(0,Math.min(255,Math.round(v)));
function noise(x:number,y:number){let z=Math.imul(x+41,0x9e3779b9)^Math.imul(y+71,0x85ebca6b);z=Math.imul(z^(z>>>16),0x7feb352d);return ((z^(z>>>15))>>>0)/4294967295;}
function rgba(w:number,h:number,pixel:(x:number,y:number)=>[number,number,number,number]){const data=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++)data.set(pixel(x,y),(y*w+x)*4);return data;}
function broad(w:number,h:number){return rgba(w,h,(x,y)=>{
  const u=x/w,v=y/h;
  // Multi-scale curved forms and irregular *interior* detail; independent
  // synthetic fixture, not a crop or regenerated copy of a reference PSD.
  const field=.5+.24*Math.sin(13*u+3*Math.sin(v*10))+.20*Math.cos(v*17-4*u)+.07*Math.sin((u+v)*53);
  const t=clamp(7+232*Math.max(0,Math.min(1,field))**1.4+(noise(x,y)-.5)*22);
  return [t,t,t,255];
});}
test('broad neutral interior compares observed gray references by dot quality, preserves current role and never certifies forms',()=>{
  const w=256,h=224,d=broad(w,h),before=d.slice();const a=assessScreenTonalQuality(d,w,h,opts);
  assert.equal(a.phenotype,'broad-neutral-tone',JSON.stringify(a.evidence));
  assert.ok(a.status==='quality-preferred'||a.status==='ambiguous');
  assert.equal(a.physicalInkCountCertified,false);
  assert.ok(a.current&&a.preferred&&a.preferred.formCount>a.current.formCount);
  assert.ok(a.robustGain>0);
  assert.ok(a.preferred.unstableImportantToneBurden<a.current.unstableImportantToneBurden);
  assert.ok(a.preferred.anchors.some(x=>x.existing&&x.sourceHex==='#000000'));
  assert.ok(a.preferred.anchors.filter(x=>!x.existing).every(x=>x.sourceSamples>=24&&x.sourceTiles>=2&&!x.independentPhysicalInkProved));
  assert.ok(a.preferred.improvingTiles>=3);
  assert.ok(a.preferred.anchors.filter(x=>!x.existing).every(x=>x.illustrativeAreaShare>=.005&&x.illustrativeUseTiles>=2));
  assert.ok(Math.abs(a.preferred.illustrativeFabricShare+a.preferred.anchors.reduce((n,x)=>n+x.illustrativeAreaShare,0)-1)<.01);
  assert.deepEqual(d,before);
});
test('single pigment alpha ramp, opaque continuous ramp, smooth radial, flat stripes, text and binary halftone are not quality reclassified',()=>{
  const w=256,h=224;
  const fixtures=[
    rgba(w,h,(x,y)=>[25,25,25,clamp(255*x/(w-1))]),
    rgba(w,h,(x,y)=>{const t=clamp(255*x/(w-1));return [t,t,t,255];}),
    rgba(w,h,(x,y)=>{const t=clamp(Math.hypot(x-w/2,y-h/2)*1.6);return [t,t,t,255];}),
    rgba(w,h,(x,y)=>{const t=[0,48,128,255][Math.floor(x/w*4)];return [t,t,t,255];}),
    rgba(w,h,(x,y)=>{const t=(x%44<5||y%52<5)?16:255;return [t,t,t,255];}),
    rgba(w,h,(x,y)=>{const t=noise(x,y)<x/w?0:255;return [t,t,t,255];}),
    rgba(w,h,(x,y)=>{const t=clamp(255*x/(w-1)+(noise(x,y)-.5)*45);return [t,t,t,255];}),
  ];
  for(const [i,d] of fixtures.entries()){
    const a=assessScreenTonalQuality(d,w,h,opts);assert.equal(a.status,'not-applicable',`fixture ${i}: ${JSON.stringify(a.evidence)}`);assert.equal(a.candidates.length,0);
  }
});
test('protect chromatic artwork and substrate and do not invent missing current inks',()=>{
  const w=192,h=192,d=broad(w,h);
  for(let y=40;y<100;y++)for(let x=40;x<100;x++)d.set([170,80,40,255],(y*w+x)*4);
  assert.equal(assessScreenTonalQuality(d,w,h,opts).phenotype,'unsupported');
  const neutral=broad(w,h);
  assert.equal(assessScreenTonalQuality(neutral,w,h,{...opts,fabricHex:'#173527'}).status,'not-applicable');
  assert.equal(assessScreenTonalQuality(neutral,w,h,{...opts,currentInks:[{role:'ink',sourceHex:'#884411'}]}).status,'not-applicable');
  assert.equal(assessScreenTonalQuality(broad(96,96),96,96,opts).status,'not-applicable');
  assert.equal(assessScreenTonalQuality(neutral,w,h,{...opts,currentInks:[{role:'ink',sourceHex:'#484848'},{role:'ink',sourceHex:'#494749'}]}).status,'not-applicable');
});
test('black-fabric base remains a physical form, and recommendation is independent of press capacity',()=>{
  const w=256,h=224,d=broad(w,h),o={...opts,fabricHex:'#191919',currentInks:[{role:'underbase' as const,sourceHex:'#ffffff'},{role:'ink' as const,sourceHex:'#000000'}]};
  const a=assessScreenTonalQuality(d,w,h,o);assert.ok(a.current&&a.preferred);
  assert.equal(a.current.formCount,2);
  assert.ok(a.candidates.every(x=>x.anchors.some(a=>a.role==='underbase'&&a.existing)));
  // Unknown caller-side machine capacity is not accepted or read by the model.
  for(const maxForms of [1,6,24]){const options={...o,maxForms};assert.deepEqual(assessScreenTonalQuality(d,w,h,options),a);}
});
test('strongly shadowed textured artwork has a stable quality preference across all illustrative models',()=>{
  const w=256,h=224,d=broad(w,h);
  for(let i=0;i<d.length;i+=4){const g=clamp(6+190*(d[i]/255)**1.5);d[i]=d[i+1]=d[i+2]=g;}
  const a=assessScreenTonalQuality(d,w,h,opts);
  assert.equal(a.status,'quality-preferred',JSON.stringify({status:a.status,evidence:a.evidence,gain:a.robustGain,preferred:a.preferred}));
  assert.ok(a.preferred&&a.current&&a.preferred.formCount>a.current.formCount);
  assert.ok(a.robustGain>1);assert.equal(a.physicalInkCountCertified,false);
});
