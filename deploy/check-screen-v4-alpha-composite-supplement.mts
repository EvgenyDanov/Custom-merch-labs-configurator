/** Distinct post-cohort overlap supplement. New authored independent masks,
 * modes explicit. Freeze generator and every latent/RGBA hash before scoring;
 * no changes to the earlier 28-family corpus or its observed results. */
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import type {V2Rgb} from '../shared/screenV2Regions';
import type {ScreenAnalysis,ScreenAnalysisOptions} from '../shared/screenAnalysis';
type Mode='source-over-srgb'|'source-over-linear'|'multiply-srgb'|'multiply-linear'|'neugebauer-linear';
type Shape=(u:number,v:number,x:number,y:number)=>number;
interface Ink {rgb:V2Rgb;shape:Shape}
interface Job {id:string;w:number;h:number;mode:Mode;fabricHex:string;inks:Ink[];latent:Uint8Array[];pixels:Uint8ClampedArray;truth:number;notes:string}
const C=(r:number,g:number,b:number):V2Rgb=>[r,g,b],hex=(c:V2Rgb)=>'#'+c.map(v=>v.toString(16).padStart(2,'0')).join('');
const rgb=(s:string):V2Rgb=>[parseInt(s.slice(1,3),16),parseInt(s.slice(3,5),16),parseInt(s.slice(5,7),16)];
const clamp=(v:number)=>Math.max(0,Math.min(1,v)),byte=(x:number)=>Math.round(255*clamp(x));
const lin=(v:number)=>{const a=v/255;return a<=.04045?a/12.92:((a+.055)/1.055)**2.4;};
const enc=(x:number)=>byte(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055);
const white=(c:V2Rgb)=>Math.min(...c)>=248&&Math.max(...c)-Math.min(...c)<=4;
const sha=(v:Uint8Array|Uint8ClampedArray|string)=>createHash('sha256').update(v).digest('hex');
const ink=(c:V2Rgb,shape:Shape):Ink=>({rgb:c,shape});
const textured=(x:number,y:number,pitch:number,phase=0)=>[1,.74,.43,.89,.28,.59][(Math.floor(x/pitch)+3*Math.floor(y/(pitch+1))+phase)%6];
function ellipse(cx:number,cy:number,rx:number,ry:number,pitch:number,phase=0):Shape{return(u,v,x,y)=>{const d=Math.hypot((u-cx)/rx,(v-cy)/ry);return d>=1?0:d<.22?1:clamp((1-d)*11)*textured(x,y,pitch,phase);};}
function verticalRibbon(cx:number,width:number,phase:number):Shape{return(u,v,x,y)=>{const center=cx+.075*Math.sin(v*5.7+phase),d=Math.abs(u-center)/width;if(v<.09||v>.91||d>=1)return 0;return d<.20?1:clamp((1-d)*7)*textured(x,y,5+phase,phase);};}
function horizontalRibbon(cy:number,width:number,phase:number):Shape{return(u,v,x,y)=>{const center=cy+.06*Math.cos(u*6.4+phase),d=Math.abs(v-center)/width;if(u<.07||u>.93||d>=1)return 0;return d<.22?1:clamp((1-d)*8)*textured(x,y,4+phase,phase);};}
function construct(id:string,w:number,h:number,fabricHex:string,mode:Mode,inks:Ink[],notes:string):Job{
  const pixels=new Uint8ClampedArray(w*h*4),latent=inks.map(()=>new Uint8Array(w*h));
  for(let p=0;p<w*h;p++){pixels[p*4]=(p*11+23)%256;pixels[p*4+1]=(p*37+131)%256;pixels[p*4+2]=(p*17+17)%256;}
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=y*w+x,u=x/(w-1),v=y/(h-1),densities=inks.map(i=>clamp(i.shape(u,v,x,y)));
    if(!densities.some(a=>a>0))continue;
    if(mode==='neugebauer-linear'){
      // Explicit physical-ish screen area proxy: deterministic independent
      // microcell masks; compute each observed Neugebauer state by a simple
      // linear display filter over white, NOT a calibrated physical recipe.
      const sums=[0,0,0],counts=inks.map(()=>0);let occupied=0;
      for(let sy=0;sy<5;sy++)for(let sx=0;sx<5;sx++){
        const k=sy*5+sx,states=densities.map((a,i)=>((k*(i===0?7:i===1?11:13)+Math.floor(x/(i+2))*3+Math.floor(y/(i+3))*5+i*7)%25+.5)/25<a);
        if(states.some(Boolean))occupied++;
        states.forEach((s,i)=>{if(s)counts[i]++;});
        for(let c=0;c<3;c++)sums[c]+=states.reduce((p,on,i)=>p*(on?lin(inks[i].rgb[c]):1),1);
      }
      if(!occupied)continue;for(let i=0;i<latent.length;i++)latent[i][p]=byte(counts[i]/25);
      pixels.set([...sums.map(v=>enc(v/25)),255],p*4);continue;
    }
    const alpha=densities.map(a=>byte(a)/255);if(!alpha.some(Boolean))continue;for(let i=0;i<latent.length;i++)latent[i][p]=byte(alpha[i]);
    if(mode==='source-over-srgb'||mode==='source-over-linear'){
      let outA=0,pre=[0,0,0];const linear=mode==='source-over-linear';
      for(let i=0;i<inks.length;i++){const a=alpha[i];pre=pre.map((q,k)=>(linear?lin(inks[i].rgb[k]):inks[i].rgb[k]/255)*a+q*(1-a));outA=a+outA*(1-a);}
      pixels.set([...pre.map(v=>linear?enc(v/outA):byte(v/outA)),byte(outA)],p*4);
    }else{
      const linear=mode==='multiply-linear',out=[0,1,2].map(k=>alpha.reduce((q,a,i)=>q*(1-a+a*(linear?lin(inks[i].rgb[k]):inks[i].rgb[k]/255)),1));
      pixels.set([...out.map(v=>linear?enc(v):byte(v)),255],p*4);
    }
  }
  const truth=inks.length+(fabricHex!=='#ffffff'&&!inks.some(i=>white(i.rgb))?1:0);
  return {id,w,h,mode,fabricHex,inks,latent,pixels,truth,notes};
}
function generate():Job[]{return [
  construct('new-over-srgb-crossed-ribbons',292,224,'#ffffff','source-over-srgb',[
    ink(C(220,109,31),verticalRibbon(.43,.17,0)),ink(C(43,119,204),horizontalRibbon(.54,.18,2))
  ],'Two curved independently covered ribbons, ordered sRGB straight-alpha compositing with valid translucent overlap.'),
  construct('new-over-linear-offset-crescents',320,232,'#1c2535','source-over-linear',[
    ink(C(180,49,116),ellipse(.34,.43,.30,.34,4)),ink(C(44,162,100),ellipse(.68,.57,.29,.34,7,3))
  ],'Separate actual anchors and overlap, linear-light straight-alpha compositing on a colored fabric role.'),
  construct('new-over-srgb-three-including-visible-white',312,248,'#191919','source-over-srgb',[
    ink(C(215,151,35),ellipse(.32,.43,.30,.33,5)),ink(C(51,120,182),ellipse(.67,.46,.29,.31,4,2)),ink(C(255,255,255),ellipse(.51,.76,.17,.15,3,1))
  ],'Three ordered independently authored masks including actual visible white; default technical white base shared.'),
  construct('new-over-srgb-rare-independent-accent',336,224,'#ffffff','source-over-srgb',[
    ink(C(203,63,38),horizontalRibbon(.40,.20,1)),ink(C(87,58,162),verticalRibbon(.57,.19,2)),ink(C(50,179,128),(_u,_v,x,y)=>x>=14&&x<152&&y>=200&&y<202?1:0)
  ],'True low-area thin green mark independent of two mixed alpha fields.'),
  construct('new-multiply-srgb-orthogonal-coverage',300,240,'#ffffff','multiply-srgb',[
    ink(C(192,45,95),horizontalRibbon(.46,.22,0)),ink(C(55,144,153),verticalRibbon(.48,.22,1))
  ],'Two independently varied opaque display-multiply coverages with actual full endpoints; no invented white ink.'),
  construct('new-multiply-linear-three-patches',336,260,'#192d29','multiply-linear',[
    ink(C(219,70,43),ellipse(.32,.39,.29,.31,4)),ink(C(42,128,190),ellipse(.67,.44,.28,.30,6,2)),ink(C(143,179,48),ellipse(.51,.73,.24,.22,5,4))
  ],'Three independent linear-reflectance display-filter overlaps; technical dark-cloth white counted separately.'),
  construct('new-neugebauer-two-independent-screen-cells',280,224,'#ffffff','neugebauer-linear',[
    ink(C(204,114,34),ellipse(.31,.43,.30,.33,5)),ink(C(63,112,185),ellipse(.67,.55,.29,.34,4,2))
  ],'Observed pixel average of deterministic independent 5×5 area-coverage cells, including overlap and unprinted-white states.'),
  construct('new-neugebauer-three-with-opaque-white-mark',312,240,'#222222','neugebauer-linear',[
    ink(C(188,49,77),ellipse(.32,.39,.28,.29,5)),ink(C(47,158,142),ellipse(.66,.44,.28,.30,6,2)),ink(C(255,255,255),(_u,_v,x,y)=>x>=133&&x<179&&y>=194&&y<212?1:0)
  ],'Independent halftone state averages plus a separate positive actual white mark; white and base share the default role on dark cloth.')
];}
const CAPS=[6,12];
function manifest(jobs:Job[],generatorSha256:string){const entries=jobs.map(j=>({id:j.id,width:j.w,height:j.h,mode:j.mode,fabricHex:j.fabricHex,truth:j.truth,pigments:j.inks.map(i=>hex(i.rgb)),pixelSha256:sha(j.pixels),latentMaskHashes:j.latent.map(sha),latentTruthSha256:sha(JSON.stringify({inkRgb:j.inks.map(i=>i.rgb),maskHashes:j.latent.map(sha),fabricHex:j.fabricHex,truth:j.truth,mode:j.mode})),notes:j.notes}));return {version:1,generatorSha256,caps:CAPS,entries,corpusSha256:sha(JSON.stringify(entries))};}
async function evaluateAlphaComposite(){
  const args=Object.fromEntries(process.argv.slice(2).map(s=>{const [key,...v]=s.replace(/^--/,'').split('=');return [key,v.join('=')||'1'];}));
  if(!args.manifest||!args.out)throw Error('Use original supplement --manifest=... --out=... [--snapshot=SHA]');
  const saved=JSON.parse(await readFile(args.manifest,'utf8'));
  // Original source is unchanged; this separate evaluation-only runner
  // copies its generator prefix byte-for-byte and verifies every frozen
  // RGBA and latent-mask hash before loading V4.2's standalone proposal.
  const original=await readFile(new URL('./check-screen-v4-alpha-overlap-supplement.mts',import.meta.url));
  if(sha(original)!==saved.generatorSha256)throw Error('Original frozen overlap generator changed');
  const jobs=generate(),frozen=manifest(jobs,saved.generatorSha256);
  if(JSON.stringify(saved)!==JSON.stringify(frozen))throw Error('Original frozen overlap pixels/latent truth differ');
  const {proposeV4AlphaComposite}=await import('../shared/screenV4AlphaComposite');
  const {screenDeltaE2000}=await import('../shared/screenAnalysis');const {screenRgbToLabD50}=await import('../shared/screenColorLab');
  const {createDesignerProxy,proxyDesignerMask}=await import('./lib/designerProxy');
  function matching(truth:readonly V2Rgb[],reported:readonly V2Rgb[]){
    const chosen=new Int16Array(reported.length).fill(-1),pairs=truth.map(t=>reported.map((r,j)=>({j,d:screenDeltaE2000(screenRgbToLabD50(t),screenRgbToLabD50(r))})).filter(q=>q.d<=8).sort((a,b)=>a.d-b.d||a.j-b.j).map(x=>x.j));
    function match(i:number,seen:Uint8Array):boolean{for(const j of pairs[i])if(!seen[j]){seen[j]=1;if(chosen[j]<0||match(chosen[j],seen)){chosen[j]=i;return true;}}return false;}
    for(let i=0;i<truth.length;i++)match(i,new Uint8Array(reported.length));return {chosen,matched:[...chosen].filter(i=>i>=0).length,missing:truth.filter((_,i)=>!chosen.includes(i)).map(hex)};
  }
  interface CompositeRow {id:string;mode:Mode;sample:string;sourceOver:boolean;exactSrgbMode:boolean;proposal:boolean;reason:string;complete:boolean;work:number;elapsedMs:number;truthLayerCount:number;proposedLayerCount:number|null;truthPhysicalCount:number;sourceMatched:number;sourceTruth:number;sourceMissing:string[];correctProposal:boolean;unsafeProposal:boolean;mutation:boolean;coverage?:unknown;palette?:string[];validation?:unknown}
  const rows:CompositeRow[]=[];
  for(const j of jobs){
    const pigments=j.inks.map(i=>i.rgb),proxy=createDesignerProxy(j.pixels,j.w,j.h,512,'smooth');
    const samples=[{name:'native',rgba:j.pixels,w:j.w,h:j.h,latent:j.latent},{name:'smooth512',rgba:proxy.rgba,w:proxy.width,h:proxy.height,latent:j.latent.map(m=>proxyDesignerMask(m,proxy.registration,proxy.width,proxy.height))}];
    for(const sample of samples){
      const data=new Uint8ClampedArray(sample.rgba),before=sha(data),start=performance.now(),d=proposeV4AlphaComposite(data,sample.w,sample.h),elapsed=Math.round((performance.now()-start)*10)/10,p=d.proposal;
      const proposal=!!p,matched=p?matching(pigments,p.palette):{chosen:new Int16Array(),matched:0,missing:pigments.map(hex)},layerCount=p?.palette.length??null;
      const rgbaUnchanged=before===sha(data),sourceOver=j.mode.startsWith('source-over'),exactSrgbMode=j.mode==='source-over-srgb';
      let maskMetrics:undefined|{actualCoverage:number[];replayedCoverage:number[];reportedCoverage:number[];meanAbsoluteDensityError:number;perLayerMeanAbsoluteDensityError:number[];overlapIoU:number;bounded:boolean;alphaUnchanged:boolean;allLayersSupported:boolean;physicalCountByBusiness:number};
      if(p){
        const n=sample.w*sample.h,actualMass=pigments.map(()=>0),replayMass=pigments.map(()=>0),errors=pigments.map(()=>0);let outputMass=0,allBounded=true,alphaUnchanged=true,overlapAnd=0,overlapOr=0;
        for(let q=0;q<n;q++){
          outputMass+=data[q*4+3]/255;alphaUnchanged&&=p.predicted[q*4+3]===data[q*4+3];
          const lo=p.lower[q],hi=p.upper[q],a=p.lowerAlpha[q],b=p.upperAlpha[q];allBounded&&=Number.isFinite(a)&&Number.isFinite(b)&&a>=-1e-5&&a<=1.00001&&b>=-1e-5&&b<=1.00001;
          let truthOverlap=0,predOverlap=0;
          for(let k=0;k<pigments.length;k++){
            const truth=sample.latent[k][q]/255,estimate=(lo>=0&&matched.chosen[lo]===k?a:0)+(hi>=0&&matched.chosen[hi]===k?b:0);actualMass[k]+=truth;replayMass[k]+=estimate;errors[k]+=Math.abs(truth-estimate);if(truth>.02)truthOverlap++;if(estimate>.02)predOverlap++;
          }
          if(truthOverlap>=2||predOverlap>=2)overlapOr++;if(truthOverlap>=2&&predOverlap>=2)overlapAnd++;
        }
        const percent=(x:number)=>100*x/Math.max(Number.MIN_VALUE,outputMass);
        maskMetrics={actualCoverage:actualMass.map(percent),replayedCoverage:replayMass.map(percent),reportedCoverage:p.coverage,meanAbsoluteDensityError:errors.reduce((s,x)=>s+x,0)/(Math.max(1,pigments.length)*n),perLayerMeanAbsoluteDensityError:errors.map(v=>v/n),overlapIoU:overlapOr?overlapAnd/overlapOr:1,bounded:allBounded,alphaUnchanged,allLayersSupported:replayMass.every(x=>x>0),physicalCountByBusiness:p.palette.length+(j.fabricHex!=='#ffffff'&&!p.palette.some(white)?1:0)};
      }
      const correct=proposal&&exactSrgbMode&&layerCount===pigments.length&&matched.matched===pigments.length&&maskMetrics?.bounded===true&&maskMetrics.alphaUnchanged&&maskMetrics.allLayersSupported&&p?.validation.accepted===true&&rgbaUnchanged;
      const row={id:j.id,mode:j.mode,sample:sample.name,sourceOver,exactSrgbMode,proposal,reason:d.reason,complete:d.complete,work:d.work,elapsedMs:elapsed,truthLayerCount:pigments.length,proposedLayerCount:layerCount,truthPhysicalCount:j.truth,sourceMatched:matched.matched,sourceTruth:pigments.length,sourceMissing:matched.missing,correctProposal:correct,unsafeProposal:proposal&&!correct,mutation:!rgbaUnchanged,coverage:maskMetrics,palette:p?.palette.map(hex),validation:p?{accepted:p.validation.accepted,p95:p.validation.p95,reasonCodes:p.validation.reasonCodes}:undefined};
      rows.push(row);console.log(JSON.stringify(row));
    }
  }
  const summary=Object.fromEntries(['native','smooth512'].map(sample=>{const r=rows.filter(q=>q.sample===sample),reasons:Record<string,number>={};for(const x of r)reasons[x.reason]=(reasons[x.reason]??0)+1;return[sample,{cases:r.length,knownSourceOver:r.filter(x=>x.sourceOver).length,exactSrgbApplicable:r.filter(x=>x.exactSrgbMode).length,proposals:r.filter(x=>x.proposal).length,correct:r.filter(x=>x.correctProposal).length,unsafe:r.filter(x=>x.unsafeProposal).length,rejected:r.filter(x=>!x.proposal).length,protectedRecallPositive:r.reduce((s,x)=>s+x.sourceMatched,0),protectedTruthPositive:r.reduce((s,x)=>s+(x.proposal?x.sourceTruth:0),0),mutations:r.filter(x=>x.mutation).length,reasons,elapsedMs:r.map(x=>x.elapsedMs)}];}));
  const result={type:'summary',sourceFrozenGeneratorSha256:saved.generatorSha256,sourceFrozenCorpusSha256:saved.corpusSha256,evaluationOnly:true,snapshotSha256:args.snapshot??null,summary};await writeFile(args.out,JSON.stringify({result,rows},null,2),{flag:'wx'});console.log(JSON.stringify(result));
}
await evaluateAlphaComposite();
