import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discoverV4CandidateHypotheses} from '../../shared/screenV4Candidates';
import {extractV2Regions,type V2Rgb} from '../../shared/screenV2Regions';
import {discoverV4HighResSupplements} from '../../shared/screenV4HighRes';
import {proposeV4ComparativeEdgePalette,fitV4ComparativeEdge,type V4ComparativeEvidence} from '../../shared/screenV4Comparative';
import type {ScreenAnalysis,ScreenAnalysisOptions} from '../../shared/screenAnalysis';
const dark:V2Rgb=[25,40,55],red:V2Rgb=[200,46,61],fringe:V2Rgb=[37,52,67],accent:V2Rgb=[47,203,96];
const hex=(c:V2Rgb)=>'#'+c.map(v=>v.toString(16).padStart(2,'0')).join('');
const base=(colors:V2Rgb[]):ScreenAnalysis=>({status:'ok',inks:colors.map(c=>({role:'ink',sourceHex:hex(c),hex:hex(c),name:hex(c),deltaE:0,matchPercent:100,coverage:1}))});
const o:ScreenAnalysisOptions={fabricHex:'#ffffff',technology:'plastisol',maxForms:6,book:[]};
type R={data:Uint8ClampedArray;width:number;height:number;name?:string};
function raster(w=96,h=96):R{return {data:new Uint8ClampedArray(w*h*4),width:w,height:h};}
function put(r:R,x:number,y:number,c:V2Rgb,a=255){r.data.set([...c,a],4*(y*r.width+x));}
function fixture(kind:'halo'|'real-transparent-line'|'tiny-opaque-line'='halo'){
  const r=raster();r.name='native';
  for(let y=10;y<86;y++)for(let x=10;x<86;x++){
    if(x===10){const n=(y%3-1)*5;put(r,x,y,[fringe[0]+n,fringe[1]-n,fringe[2]+n],6+y%4);}
    else if(x<48)put(r,x,y,dark);else put(r,x,y,red);
  }
  if(kind==='real-transparent-line')for(let y=20;y<78;y++)put(r,86,y,accent,12+y%4);
  if(kind==='tiny-opaque-line')for(let x=32;x<38;x++)put(r,x,35,accent,255);
  return r;
}
function area(r:R,width=r.width/2,height=r.height/2):R{
  const lo=raster(width,height),sx=r.width/width,sy=r.height/height;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const x0=x*sx,x1=(x+1)*sx,y0=y*sy,y1=(y+1)*sy;let mass=0,rr=0,g=0,b=0;
    for(let yy=Math.floor(y0);yy<Math.min(r.height,Math.ceil(y1));yy++)for(let xx=Math.floor(x0);xx<Math.min(r.width,Math.ceil(x1));xx++){
      const wt=(Math.min(x1,xx+1)-Math.max(x0,xx))*(Math.min(y1,yy+1)-Math.max(y0,yy)),p=4*(yy*r.width+xx),a=r.data[p+3]*wt;
      mass+=a;rr+=a*r.data[p];g+=a*r.data[p+1];b+=a*r.data[p+2];
    }
    if(mass)lo.data.set([rr/mass,g/mass,b/mass,mass/(sx*sy)],4*(y*width+x));
  }
  return lo;
}
function examine(hi:R,colors:V2Rgb[]=[dark,red,fringe],lo=area(hi),comp:R[]=[hi]){
  const baseline=base(colors),regions=extractV2Regions(lo.data,lo.width,lo.height),registration=discoverV4HighResSupplements(lo.data,lo.width,lo.height,comp,colors);
  const report=discoverV4CandidateHypotheses(lo.data,lo.width,lo.height,regions,{sourcePalette:colors,comparisonSamples:comp});
  const proposal=proposeV4ComparativeEdgePalette(report,registration,baseline,Math.max(lo.width,lo.height));
  return {lo,hi,baseline,registration,report,proposal};
}

test('registered exact-area low-alpha halo trial requires successful baseline/alternative fits at BOTH scales',()=>{
  const p=examine(fixture());assert.ok(p.registration.sampleChecks.every(r=>r.accepted));assert.ok(p.proposal,JSON.stringify(p.registration));
  assert.deepEqual(p.proposal.removed,[fringe]);assert.deepEqual(p.proposal.retained,[dark,red]);
  const original=p.lo.data.slice(),native=p.hi.data.slice(),r=fitV4ComparativeEdge(p.lo.data,p.lo.width,p.lo.height,p.hi,o,p.proposal,p.baseline);
  assert.equal(r.accepted,true,JSON.stringify(r));assert.equal(r.metrics?.length,2);assert.ok(r.metrics?.every(m=>m.accepted&&m.baselineCoverage>98.5&&m.alternativeCoverage>98.5));
  assert.deepEqual(p.lo.data,original);assert.deepEqual(p.hi.data,native);
  assert.equal(fitV4ComparativeEdge(p.lo.data,p.lo.width,p.lo.height,p.hi,o,p.proposal,p.baseline,1).accepted,false);
});
test('independently observed one-pixel transparent outline and tiny opaque line are never proposed for removal',()=>{
  for(const kind of ['real-transparent-line','tiny-opaque-line'] as const){
    const p=examine(fixture(kind),[dark,red,fringe,accent]);
    const e=p.report.evidence.find(x=>x.source==='supplied'&&hex(x.rgb)===hex(accent));assert.ok(e?.independent,kind);
    if(p.proposal)assert.ok(!p.proposal.removed.some(c=>hex(c)===hex(accent)),kind);
  }
});
test('unconfirmed baseline, unavailable high-resolution registration and novel high-res anchors block comparative proposal',()=>{
  const p=examine(fixture());assert.ok(p.proposal);
  const prior={...p.baseline,status:'manual' as const,formCountsUnconfirmed:true as const};
  assert.equal(proposeV4ComparativeEdgePalette(p.report,p.registration,prior,p.lo.width),undefined);
  assert.equal(proposeV4ComparativeEdgePalette(p.report,{...p.registration,sampleChecks:p.registration.sampleChecks.map(s=>({...s,accepted:false}))},p.baseline,p.lo.width),undefined);
  assert.equal(proposeV4ComparativeEdgePalette(p.report,{...p.registration,supplements:[{rgb:accent,sampleName:'native',sampleSide:96,source:'regional',nearestBaselineDistance:100,opaqueSupportPixels:6,independentPixels:6,componentCount:1,largestComponent:6,largestExtent:6,projectedSignal:15,projectedCells:3,projectionResidualImprovement:.9,projectionSignalRetained:.9,hypothetical:true}]},p.baseline,p.lo.width),undefined);
});
test('a substituted same-name high-resolution sample cannot reuse registration proof even when both palettes fit perfectly',()=>{
  const p=examine(fixture());assert.ok(p.proposal);
  const swapped={...p.hi,data:p.hi.data.slice()};for(let y=10;y<86;y++)for(let x=11;x<86;x++)if(swapped.data[4*(y*swapped.width+x)+3]===255)put(swapped,x,y,x<48?red:dark);
  const reg=discoverV4HighResSupplements(p.lo.data,p.lo.width,p.lo.height,[swapped],[dark,red,fringe]);assert.ok(reg.sampleChecks.every(s=>!s.accepted),'different spatial artwork must fail independent registration');
  const r=fitV4ComparativeEdge(p.lo.data,p.lo.width,p.lo.height,swapped,o,p.proposal,p.baseline);
  assert.equal(r.accepted,false,'fit stage must reject an unrelated same-name high-res image even if both individual fits are good');
});
test('duplicate sample names must be tied to the selected registered side, not first metadata name match',()=>{
  const hi=fixture(),lo=area(hi),p=examine(hi,undefined,lo);assert.ok(p.proposal);
  // Duplicate lower-side evidence simulates two comparison samples named
  // "native". The selected high registration is side96, not the side48
  // metadata with the same name. Report ordering must not govern selection.
  const report={...p.report,evidence:p.report.evidence.map(e=>({...e,scales:[{...e.scales[0],name:'native'},...e.scales]}))};
  const proposal=proposeV4ComparativeEdgePalette(report,p.registration,p.baseline,p.lo.width);
  assert.ok(proposal,'registered highest native sample should still be used');assert.ok(proposal.edgeObservations.every(e=>e.highSide===hi.width));
});
test('a proposal whose removed set is not the exact complement of retained source inks cannot be approved',()=>{
  const p=examine(fixture());assert.ok(p.proposal);
  const forged:V4ComparativeEvidence={...p.proposal,removed:[red]};
  assert.equal(fitV4ComparativeEdge(p.lo.data,p.lo.width,p.lo.height,p.hi,o,forged,p.baseline).accepted,false);
});

test('relative spatial replay rejects an attempted removal of a coherent low-opacity source feature',()=>{
  const hi=fixture('real-transparent-line');
  // Deliberately separate this candidate from the halo and make an authored
  // coherent straight-RGB translucent stroke that remains visible in both
  // registered scales. Fabric/alpha remain unchanged in the fit.
  for(let y=18;y<82;y++)for(let x=87;x<89;x++)put(hi,x,y,accent,38);
  const p=examine(hi,[dark,red,fringe,accent]);assert.ok(p.registration.sampleChecks[0].accepted);
  if(p.proposal)assert.ok(!p.proposal.removed.some(c=>hex(c)===hex(accent)));
  const attempted:V4ComparativeEvidence={removed:[accent],retained:[dark,red,fringe],sampleName:'native',sampleSide:hi.width,
    edgeObservations:[{rgb:accent,edgeFraction:1,largestNonEdge:0,highSide:hi.width,lowResIndependent:false}]};
  const result=fitV4ComparativeEdge(p.lo.data,p.lo.width,p.lo.height,hi,o,attempted,p.baseline);
  assert.equal(result.accepted,false,JSON.stringify(result));
});
