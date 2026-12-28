import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fitV4HighResSelection} from '../../shared/screenV4HighResSelection';
import {createV4RegisteredPrimary,discoverV4HighResSupplements,checkV4HighResRegistration,type V4HighResReport,type V4HighResSupplement} from '../../shared/screenV4HighRes';
import type {V2Rgb} from '../../shared/screenV2Regions';
import type {V4ComparisonSample} from '../../shared/screenV4Candidates';
const A:V2Rgb=[45,62,146],B:V2Rgb=[20,21,23],R:V2Rgb=[218,38,34],G:V2Rgb=[20,215,55];
const baseline=[{rgb:A,coverage:84.5},{rgb:B,coverage:15.5}];
const opts={baselineConfirmed:true as const,maxWork:1_200_000};
function raster(w=1024,h=256):V4ComparisonSample{return {data:new Uint8ClampedArray(w*h*4),width:w,height:h,name:'actual-high'};}
function paint(r:V4ComparisonSample,x:number,y:number,c:V2Rgb,alpha=255){r.data.set([...c,alpha],4*(y*r.width+x));}
function rect(r:V4ComparisonSample,x:number,y:number,w:number,h:number,c:V2Rgb,alpha=255){for(let yy=y;yy<y+h;yy++)for(let xx=x;xx<x+w;xx++)paint(r,xx,yy,c,alpha);}
function wire(high=raster(),color=R){rect(high,40,20,350,180,A);rect(high,430,90,480,9,B);rect(high,430,94,480,1,color);return high;}
function sourceReport(lo:V4ComparisonSample,hi:V4ComparisonSample,b=[A,B]):V4HighResReport{return discoverV4HighResSupplements(lo.data,lo.width,lo.height,[hi],b,{maxSupplementCandidates:8});}
function proposed(rgb:V2Rgb,hi:V4ComparisonSample):V4HighResSupplement{return {rgb,sampleName:hi.name??'alternate',sampleSide:Math.max(hi.width,hi.height),source:'regional',nearestBaselineDistance:100,opaqueSupportPixels:30,independentPixels:30,componentCount:1,largestComponent:30,largestExtent:30,projectedSignal:200,projectedCells:5,projectionResidualImprovement:.9,projectionSignalRetained:1,hypothetical:true};}
function report(lo:V4ComparisonSample,hi:V4ComparisonSample,colors:V2Rgb[]):V4HighResReport{return {supplements:colors.map(c=>proposed(c,hi)),sampleChecks:[checkV4HighResRegistration(lo.data,lo.width,lo.height,hi)],budgetExceeded:false};}
const select=(lo:V4ComparisonSample,hi:V4ComparisonSample,r:V4HighResReport,b=baseline)=>fitV4HighResSelection(lo.data,lo.width,lo.height,[hi],b,r,opts);

test('actual 1024 source thin wire missing as a literal 512 RGB is independently supported and reproduced',()=>{
 const hi=wire(),lo=createV4RegisteredPrimary(hi,512)!;
 assert.equal(lo.width,512);assert.ok(!Array.from({length:lo.width*lo.height},(_,p)=>lo.data[4*p+3]&&lo.data[4*p]===R[0]&&lo.data[4*p+1]===R[1]&&lo.data[4*p+2]===R[2]).some(Boolean));
 const r=sourceReport(lo,hi);assert.ok(r.supplements.some(s=>s.rgb[0]>160&&s.rgb[1]<80),JSON.stringify(r));
 const beforeHi=hi.data.slice(),beforeLo=lo.data.slice(),q=select(lo,hi,r);
 assert.ok(q.accepted,JSON.stringify(q));assert.equal(q.canConfirmPrintability,false);assert.equal(q.trials.length,1);const t=q.trials[0];assert.ok(t.coherentPixels>=400&&t.metrics[0].improvedMassPercent>=90);assert.ok(t.forward?.accepted);assert.ok(t.metrics[1].alternativeSpatialAccepted);assert.deepEqual(q.paletteSupport?.slice(0,2),baseline);assert.ok(q.paletteSupport![2].coverage>0);assert.deepEqual(hi.data,beforeHi);assert.deepEqual(lo.data,beforeLo);
});
test('actual independent compact high-resolution accent corroborates in primary, with no global area threshold',()=>{
 const hi=raster(256,192);rect(hi,10,10,100,100,A);rect(hi,140,50,45,75,B);rect(hi,160,63,3,3,G);const lo=createV4RegisteredPrimary(hi,64)!;
 const r=sourceReport(lo,hi);assert.ok(r.supplements.some(s=>s.rgb[1]>160),JSON.stringify(r));const q=select(lo,hi,r);assert.ok(q.accepted,JSON.stringify(q));assert.equal(q.trials[0].coherentPixels,9);assert.ok(q.paletteSupport![2].coverage<1);
});
test('chord/interpolation color cannot pass even if previous discovery purported a positive state',()=>{
 const mixed=A.map((x,i)=>Math.round((x+B[i])/2)) as unknown as V2Rgb,hi=raster(256,192);
 rect(hi,10,10,100,100,A);rect(hi,130,45,70,7,B);rect(hi,130,48,70,1,mixed);
 const lo=createV4RegisteredPrimary(hi,128)!,r=report(lo,hi,[mixed]);assert.equal(r.sampleChecks[0].accepted,true);const q=select(lo,hi,r);
 assert.equal(q.accepted,false);assert.ok(q.trials[0].metrics[0]?.baselineMean<4,JSON.stringify(q));assert.equal(q.paletteSupport,undefined);
});
test('invented high-resolution detail with no primary trace is rejected despite near-global registration',()=>{
 const hi=raster(256,192);rect(hi,20,20,90,120,A);rect(hi,115,75,90,7,B);rect(hi,115,78,90,1,R);const lo=createV4RegisteredPrimary(hi,64)!;
 const invented={...hi,data:hi.data.slice()};rect(invented,150,78,5,1,G);
 const r=report(lo,invented,[G]);assert.equal(r.sampleChecks[0].accepted,true,JSON.stringify(r));const q=select(lo,invented,r,[...baseline,{rgb:R,coverage:.2}]);assert.equal(q.accepted,false);assert.equal(q.trials[0].forward?.accepted,false,JSON.stringify(q));assert.equal(q.paletteSupport,undefined);
});
test('two supplemental swatches are individually ablated against each other; a tint does not acquire a form',()=>{
 const hi=raster(256,192),tint=R.map((x,i)=>Math.round((x+B[i])/2)) as unknown as V2Rgb;
 rect(hi,10,10,100,100,A);rect(hi,125,45,100,20,B);rect(hi,130,49,60,1,R);rect(hi,130,57,60,1,tint);
 const lo=createV4RegisteredPrimary(hi,128)!,r=report(lo,hi,[tint,R]),q=select(lo,hi,r);
 assert.equal(q.accepted,false);assert.ok(q.trials[0].metrics[0].baselineMean<4,JSON.stringify(q));assert.equal(q.paletteSupport,undefined);
});
test('unregistered, duplicate, hidden RGB and budget cases cannot invent an addition',()=>{
 const hi=wire(),lo=createV4RegisteredPrimary(hi,512)!,r=sourceReport(lo,hi);
 const unrelated=raster();rect(unrelated,40,20,350,180,G);const bad=select(lo,unrelated,r);assert.equal(bad.accepted,false);assert.match(bad.reason,/registered/);
 const duplicate=select(lo,hi,report(lo,hi,[A]));assert.equal(duplicate.accepted,false);assert.equal(duplicate.trials.length,0);
 const budget=fitV4HighResSelection(lo.data,lo.width,lo.height,[hi],baseline,r,{...opts,maxWork:1});assert.equal(budget.accepted,false);
 const hidden={...hi,data:hi.data.slice()};for(let k=0;k<hidden.data.length;k+=4)if(!hidden.data[k+3])hidden.data.set(G,k);
 const x=select(lo,hidden,r);assert.ok(x.accepted);assert.deepEqual(x.paletteSupport,select(lo,hi,r).paletteSupport);
});

test('two independently distinguishable additions survive leave-one-addition-out with the old palette intact',()=>{
 const hi=raster(512,256);rect(hi,10,10,180,180,A);rect(hi,220,60,220,40,B);rect(hi,230,68,120,1,R);rect(hi,230,82,120,1,G);const lo=createV4RegisteredPrimary(hi,256)!;
 const r=sourceReport(lo,hi);assert.ok(r.supplements.length>=2,JSON.stringify(r));const q=select(lo,hi,r);assert.ok(q.accepted,JSON.stringify(q));assert.equal(q.trials.length,2);assert.deepEqual(q.paletteSupport!.slice(0,2),baseline);assert.ok(q.trials.every(t=>t.forward?.accepted&&t.accepted));
});
