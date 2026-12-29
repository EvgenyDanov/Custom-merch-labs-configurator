import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverV4HighResSupplements} from '../../shared/screenV4HighRes';
import {extractV2Regions,type V2Rgb} from '../../shared/screenV2Regions';

const a=[45,62,146] as const,b=[20,21,23] as const,red=[218,38,34] as const;
type R={data:Uint8ClampedArray;width:number;height:number;name?:string};
function raster(w=256,h=192):R{return {data:new Uint8ClampedArray(w*h*4),width:w,height:h};}
function put(r:R,x:number,y:number,c:V2Rgb,alpha=255){if(x<0||y<0||x>=r.width||y>=r.height)return;r.data.set([...c,alpha],4*(y*r.width+x));}
function rectangle(r:R,x:number,y:number,ww:number,hh:number,c:V2Rgb,alpha=255){for(let yy=y;yy<y+hh;yy++)for(let xx=x;xx<x+ww;xx++)put(r,xx,yy,c,alpha);}
function box(r:R,f:number):R{
 const lo=raster(Math.floor(r.width/f),Math.floor(r.height/f));
 for(let y=0;y<lo.height;y++)for(let x=0;x<lo.width;x++){
  let a=0,rr=0,g=0,b=0;for(let yy=y*f;yy<(y+1)*f;yy++)for(let xx=x*f;xx<(x+1)*f;xx++){
   const off=4*(yy*r.width+xx),alpha=r.data[off+3];if(!alpha)continue;a+=alpha;rr+=r.data[off]*alpha;g+=r.data[off+1]*alpha;b+=r.data[off+2]*alpha;
  }if(a)lo.data.set([rr/a,g/a,b/a,a/(f*f)],4*(y*lo.width+x));
 }
 return lo;
}
const isRed=(c:V2Rgb)=>c[0]>160&&c[0]-c[1]>90&&c[0]-c[2]>90;
function wire():R{
 const r=raster();rectangle(r,20,20,90,120,a);rectangle(r,115,75,90,7,b);
 // One-texel opaque accent inside a coherent black wire jacket. Fourfold
 // box smoothing mixes it with black, so raw red disappears at low scale.
 rectangle(r,115,78,90,1,red);return r;
}

test('high resolution supplies one true opaque wire absent as primary regional RGB',()=>{
 const hi=wire(),lo=box(hi,4),regions=extractV2Regions(lo.data,lo.width,lo.height);
 assert.ok(!regions.candidates.some(c=>isRed(c.rgb)),'smooth primary has no red region');
 const original=new Uint8ClampedArray(hi.data);
 const result=discoverV4HighResSupplements(lo.data,lo.width,lo.height,[{...hi,name:'actual-high'}],[a,b]);
 assert.equal(result.sampleChecks[0].accepted,true);
 assert.equal(result.supplements.filter(c=>isRed(c.rgb)).length,1,JSON.stringify(result));
 const found=result.supplements.find(c=>isRed(c.rgb))!;
 assert.ok(found.independentPixels>=5&&found.largestExtent>=20&&found.projectedCells>=3&&found.projectionResidualImprovement>.5&&found.hypothetical);
 assert.deepEqual(hi.data,original);
});
test('thin detached genuine mark also leaves a local primary projection',()=>{
 const hi=raster();rectangle(hi,10,10,80,80,a);rectangle(hi,130,65,23,1,red);
 const lo=box(hi,4),result=discoverV4HighResSupplements(lo.data,lo.width,lo.height,[hi],[a]);
 assert.ok(result.supplements.some(c=>isRed(c.rgb)),JSON.stringify(result));
});
test('unrelated aligned-aspect sample, translated crop and malformed dimensions cannot supply colors',()=>{
 const hi=wire(),lo=box(hi,4);
 const unrelated=raster();rectangle(unrelated,20,20,90,120,[0,220,40]);rectangle(unrelated,115,75,90,7,b);rectangle(unrelated,115,78,90,1,red);
 const shift=raster();rectangle(shift,90,20,90,120,a);rectangle(shift,5,75,90,7,b);rectangle(shift,5,78,90,1,red);
 const result=discoverV4HighResSupplements(lo.data,lo.width,lo.height,[unrelated,shift],[a,b]);
 assert.equal(result.supplements.length,0);
 assert.ok(result.sampleChecks.every(x=>!x.accepted));
 assert.equal(discoverV4HighResSupplements(lo.data,lo.width,lo.height,[{...hi,width:hi.width+2}],[a,b]).supplements.length,0);
});
test('tiny high-res invention with no corresponding directional signal in primary is rejected',()=>{
 const hi=wire(),invented=raster();invented.data.set(hi.data);
 rectangle(invented,150,78,5,1,[30,229,50]);
 // Primary from original without the invented spot. Global match remains
 // strong; the local counterfactual cannot verify the green addition.
 const lo=box(hi,4),result=discoverV4HighResSupplements(lo.data,lo.width,lo.height,[invented],[a,b,red]);
 assert.equal(result.sampleChecks[0].accepted,true);
 assert.equal(result.supplements.length,0,JSON.stringify(result));
});
test('partial-alpha colored fringe and neutral chromatic interpolation are not supplemental inks',()=>{
 const hi=raster();rectangle(hi,10,10,100,100,a);
 rectangle(hi,110,15,2,80,[190,70,30],100); // no opaque witness
 rectangle(hi,20,20,2,80,[128,145,185]); // digital tint of a, near chord
 const lo=box(hi,4),result=discoverV4HighResSupplements(lo.data,lo.width,lo.height,[hi],[a]);
 assert.equal(result.supplements.length,0,JSON.stringify(result));
});
test('hidden RGB does not alter registration, hypotheses or output',()=>{
 const hi=wire(),hidden={...hi,data:hi.data.slice()};
 for(let i=0;i<hidden.data.length;i+=4)if(!hidden.data[i+3])hidden.data.set([244,11,245],i);
 const lo=box(hi,4);
 const a0=discoverV4HighResSupplements(lo.data,lo.width,lo.height,[hi],[a,b]);
 const a1=discoverV4HighResSupplements(lo.data,lo.width,lo.height,[hidden],[a,b]);
 assert.deepEqual(a1,a0);
});
test('caller work caps do not silently claim complete search',()=>{
 const hi=wire(),lo=box(hi,4);
 const none=discoverV4HighResSupplements(lo.data,lo.width,lo.height,[hi],[a,b],{maxSupplementCandidates:0});
 assert.equal(none.supplements.length,0);
 const noGrowth=discoverV4HighResSupplements(lo.data,lo.width,lo.height,[lo],[a,b]);
 assert.equal(noGrowth.sampleChecks[0].reason,'not-higher-resolution');
});

test('registered primary area averages straight RGBA exactly once and ignores hidden RGB',async()=>{
 const {createV4RegisteredPrimary}=await import('../../shared/screenV4HighRes');
 const hi=raster(8,4);
 // Four samples projected into one cell: half red opacity, half transparent
 // (colored hidden bytes). Straight output must stay red, not darken/fade RGB.
 put(hi,0,0,[240,12,16],255);put(hi,1,1,[240,12,16],255);
 put(hi,0,1,[10,230,210],0);put(hi,1,0,[90,3,200],0);
 const primary=createV4RegisteredPrimary(hi,4)!;
 assert.equal(primary.width,4);assert.equal(primary.height,2);
 assert.deepEqual([...primary.data.slice(0,4)],[240,12,16,128]);
 assert.ok(primary.data.slice(4).every(x=>x===0));
 const alternate={...hi,data:hi.data.slice()};for(let i=0;i<alternate.data.length;i+=4)if(!alternate.data[i+3])alternate.data.set([222,77,99],i);
 assert.deepEqual(createV4RegisteredPrimary(alternate,4),primary);
 assert.equal(createV4RegisteredPrimary(hi,9),undefined);
});
test('derived primary has exact forward registration and preserves line rescue',async()=>{
 const {createV4RegisteredPrimary}=await import('../../shared/screenV4HighRes');
 const hi=wire(),primary=createV4RegisteredPrimary(hi,64)!,
   result=discoverV4HighResSupplements(primary.data,primary.width,primary.height,[hi],[a,b]);
 assert.equal(result.sampleChecks[0].accepted,true);
 assert.ok(result.sampleChecks[0].meanPremultipliedError!<=1);
 assert.ok(result.supplements.some(c=>isRed(c.rgb)));
});

test('registration-only replay validates the actual passed bytes, not sample label',async()=>{
 const {checkV4HighResRegistration}=await import('../../shared/screenV4HighRes');
 const hi=wire(),lo=box(hi,4);
 assert.equal(checkV4HighResRegistration(lo.data,lo.width,lo.height,{...hi,name:'trusted-label'}).accepted,true);
 const unrelated=raster();rectangle(unrelated,10,10,100,100,[0,255,0]);
 assert.equal(checkV4HighResRegistration(lo.data,lo.width,lo.height,{...unrelated,name:'trusted-label'}).accepted,false);
});

test('high-chroma same-hue extensions of represented pigment are ambiguous, not rescue additions',()=>{
 const hi=raster(),darkRed:V2Rgb=[120,20,13];
 rectangle(hi,10,10,120,120,darkRed);
 // Real opaque RGB, coherent and projected, but a brighter shade along the
 // same represented hue. Do not invent a separate ink via special rescue.
 rectangle(hi,130,60,90,1,[205,20,11]);
 const lo=box(hi,4),result=discoverV4HighResSupplements(lo.data,lo.width,lo.height,[hi],[darkRed]);
 assert.equal(result.sampleChecks[0].accepted,true);
 assert.equal(result.supplements.length,0,JSON.stringify(result));
});
