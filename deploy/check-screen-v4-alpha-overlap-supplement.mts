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
async function main(){
  const args=Object.fromEntries(process.argv.slice(2).map(s=>{const [key,...v]=s.replace(/^--/,'').split('=');return [key,v.join('=')||'1'];}));
  const jobs=generate(),generatorSha256=sha(await readFile(fileURLToPath(import.meta.url))),frozen=manifest(jobs,generatorSha256);
  if(args.freeze){await writeFile(args.freeze,JSON.stringify(frozen,null,2),{flag:'wx'});console.log(JSON.stringify({type:'freeze',families:jobs.length,modes:jobs.map(j=>[j.id,j.mode]),generatorSha256,corpusSha256:frozen.corpusSha256}));return;}
  if(!args.manifest||!args.out)throw Error('Fresh freeze required.');const saved=JSON.parse(await readFile(args.manifest,'utf8'));if(JSON.stringify(saved)!==JSON.stringify(frozen))throw Error('Frozen overlap supplement generator, source or latent truth changed.');
  const {analyzeScreenRgbaV2}=await import('../shared/screenAnalysisV2');const {diagnoseScreenRgbaV4Experimental}=await import('../shared/screenAnalysisV4Experimental');const {screenSourceInks,screenDeltaE2000}=await import('../shared/screenAnalysis');const {screenRgbToLabD50}=await import('../shared/screenColorLab');
  const book=[];for(const r of [0,64,128,192,255])for(const g of [0,64,128,192,255])for(const b of [0,64,128,192,255])book.push({name:`Diagnostic RGB ${hex([r,g,b])}`,hex:hex([r,g,b])});
  function matching(truth:readonly V2Rgb[],reported:readonly V2Rgb[]){const chosen=new Int16Array(reported.length).fill(-1),pairs=truth.map(t=>reported.map((r,j)=>({j,d:screenDeltaE2000(screenRgbToLabD50(t),screenRgbToLabD50(r))})).filter(q=>q.d<=8).sort((a,b)=>a.d-b.d||a.j-b.j).map(x=>x.j));function match(i:number,seen:Uint8Array):boolean{for(const j of pairs[i])if(!seen[j]){seen[j]=1;if(chosen[j]<0||match(chosen[j],seen)){chosen[j]=i;return true;}}return false;}for(let i=0;i<truth.length;i++)match(i,new Uint8Array(reported.length));return {matched:[...chosen].filter(i=>i>=0).length,missing:truth.filter((_,i)=>!chosen.includes(i)).map(hex)};}
  interface Row{id:string;mode:Mode;engine:string;cap:number;elapsedMs:number;status:ScreenAnalysis['status'];codes:string[];unconfirmed:boolean;decision?:string;truth:number;count:number;exact:boolean;sourceTruth:number;sourceMatched:number;sourceMissing:string[];observedTruth:number;observedMatched:number;correctAuto:boolean;unsafeAuto:boolean;manualNumeric:boolean;wrongManualNumeric:boolean;mutation:boolean;sourceSignature:string;roleSignature:string}
  const rows:Row[]=[];
  for(const j of jobs){const pigments=j.inks.map(i=>i.rgb),observed=pigments.filter(c=>{for(let p=0;p<j.pixels.length;p+=4)if(j.pixels[p+3]&&j.pixels[p]===c[0]&&j.pixels[p+1]===c[1]&&j.pixels[p+2]===c[2])return true;return false;});
    for(const cap of CAPS)for(const engine of ['v2','v4.1']){const d=new Uint8ClampedArray(j.pixels),before=sha(d),options:ScreenAnalysisOptions={fabricHex:j.fabricHex,technology:'plastisol',maxForms:cap,book},optionsBefore=JSON.stringify(options),start=performance.now();let a:ScreenAnalysis,decision:string|undefined;if(engine==='v2')a=analyzeScreenRgbaV2(d,j.w,j.h,options);else{const r=diagnoseScreenRgbaV4Experimental(d,j.w,j.h,options);a=r.analysis;decision=r.decision;}
      const elapsedMs=Math.round((performance.now()-start)*10)/10,source=screenSourceInks(a.inks).map(x=>x.sourceHex),m=matching(pigments,source.map(rgb)),obs=matching(observed,source.map(rgb)),exact=a.inks.length===j.truth,unconfirmed=!!a.formCountsUnconfirmed,correctAuto=a.status==='ok'&&!unconfirmed&&exact&&m.matched===pigments.length&&a.inks.length<=cap,manualNumeric=a.status==='manual'&&!unconfirmed&&a.inks.length>0;
      const row:Row={id:j.id,mode:j.mode,engine,cap,elapsedMs,status:a.status,codes:a.reviewCodes??[],unconfirmed,decision,truth:j.truth,count:a.inks.length,exact,sourceTruth:pigments.length,sourceMatched:m.matched,sourceMissing:m.missing,observedTruth:observed.length,observedMatched:obs.matched,correctAuto,unsafeAuto:a.status==='ok'&&!correctAuto,manualNumeric,wrongManualNumeric:manualNumeric&&(!exact||m.matched!==pigments.length),mutation:before!==sha(d)||optionsBefore!==JSON.stringify(options),sourceSignature:source.map(x=>x.toLowerCase()).sort().join(','),roleSignature:a.inks.map(x=>`${x.role}:${x.sourceHex}:${x.whiteArtwork?.sourceHex??''}`).sort().join(',')};rows.push(row);console.log(JSON.stringify(row));
    }
  }
  const q=(n:number[],p:number)=>{const a=n.slice().sort((x,y)=>x-y);return a[Math.min(a.length-1,Math.ceil(a.length*p)-1)]??null;};const summary=(r:Row[])=>({rows:r.length,exact:r.filter(x=>x.exact).length,correctAuto:r.filter(x=>x.correctAuto).length,unsafeAuto:r.filter(x=>x.unsafeAuto).length,sourceMatched:r.reduce((s,x)=>s+x.sourceMatched,0),sourceTruth:r.reduce((s,x)=>s+x.sourceTruth,0),observedMatched:r.reduce((s,x)=>s+x.observedMatched,0),observedTruth:r.reduce((s,x)=>s+x.observedTruth,0),manualNumeric:r.filter(x=>x.manualNumeric).length,wrongManualNumeric:r.filter(x=>x.wrongManualNumeric).length,mutations:r.filter(x=>x.mutation).length,medianMs:q(r.map(x=>x.elapsedMs),.5),p95Ms:q(r.map(x=>x.elapsedMs),.95)});
  const result={type:'summary',generatorSha256,corpusSha256:frozen.corpusSha256,snapshotSha256:args.snapshot??null,engines:Object.fromEntries(['v2','v4.1'].map(engine=>[engine,{cap6:summary(rows.filter(r=>r.engine===engine&&r.cap===6)),cap12:summary(rows.filter(r=>r.engine===engine&&r.cap===12)),sourceOver6:summary(rows.filter(r=>r.engine===engine&&r.cap===6&&r.mode.startsWith('source-over'))),overprint6:summary(rows.filter(r=>r.engine===engine&&r.cap===6&&!r.mode.startsWith('source-over'))),capInvariant:jobs.filter(j=>{const r=rows.filter(x=>x.engine===engine&&x.id===j.id);return r.length===2&&r.every(x=>x.count===r[0].count&&x.sourceSignature===r[0].sourceSignature&&x.roleSignature===r[0].roleSignature);}).length}]))};
  await writeFile(args.out,JSON.stringify({result,rows},null,2),{flag:'wx'});console.log(JSON.stringify(result));
}
await main();
