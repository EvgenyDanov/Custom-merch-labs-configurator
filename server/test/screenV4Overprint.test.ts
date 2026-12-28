import {test} from 'node:test';
import assert from 'node:assert/strict';
import {screenDeltaE2000} from '../../shared/screenAnalysis';
import {screenRgbToLabD50} from '../../shared/screenColorLab';
import {fitScreenV4Overprint,screenV4OverprintCoverage,screenV4PredictOverprint,screenV4ReplayOverprint,type ScreenV4Rgb} from '../../shared/screenV4Overprint';
const rgb=(r:number,g:number,b:number):ScreenV4Rgb=>[r,g,b];
const W=rgb(255,255,255),D=rgb(20,25,30),C=rgb(20,170,235),Y=rgb(255,225,12),R=rgb(220,28,40);
function field(w:number,h:number,fun:(x:number,y:number)=>[ScreenV4Rgb,number]){const data=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const [c,a]=fun(x,y);data.set([...c,a],(y*w+x)*4);}return data;}
const opts={includeMasks:true,includeResidual:true} as const;

test('multiply-screen: separately variable overlapping densities fit green outside the opaque convex gamut',()=>{
 const w=30,h=30,palette=[{rgb:C},{rgb:Y}],source=field(w,h,(x,y)=>[screenV4PredictOverprint(W,C,Y,x/(w-1),y/(h-1),0,'multiply-screen'),255]);
 const r=fitScreenV4Overprint(source,w,h,palette,{...opts,models:['multiply-screen'],maxDeltaE:2});
 assert.equal(r.complete,true);assert.ok(r.fittedCoverage>98);assert.ok(r.p95DeltaE<1.6);assert.ok(r.overlapCoverage>15);assert.ok(r.competing.singleInk.p95DeltaE>10);
 const a=r.masks!;const k=15*w+15;assert.ok(a.primaryDensity[k]>85&&a.secondaryDensity[k]>85);assert.equal(r.canConfirmPrintability,false);
});
test('opaque-over: linear-light overlap is not restricted to maxForms or an exclusive label per pixel',()=>{
 const w=21,h=21,source=field(w,h,(x,y)=>[screenV4PredictOverprint(W,R,C,x/(w-1),y/(h-1),0,'opaque-over'),255]);
 const r=fitScreenV4Overprint(source,w,h,[{rgb:R},{rgb:C}],{...opts,models:['opaque-over'],maxDeltaE:1.5});
 assert.ok(r.complete&&r.fittedCoverage>99);assert.ok(r.p95DeltaE<1);assert.ok(r.overlapCoverage>12);assert.ok(r.competing.singleInk.p95DeltaE>8);
});
test('dark fabric and variable white base: independent tint/opaque layers recover forward digital color; mask alpha baked only on demand',()=>{
 const w=16,h=16,source=field(w,h,(x,y)=>[screenV4PredictOverprint(D,R,C,.55*x/(w-1),.6*y/(h-1),.35+.3*(x+y)/(w+h-2),'opaque-over'),64+(x+y)%3*64]);
 const before=source.slice(),r=fitScreenV4Overprint(source,w,h,[{rgb:R},{rgb:C}],{...opts,substrateRgb:D,whiteBase:'variable',allowWhiteBaseArtwork:true,models:['opaque-over'],maxDeltaE:1.5});
 assert.ok(r.complete&&r.fittedCoverage>98);assert.ok(r.whiteBaseCoverage>10);assert.ok(r.p95DeltaE<1);assert.deepEqual(source,before);const m=r.masks!;assert.equal(m.alphaBaked,false);
 for(let k=0;k<w*h;k++)assert.equal(m.sourceAlpha[k],source[k*4+3]);
 const b=screenV4OverprintCoverage(m,-1);for(let k=0;k<w*h;k++)assert.equal(b[k],Math.round(m.whiteBaseDensity[k]*m.sourceAlpha[k]/255));
});
test('literal opaque white on white, black on black and tiny flat accents are positive supplied anchors',()=>{
 const palette=[{rgb:W},{rgb:rgb(0,0,0)},{rgb:R},{rgb:C},{rgb:Y},{rgb:rgb(16,190,40)},{rgb:rgb(90,40,130)},{rgb:rgb(160,93,30)}];
 const w=20,h=20,source=field(w,h,(x,y)=>[(x+y===0?palette[7]:palette[Math.floor(x/3)%7]).rgb,255]);
 const r=fitScreenV4Overprint(source,w,h,palette,{...opts,substrateRgb:W});
 assert.ok(r.complete&&r.fittedCoverage>99.99);assert.ok(r.paletteSupport[7].directAnchorPixels===1);assert.ok(r.paletteSupport[0].directAnchorPixels>0);assert.ok(r.paletteSupport[0].densityMass>0);assert.equal(r.paletteSupport.length,8);
 const q=fitScreenV4Overprint(Uint8Array.of(0,0,0,255),1,1,[{rgb:rgb(0,0,0)}],{...opts,substrateRgb:rgb(0,0,0)});assert.equal(q.fittedCoverage,100);assert.equal(q.paletteSupport[0].densityMass,1);
});
test('unassociated alpha does not resurrect hidden RGB or turn opacity variations into new inks',()=>{
 const source=Uint8Array.of(255,0,255,0,220,28,40,24,220,28,40,128,220,28,40,255),r=fitScreenV4Overprint(source,4,1,[{rgb:R}],opts),m=r.masks!;
 assert.equal(r.visiblePixels,3);assert.equal(r.examinedPixels,3);assert.equal(m.primary[0],-1);assert.deepEqual(Array.from(m.sourceAlpha),[0,24,128,255]);assert.deepEqual(Array.from(screenV4OverprintCoverage(m,0)),[0,24,128,255]);assert.equal(r.paletteSupport[0].directAnchorPixels,3);
});
test('background endpoint is not silently allowed; a missing foreign ink stays a residual',()=>{
 const q=fitScreenV4Overprint(Uint8Array.of(255,255,255,255),1,1,[{rgb:rgb(0,0,0)}],{...opts,models:['opaque-over']});assert.equal(q.fittedCoverage,0);assert.equal(q.residualLargest,1);
 const r=fitScreenV4Overprint(Uint8Array.of(255,255,255,255),1,1,[{rgb:rgb(0,0,0)}],{...opts,allowFabricEndpoint:true,models:['opaque-over']});assert.equal(r.fittedCoverage,100);assert.equal(r.paletteSupport[0].densityMass,0);
 const s=fitScreenV4Overprint(Uint8Array.of(0,255,0,255),1,1,[{rgb:R}],{...opts,models:['opaque-over']});assert.equal(s.fittedCoverage,0);assert.equal(s.residualLargest,1);
});
test('local pair evidence is explicit; witness gating rejects spatially unrelated mixture',()=>{
 const w=25,h=3,pair=screenV4PredictOverprint(W,C,Y,.8,.8,0,'multiply-screen'),source=field(w,h,(x,y)=>[x===0?C:x===2?Y:pair,255]);const labels=new Int16Array(w*h).fill(-1);for(let y=0;y<h;y++){labels[y*w]=0;labels[y*w+2]=1;}
 const r=fitScreenV4Overprint(source,w,h,[{rgb:C},{rgb:Y}],{...opts,models:['multiply-screen'],localEvidence:{labels,radius:3,requirePairWitness:true},blockSize:4});
 assert.equal(r.localPairEvidence.complete,true);assert.ok(r.localPairEvidence.witnessedPixels>0);assert.ok(r.localPairEvidence.unwitnessedPixels>0);assert.ok(r.localPairEvidence.unwitnessedLargest>20);assert.ok(r.fittedCoverage<40);assert.ok(r.blockResiduals?.meanDeltaE[3]!>10);
});
test('bounded work fails closed; low digital residual is never photo suitability evidence; holdout independently evaluated',()=>{
 const w=24,h=24,source=field(w,h,(x,y)=>[[x*11,y*11,(x*17+y*31)%256],255]),palette=[{rgb:C},{rgb:Y},{rgb:R}],evaluationMask=Uint8Array.from({length:w*h},(_,i)=>i%3===0?1:0);
 const q=fitScreenV4Overprint(source,w,h,palette,{...opts,maxWork:5,evaluationMask});assert.equal(q.complete,false);assert.equal(q.reason,'budget');assert.equal(q.work,5);assert.equal(q.visiblePixels,192);assert.ok(q.examinedPixels<192);assert.equal(q.canConfirmPrintability,false);
 const r=fitScreenV4Overprint(source,w,h,palette,{...opts,evaluationMask});assert.equal(r.complete,true);assert.equal(r.examinedPixels,192);assert.equal(r.canConfirmPrintability,false);assert.equal(r.diagnosticOnly,true);assert.equal(r.physicallyCalibrated,false);
});

test('encoded-space compositor diagnostic and quantised mask replay exactly reproduce reported residuals',()=>{
 const w=17,h=17,palette=[{rgb:R},{rgb:C}],source=field(w,h,(x,y)=>[screenV4PredictOverprint(W,R,C,x/(w-1),y/(h-1),0,'opaque-over','encoded'),64+(x+y)%3*64]);
 const result=fitScreenV4Overprint(source,w,h,palette,{...opts,models:['opaque-over'],opaqueSpace:'encoded',maxDeltaE:1});
 const replay=screenV4ReplayOverprint(result.masks!,palette,W);assert.ok(result.complete&&result.fittedCoverage>98);assert.ok(result.p95DeltaE<.6);
 for(let k=0;k<source.length;k+=4){assert.equal(replay[k+3],source[k+3]);const de=screenDeltaE2000(screenRgbToLabD50([source[k],source[k+1],source[k+2]]),screenRgbToLabD50([replay[k],replay[k+1],replay[k+2]]));assert.ok(Math.abs(de-result.residual![k/4])<1e-4);}
});
test('dark fabric solid underbase × multiplicative independent inks',()=>{
 const w=20,h=20,palette=[{rgb:C},{rgb:Y}],source=field(w,h,(x,y)=>[screenV4PredictOverprint(D,C,Y,x/(w-1),y/(h-1),1,'multiply-screen'),255]);
 const result=fitScreenV4Overprint(source,w,h,palette,{...opts,substrateRgb:D,whiteBase:'solid',models:['multiply-screen'],allowWhiteBaseArtwork:true,maxDeltaE:2});
 assert.ok(result.complete&&result.fittedCoverage>98);assert.ok(result.whiteBaseCoverage>99);assert.ok(result.overlapCoverage>15);
 const replay=screenV4ReplayOverprint(result.masks!,palette,D);assert.equal(replay[3],255);assert.ok(result.p95DeltaE<1.6);
});
