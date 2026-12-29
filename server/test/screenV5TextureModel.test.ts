import {test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseV5TextureModel} from '../../shared/screenV5TextureModel';
import type {V2Rgb} from '../../shared/screenV2Regions';
const A:V2Rgb=[12,148,72],B:V2Rgb=[196,39,65],C:V2Rgb=[202,185,149],K:V2Rgb=[0,0,0],W:V2Rgb=[255,255,255];
const mix=(a:V2Rgb,b:V2Rgb,t:number):V2Rgb=>a.map((v,k)=>Math.round(v*t+b[k]*(1-t))) as unknown as V2Rgb;
const hex=(c:V2Rgb)=>c.join(',');
const w=156,h=112;
function make({opaque=false,neutral=false,line=false,patch=false,partial=false,accent=false,offRay=false,detached=false}: {opaque?:boolean;neutral?:boolean;line?:boolean;patch?:boolean;partial?:boolean;accent?:boolean;offRay?:boolean;detached?:boolean}={}) {
 const d=new Uint8ClampedArray(w*h*4),a:V2Rgb=neutral?[165,165,165]:A,shade1=mix(a,K,.61),shade2=mix(a,W,.73),shade3=mix(B,K,.76);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  let c:V2Rgb|undefined=opaque?K:undefined,alpha=opaque?255:0;
  if(x>=8&&x<99&&y>=8&&y<103){c=a;alpha=255;}
  if(x>=104&&x<148&&y>=8&&y<103){c=B;alpha=255;}
  // Repeated tiny plateaus in separate spatial windows with two density
  // levels. A real broad anchor surrounds every one of them.
  if(x>=16&&x<93&&y>=16&&y<98&&x%13<3&&y%11<3){c=shade1;alpha=partial?80:255;}
  if(x>=18&&x<93&&y>=18&&y<98&&x%17>=8&&x%17<10&&y%17>=7&&y%17<9){c=shade2;alpha=255;}
  if(x>=110&&x<142&&y>=15&&y<98&&x%11<2&&y%10<2){c=shade3;alpha=255;}
  if(line&&x===50&&y>=18&&y<94){c=shade1;alpha=255;}
  if(patch&&x>=24&&x<45&&y>=28&&y<56){c=shade1;alpha=255;}
  if(accent&&x>=10&&x<12&&y>=96&&y<99){c=C;alpha=255;}
  if(offRay&&x>=16&&x<93&&y>=16&&y<98&&x%13<3&&y%11<3){c=C;alpha=255;}
  if(detached&&x>=2&&x<5&&y>=1&&y<4){c=shade1;alpha=255;}
  if(c)d.set([...c,alpha],4*(y*w+x));else d.set([17,222,72,0],4*(y*w+x));
 }
 return {d,source:a,shades:[shade1,shade2,shade3]};
}
function assertRetained(r:ReturnType<typeof diagnoseV5TextureModel>,c:V2Rgb){assert.ok(r.proposedPalette.some(x=>hex(x)===hex(c)),JSON.stringify({color:c,reason:r.reason,palette:r.proposedPalette,evidence:r.evidence}));}
function verifyClean(options:Parameters<typeof make>[0]={}){const {d,source,shades}=make(options),before=d.slice(),r=diagnoseV5TextureModel(d,w,h);assert.equal(r.reason,'digital-alternative',JSON.stringify({reason:r.reason,candidates:r.candidates,evidence:r.evidence}));const p=r.proposal!;assert.equal(p.diagnosticOnly,true);assert.equal(p.physicalInkCountCertified,false);assert.equal(p.automaticPriceAllowed,false);assert.equal(p.validation.accepted,true);assert.deepEqual(p.palette.map(hex).sort(),[source,B,...(options.opaque?[K]:[]),...(options.accent?[C]:[])].map(hex).sort());assert.deepEqual(p.removed.map(hex).sort(),shades.map(hex).sort());for(let i=0;i<d.length/4;i++)assert.equal(p.predicted[4*i+3],d[4*i+3]);assert.deepEqual(d,before);}
test('opaque two-hue distressed microstructure uses retained source parents rather than separate exact shade inks',()=>verifyClean());
test('explicit opaque black background is not knocked out or silently omitted even with matching virtual endpoint',()=>verifyClean({opaque:true}));
test('independently authored rare cream accent survives texture reduction',()=>verifyClean({accent:true}));
test('intermediate grayscale grain can be a digital texture family while extreme neutral remains protected',()=>verifyClean({neutral:true,opaque:true}));
test('a coherent long same-ray line cannot be removed by repeated neighboring texture evidence',()=>{const {d,shades}=make({line:true}),r=diagnoseV5TextureModel(d,w,h);assertRetained(r,shades[0]);assert.ok(r.candidates.find(x=>hex(x.rgb)===hex(shades[0]))?.longMark);});
test('a broad independently exact same-ray authored patch prevents eliminating its color globally',()=>{const {d,shades}=make({patch:true}),r=diagnoseV5TextureModel(d,w,h);assertRetained(r,shades[0]);assert.ok(r.candidates.find(x=>hex(x.rgb)===hex(shades[0]))?.broad);});
test('an isolated disconnected same-ray stamp cannot borrow repeated local texture context',()=>{const {d,shades}=make({detached:true}),r=diagnoseV5TextureModel(d,w,h);assertRetained(r,shades[0]);});
test('partial alpha source color is delegated to the separate native-alpha route',()=>{const {d,shades}=make({partial:true}),r=diagnoseV5TextureModel(d,w,h);assertRetained(r,shades[0]);assert.equal(r.candidates.find(x=>hex(x.rgb)===hex(shades[0]))?.partialAlpha,true);});
test('off-ray cream is preserved even if repeated as tiny flecks in green',()=>{const {d}=make({offRay:true}),r=diagnoseV5TextureModel(d,w,h);assertRetained(r,C);});
test('explicit protected source color cannot be removed',()=>{const {d,shades}=make(),r=diagnoseV5TextureModel(d,w,h,{protectedColors:[shades[0]]});assertRetained(r,shades[0]);});
test('ordinary photo-like content cannot be certified as a sparse repeated texture palette',()=>{const d=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set([Math.floor(x*1.6),Math.floor(y*2.2),(x*y)%253,255],4*(y*w+x));const r=diagnoseV5TextureModel(d,w,h);assert.equal(r.proposal,undefined);});
test('invalid sizes and work budgets fail closed',()=>{const {d}=make();assert.equal(diagnoseV5TextureModel(d,w,h,{maxWork:4}).reason,'work-limit');assert.equal(diagnoseV5TextureModel(d,w+1,h).reason,'invalid-input');assert.equal(diagnoseV5TextureModel(d,w,h,{substrateRgb:[-1,0,0]}).reason,'invalid-input');});
