import {screenTechnologyAllowed} from './printApplications';
import type {V2Regions,V2Rgb} from './screenV2Regions';
import type {V4TonalFamily} from './screenV4Tonal';

type Pixels=Uint8Array|Uint8ClampedArray;
export interface V4RolePigment {rgb:V2Rgb;coverage?:number}
export interface V4RolesOptions {
  fabricHex:string;
  technology:'plastisol'|'water'|'discharge';
  palette:readonly V4RolePigment[];
  regions?:V2Regions;
  tonalFamilies?:readonly V4TonalFamily[];
  /** Explicitly supplied job mode. Never infer a process recipe from RGB. */
  style?:'spot'|'process'|'unknown';
  maxWork?:number;
}
export type V4PhysicalRole='ink'|'underbase'|'underbase-visible-white'|'visible-white'|'top-white'|'discharge-light'|'fabric-knockout'|'process-unresolved';
export interface V4RoleEntry {
  role:V4PhysicalRole;
  paletteIndices:number[];
  sourceRgb?:V2Rgb;
  /** Digital source coverage, never physical film density. */
  sourceCoverage?:number;
  physicalForms:number|null;
  evidence:('palette'|'visible-white'|'independent-white'|'business-default'|'embedded-white'|'frame-matte'|'fabric-matching'|'source-unverified'|'discharge-chemistry'|'process-setting')[];
}
export type V4RolePlanId='default'|'matte-as-fabric'|'separate-top-white'|'matte-and-top-white'|'process-unresolved';
export interface V4RolePlan {
  id:V4RolePlanId;
  forms:number|null;
  roles:V4RoleEntry[];
  /** Alternative physical recipes cannot be inferred with certainty from
   * composited RGB. All alternatives are explicit conditional hypotheses. */
  conditional:boolean;
  requiresPrintDecision:boolean;
  reason:string;
}
export interface V4WhiteRoleEvidence {
  visiblePixels:number;
  opaquePixels:number;
  visibleWeight:number;
  visibleCoverage:number;
  positiveArtworkPixels:number;
  positiveComponentCount:number;
  /** Strong coherent core / two-sided line support, distinct from a single
   * high-contrast point that can also arise from compression ringing. */
  coherentArtworkPixels:number;
  coherentComponentCount:number;
  cleanCoherentComponentCount:number;
  cleanCoherentArtworkPixels:number;
  nearBrightHaloRiskComponents:number;
  isolatedPointWitnesses:number;
  strongArtworkWitness:boolean;
  embeddedArtworkPixels:number;
  embeddedComponentCount:number;
  frameWhiteFraction:number;
  paletteIndices:number[];
  paletteOnlyIndices:number[];
  independentRegionWitness:boolean;
  /** Raw white source actually exists; exact color alone does not tell
   * whether a physical print shop needs a separate top-white screen. */
  sourceVisible:boolean;
  independentlyObserved:boolean;
}
export interface V4BlackMatteEvidence {
  visibleBlackPixels:number;
  opaqueBlackPixels:number;
  frameBlackFraction:number;
  connectedMattePixels:number;
  matteRgb?:V2Rgb;
  matteCoverage:number;
  outsideMatteBlackPixels:number;
  outsideMatteOpaqueBlackPixels:number;
  possibleConnectedLinePixels:number;
  frameMatteObserved:boolean;
  fabricPlausiblyMatches:boolean;
  mattePaletteIndex?:number;
  /** All near-black is part of the border-connected matte, with no positive
   * separate or narrow enclosed source line. Still not author intent. */
  knockoutAlternativeSupported:boolean;
}
export type V4RoleAmbiguity='tonal-gray-plates'|'tonal-white-not-proven'|'white-layer-order'|'opaque-matte-not-alpha'|'fabric-colored-source'|'palette-white-unobserved'|'source-white-not-in-palette'|'discharge-dye-dependent'|'process-unknown-plates'|'technology-incompatible'|'palette-incomplete'|'work-limit';
export interface V4RolesDiagnostic {
  defaultPlan:V4RolePlan;
  alternativePlans:V4RolePlan[];
  estimatedCount:{default:number|null;min:number|null;max:number|null};
  white:V4WhiteRoleEvidence;
  blackMatte:V4BlackMatteEvidence;
  roleAmbiguities:V4RoleAmbiguity[];
  tonalFamilyCount:number;
  neutralPaletteIndices:number[];
  technologyAllowed:boolean;
  complete:boolean;
  work:number;
  reason:'complete'|'work-limit'|'invalid-input';
  /** This is a role/price diagnostic, not validated production separation. */
  physicalInkCountCertified:false;
}
const MAX_PIXELS=1_048_576,MAX_PALETTE=32,DEFAULT_WORK=20_000_000,MAX_WORK=64_000_000;
const hexPattern=/^#[0-9a-f]{6}$/i;
const toRgb=(hex:string):V2Rgb=>[parseInt(hex.slice(1,3),16),parseInt(hex.slice(3,5),16),parseInt(hex.slice(5,7),16)];
const rgb=(data:Pixels,p:number):V2Rgb=>[data[p*4],data[p*4+1],data[p*4+2]];
const maxDiff=(a:V2Rgb,b:V2Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const chroma=(c:V2Rgb)=>Math.max(...c)-Math.min(...c);
const white=(c:V2Rgb)=>Math.min(...c)>=248&&chroma(c)<=4;
const black=(c:V2Rgb)=>Math.max(...c)<=16&&chroma(c)<=8;
const nearBlackPigment=(c:V2Rgb)=>Math.max(...c)<=32&&chroma(c)<=10;
const neutralGray=(c:V2Rgb)=>chroma(c)<=7&&!white(c)&&!black(c);
const validColor=(c:V2Rgb)=>Array.isArray(c)&&c.length===3&&c.every(v=>Number.isFinite(v)&&v>=0&&v<=255);
const round=(v:number)=>Math.round(v*100)/100;
interface Budget {work:number;limit:number;complete:boolean}
function pay(b:Budget,n:number):boolean{if(b.work+n>b.limit){b.complete=false;return false;}b.work+=n;return true;}
const blankWhite=():V4WhiteRoleEvidence=>({visiblePixels:0,opaquePixels:0,visibleWeight:0,visibleCoverage:0,positiveArtworkPixels:0,positiveComponentCount:0,coherentArtworkPixels:0,coherentComponentCount:0,cleanCoherentComponentCount:0,cleanCoherentArtworkPixels:0,nearBrightHaloRiskComponents:0,isolatedPointWitnesses:0,strongArtworkWitness:false,embeddedArtworkPixels:0,embeddedComponentCount:0,frameWhiteFraction:0,paletteIndices:[],paletteOnlyIndices:[],independentRegionWitness:false,sourceVisible:false,independentlyObserved:false});
const blankBlack=():V4BlackMatteEvidence=>({visibleBlackPixels:0,opaqueBlackPixels:0,frameBlackFraction:0,connectedMattePixels:0,matteCoverage:0,outsideMatteBlackPixels:0,outsideMatteOpaqueBlackPixels:0,possibleConnectedLinePixels:0,frameMatteObserved:false,fabricPlausiblyMatches:false,knockoutAlternativeSupported:false});
const emptyPlan=(id:V4RolePlanId='default',reason='No certified role estimate.'):V4RolePlan=>({id,forms:null,roles:[],conditional:false,requiresPrintDecision:true,reason});
function framePixels(w:number,h:number):number[]{const p:number[]=[];for(let x=0;x<w;x++){p.push(x);if(h>1)p.push((h-1)*w+x);}for(let y=1;y<h-1;y++){p.push(y*w);if(w>1)p.push(y*w+w-1);}return p;}
function tinyWhiteWitness(data:Pixels,w:number,h:number,p:number):boolean {
  if(data[p*4+3]<240)return false;const x=p%w,y=Math.floor(p/w);let opaque=0,transparent=0,valid=0;let neighbor:V2Rgb|undefined,uniform=true;
  for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){if(!dx&&!dy)continue;const xx=x+dx,yy=y+dy;if(xx<0||xx>=w||yy<0||yy>=h)continue;valid++;const q=yy*w+xx,a=data[q*4+3],c=rgb(data,q);if(a<24){transparent++;continue;}if(a<240||maxDiff(c,rgb(data,p))<40){uniform=false;continue;}opaque++;if(!neighbor)neighbor=c;else if(maxDiff(c,neighbor)>10)uniform=false;}
  return valid>=6&&(transparent>=6||uniform&&opaque>=4&&opaque+transparent===valid);
}
/** Additional codec/tonal-fringe caution for a positive component. A white
 * overshoot is often next to a much larger near-white field. Inspect a
 * bounded surrounding ring outside the immediate 1px antialiasing edge.
 * This is corroboration for a clean visible mark, not a way to reconstruct
 * encoder provenance or prove physical white ink from a JPEG. */
function cleanWhiteContext(data:Pixels,w:number,h:number,points:Int32Array,n:number,budget:Budget):boolean {
  const radius=Math.min(8,Math.max(4,Math.ceil(Math.max(w,h)/128)+3)),step=Math.max(1,Math.ceil(n/64));
  if(!pay(budget,Math.ceil(n/step)*(radius*2+1)**2))return false;
  let risk=0,eligible=0,brightSamples=0,nonwhiteSamples=0;
  for(let k=0;k<n;k+=step){const p=points[k],x=p%w,y=Math.floor(p/w);let near=0,other=0;
    for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){
      if(Math.max(Math.abs(dx),Math.abs(dy))<=1)continue;
      const xx=x+dx,yy=y+dy;if(xx<0||xx>=w||yy<0||yy>=h)continue;const q=yy*w+xx;if(data[q*4+3]<240)continue;
      const c=rgb(data,q);if(white(c))continue;other++;if(Math.min(...c)>=210&&chroma(c)<=24)near++;
    }
    if(other>=6){eligible++;brightSamples+=near;nonwhiteSamples+=other;if(near>=4&&near>=other*.12)risk++;}
  }
  return !eligible||risk<Math.max(1,eligible*.20)&&brightSamples<=Math.max(6,nonwhiteSamples*.08);
}
/** Local visible-white artwork evidence. The exact white predicate matches
 * the constructor's shared-underbase policy, not a broad "light gray" class.
 * White points on a gradual ramp alone do not manufacture another ink. */
function whiteEvidence(data:Pixels,w:number,h:number,options:V4RolesOptions,total:number,frame:number[],budget:Budget,flags:Uint8Array,queue:Int32Array):V4WhiteRoleEvidence {
  const n=w*h,out=blankWhite();out.paletteIndices=options.palette.flatMap((p,i)=>white(p.rgb)?[i]:[]);
  if(!pay(budget,n*2))return out;
  flags.fill(0);let frameWhite=0;const observedWhite=new Set<number>();
  for(let p=0;p<n;p++)if(data[p*4+3]>0&&white(rgb(data,p))){const c=rgb(data,p);out.visiblePixels++;out.visibleWeight+=data[p*4+3]/255;if(data[p*4+3]>=240)out.opaquePixels++;if(data[p*4+3]>=80)flags[p]=1;for(const id of out.paletteIndices)if(maxDiff(c,options.palette[id].rgb)<=3)observedWhite.add(id);}
  for(const p of frame)if(data[p*4+3]>=240&&white(rgb(data,p)))frameWhite++;
  out.visibleCoverage=total?round(out.visibleWeight/total*100):0;out.frameWhiteFraction=frame.length?frameWhite/frame.length:0;out.sourceVisible=out.visiblePixels>0;
  out.paletteOnlyIndices=out.paletteIndices.filter(i=>!observedWhite.has(i));
  if(!out.sourceVisible)return out;
  // The actual raw pixels remain the source of truth. A region flag from
  // the palette finder is corroborating, never a fabricated white sample.
  const regions=options.regions;if(regions&&regions.labels.length===n&&!regions.overflow){for(let p=0;p<n;p++){
    const id=regions.labels[p];if(id>=0&&regions.candidates[id]?.protected&&white(regions.candidates[id].rgb)&&data[p*4+3]>=80&&white(rgb(data,p))){out.independentRegionWitness=true;break;}
  }}
  for(let p=0;p<n;p++)if(flags[p]){
    flags[p]=0;queue[0]=p;let head=0,tail=1,boundary=0,strong=0,transparent=0,insideOpaqueColor=0,opaque=0,core=0,bilateral=0,frameTouch=false;
    while(head<tail){const q=queue[head++],x=q%w,y=Math.floor(q/w);if(data[q*4+3]>=240){opaque++;
      if(x>0&&x+1<w&&y>0&&y+1<h){
        const neighbors=[q-1,q+1,q-w,q+w];
        if(neighbors.every(v=>data[v*4+3]>=240&&white(rgb(data,v))))core++;
        // A genuine thin white stroke has substantial contrast on BOTH
        // sides, unlike the usual one-sided white fringe next to a near-
        // white/compression transition. Still not proof of codec history.
        const contrasts=(v:number)=>data[v*4+3]<24||data[v*4+3]>=240&&maxDiff(rgb(data,v),rgb(data,q))>=35;
        if(contrasts(neighbors[0])&&contrasts(neighbors[1])||contrasts(neighbors[2])&&contrasts(neighbors[3]))bilateral++;
      }
    }
      const visit=(v:number)=>{const a=data[v*4+3],c=rgb(data,v);if(a>=80&&white(c)){if(flags[v]){flags[v]=0;queue[tail++]=v;}return;}boundary++;
        if(a<24){transparent++;strong++;}else if(a>=240&&maxDiff(c,rgb(data,q))>=28){strong++;insideOpaqueColor++;}
      };
      if(x)visit(q-1);else{frameTouch=true;boundary++;}
      if(x+1<w)visit(q+1);else{frameTouch=true;boundary++;}
      if(y)visit(q-w);else{frameTouch=true;boundary++;}
      if(y+1<h)visit(q+w);else{frameTouch=true;boundary++;}
    }
    const contrast=boundary?strong/boundary:0;
    // Size is a local component witness, not a fraction of the print. A
    // single genuine strongly contrasted white point can still survive.
    const independent=(tail>=3&&contrast>=.55&&(opaque>0||transparent>0))||(tail===1&&tinyWhiteWitness(data,w,h,p));
    if(independent){out.positiveArtworkPixels+=tail;out.positiveComponentCount++;if(tail===1)out.isolatedPointWitnesses++;}
    const coherent=independent&&opaque>=5&&(tail>=9&&core>=1||bilateral>=Math.max(3,Math.ceil(opaque*.35))&&contrast>=.65);
    if(coherent){out.coherentArtworkPixels+=tail;out.coherentComponentCount++;if(cleanWhiteContext(data,w,h,queue,tail,budget)){out.cleanCoherentArtworkPixels+=tail;out.cleanCoherentComponentCount++;}else out.nearBrightHaloRiskComponents++;}
    // A visible white mark entirely surrounded by printed nonwhite pixels
    // makes a separate highlight operation plausible, not necessary. It is
    // intentionally never inferred from a white gradient endpoint alone.
    if(independent&&tail>=4&&opaque>=4&&!frameTouch&&!transparent&&boundary>0&&insideOpaqueColor>=boundary*.65){out.embeddedArtworkPixels+=tail;out.embeddedComponentCount++;}
  }
  out.independentlyObserved=out.positiveArtworkPixels>0||out.independentRegionWitness||out.visibleWeight===total;
  out.strongArtworkWitness=budget.complete&&(out.cleanCoherentComponentCount>0||out.visibleWeight===total);
  return out;
}
function blackMatteEvidence(data:Pixels,w:number,h:number,options:V4RolesOptions,total:number,frame:number[],budget:Budget,flags:Uint8Array,queue:Int32Array):V4BlackMatteEvidence {
  const n=w*h,out=blankBlack();if(!pay(budget,n*2))return out;
  flags.fill(0);let opaqueWeight=0;
  for(let p=0;p<n;p++)if(data[p*4+3]>0&&black(rgb(data,p))){out.visibleBlackPixels++;if(data[p*4+3]>=248){out.opaqueBlackPixels++;flags[p]=1;opaqueWeight+=data[p*4+3]/255;}}
  const seeds=frame.filter(p=>flags[p]===1);out.frameBlackFraction=frame.length?seeds.length/frame.length:0;
  if(w<6||h<6||out.frameBlackFraction<.6||out.opaqueBlackPixels<n*.12)return out;
  let head=0,tail=0,matteWeight=0;const modes=new Map<number,number>();
  for(const p of seeds)if(flags[p]===1){flags[p]=2;queue[tail++]=p;}
  while(head<tail){const p=queue[head++],x=p%w,y=Math.floor(p/w),c=rgb(data,p),key=c[0]*65536+c[1]*256+c[2];modes.set(key,(modes.get(key)??0)+1);matteWeight+=data[p*4+3]/255;
    const visit=(q:number)=>{if(flags[q]===1){flags[q]=2;queue[tail++]=q;}};
    if(x)visit(p-1);if(x+1<w)visit(p+1);if(y)visit(p-w);if(y+1<h)visit(p+w);
  }
  out.connectedMattePixels=tail;out.matteCoverage=total?round(matteWeight/total*100):0;
  out.outsideMatteOpaqueBlackPixels=out.opaqueBlackPixels-tail;out.outsideMatteBlackPixels=out.visibleBlackPixels-tail;
  let mode=0,modeMass=0;for(const [k,v] of modes)if(v>modeMass){modeMass=v;mode=k;}
  out.matteRgb=[mode>>16,(mode>>8)&255,mode&255];
  // Do not call a wholly black image an incidental background matte. The
  // matte must enclose other visible artwork, but can still be intentional.
  out.frameMatteObserved=tail>=n*.12&&tail<n*.98&&total-opaqueWeight>=4;
  if(!out.frameMatteObserved)return out;
  const fabric=toRgb(options.fabricHex),matte=out.matteRgb;
  out.fabricPlausiblyMatches=(maxDiff(fabric,matte)<=12||Math.max(...fabric)<=40&&chroma(fabric)<=12&&maxDiff(fabric,matte)<=36)&&options.fabricHex.toLowerCase()!=='#ffffff';
  const matches=options.palette.flatMap((p,i)=>nearBlackPigment(p.rgb)&&maxDiff(p.rgb,matte)<=10?[i]:[]);
  if(matches.length===1)out.mattePaletteIndex=matches[0];
  // A black outline may be connected to the matte. Detect narrow dark
  // paths with actual strongly contrasting opaque source pixels on both
  // sides. These can be artwork or intentionally unprinted gaps; either way
  // there is no evidence for silently deleting the whole black form.
  const radius=Math.min(5,Math.max(3,Math.ceil(Math.max(w,h)/256)));
  const axes=[[1,0],[0,1],[1,1],[1,-1]] as const;
  if(!pay(budget,tail*radius*4))return out;
  for(let i=0;i<tail;i++){
    const p=queue[i],x=p%w,y=Math.floor(p/w);if(x<1||x>=w-1||y<1||y>=h-1)continue;
    let line=false;
    for(const [dx,dy] of axes){
      const side=(sign:number)=>{for(let d=1;d<=radius;d++){const xx=x+dx*d*sign,yy=y+dy*d*sign;if(xx<0||xx>=w||yy<0||yy>=h)return false;const q=yy*w+xx,a=data[q*4+3];if(a<240)return false;if(flags[q]===2)continue;return maxDiff(rgb(data,q),matte)>=30;}return false;};
      if(side(-1)&&side(1)){line=true;break;}
    }
    if(line)out.possibleConnectedLinePixels++;
  }
  out.knockoutAlternativeSupported=out.fabricPlausiblyMatches&&out.mattePaletteIndex!==undefined&&out.outsideMatteBlackPixels===0&&out.possibleConnectedLinePixels===0;
  return out;
}
const formCount=(roles:V4RoleEntry[]):number|null=>roles.some(r=>r.physicalForms===null)?null:roles.reduce((n,r)=>n+(r.physicalForms??0),0);
const plan=(id:V4RolePlanId,roles:V4RoleEntry[],conditional:boolean,decision:boolean,reason:string):V4RolePlan=>({id,roles,forms:formCount(roles),conditional,requiresPrintDecision:decision,reason});
/** Default role plan is a deterministic business convention applied to the
 * submitted palette, not a recovered screen-print recipe. The alternatives
 * encode only positive source ambiguity; none modifies the working price. */
function makeDefault(options:V4RolesOptions,w:V4WhiteRoleEvidence,whiteIndex:number|undefined,allowed:boolean):V4RolePlan {
  if(options.style==='process')return plan('process-unresolved',[{role:'process-unresolved',paletteIndices:options.palette.map((_,i)=>i),physicalForms:null,evidence:['process-setting']}],false,true,'Явно задан процессный режим. Из RGB нельзя восстановить число физических каналов или их порядок.');
  const base=options.technology==='plastisol'&&options.fabricHex.toLowerCase()!=='#ffffff';
  const whiteActual=w.sourceVisible&&(whiteIndex!==undefined||w.independentlyObserved),whiteSourceOnly=whiteActual&&whiteIndex===undefined;
  const roles:V4RoleEntry[]=[];
  if(base)roles.push({role:whiteActual?'underbase-visible-white':'underbase',paletteIndices:whiteIndex!==undefined?[whiteIndex]:[],sourceRgb:[255,255,255],physicalForms:1,evidence:['business-default',...(whiteActual?['visible-white' as const]:[]),...(w.independentlyObserved?['independent-white' as const]:[]),...(whiteIndex!==undefined&&!w.sourceVisible?['source-unverified' as const]:[])]});
  for(let i=0;i<options.palette.length;i++){
    const p=options.palette[i];if(base&&i===whiteIndex)continue;
    const explicit=i===whiteIndex&&whiteActual,role:V4PhysicalRole=explicit?(options.technology==='discharge'?'discharge-light':'visible-white'):'ink';
    const evidence:V4RoleEntry['evidence']=['palette'];if(explicit){evidence.push('visible-white');if(w.independentlyObserved)evidence.push('independent-white');if(options.technology==='discharge')evidence.push('discharge-chemistry');}
    if(w.paletteOnlyIndices.includes(i))evidence.push('source-unverified');
    roles.push({role,paletteIndices:[i],sourceRgb:p.rgb,sourceCoverage:p.coverage,physicalForms:1,evidence});
  }
  // An actually observed independent white mark that the proposed palette
  // missed is a source-based correction. No white is added from a gray
  // rank, tonal family, substrate color or inferred highlight alone.
  if(whiteSourceOnly&&!base)roles.push({role:options.technology==='discharge'?'discharge-light':'visible-white',paletteIndices:[],sourceRgb:[255,255,255],sourceCoverage:w.visibleCoverage,physicalForms:1,evidence:['visible-white','independent-white',...(options.technology==='discharge'?['discharge-chemistry' as const]:[])]});
  return plan('default',roles,false,!allowed||options.technology==='discharge'||w.paletteOnlyIndices.length>0,options.technology==='discharge'?'Доступные исходные цвета; автоматической белой подложки нет. Цвет после вытравки зависит от ткани.':base?'Белая подложка по правилу пластизоли; видимый белый по умолчанию объединён с ней.':'Исходная палитра без автоматической подложки; видимый белый является отдельным цветом.');
}
function bestWhite(palette:readonly V4RolePigment[],ids:number[]):number|undefined {
  return ids.slice().sort((i,j)=>{const a=palette[i],b=palette[j];return Math.max(...b.rgb)-Math.max(...a.rgb)||(b.coverage??0)-(a.coverage??0)||i-j;})[0];
}
function knockout(roles:V4RoleEntry[],index:number):V4RoleEntry[]{return roles.map(r=>r.role==='ink'&&r.paletteIndices.length===1&&r.paletteIndices[0]===index?{...r,role:'fabric-knockout',physicalForms:0,evidence:[...r.evidence,'frame-matte','fabric-matching']}:r);}
function splitTopWhite(roles:V4RoleEntry[],whiteIndex:number|undefined):V4RoleEntry[]{
  return roles.flatMap(r=>r.role==='underbase-visible-white'?[{...r,role:'underbase' as const,paletteIndices:[],evidence:['business-default' as const]},{role:'top-white' as const,paletteIndices:whiteIndex===undefined?[]:[whiteIndex],sourceRgb:[255,255,255] as V2Rgb,physicalForms:1,evidence:['visible-white' as const,'embedded-white' as const,'independent-white' as const]}]:[r]);
}
/** Offline-only physical role hypotheses. The estimated count range spans
 * just the listed, explicit alternatives, not all physically possible
 * separations. It is never calibrated plate count/price certification. */
export function diagnoseV4Roles(data:Pixels,w:number,h:number,options:V4RolesOptions):V4RolesDiagnostic {
  const invalid=():V4RolesDiagnostic=>({defaultPlan:emptyPlan(),alternativePlans:[],estimatedCount:{default:null,min:null,max:null},white:blankWhite(),blackMatte:blankBlack(),roleAmbiguities:[],tonalFamilyCount:0,neutralPaletteIndices:[],technologyAllowed:false,complete:false,work:0,reason:'invalid-input',physicalInkCountCertified:false});
  const n=w*h,limit=options?.maxWork??DEFAULT_WORK;
  if(!options||!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>2048||h>2048||n>MAX_PIXELS||data.length!==n*4||!hexPattern.test(options.fabricHex)||!['plastisol','water','discharge'].includes(options.technology)||!Array.isArray(options.palette)||options.palette.length>MAX_PALETTE||options.palette.some(p=>!p||!validColor(p.rgb)||p.coverage!==undefined&&(!Number.isFinite(p.coverage)||p.coverage<0||p.coverage>100))||!Number.isFinite(limit)||limit<0||options.style!==undefined&&!['spot','process','unknown'].includes(options.style))return invalid();
  const keys=options.palette.map((p:V4RolePigment)=>p.rgb.map((v:number)=>Math.round(v)).join(','));if(new Set(keys).size!==keys.length)return invalid();
  const budget:Budget={work:0,limit:Math.min(MAX_WORK,Math.floor(limit)),complete:true};
  let total=0;if(!pay(budget,n))return {...invalid(),reason:'work-limit',roleAmbiguities:['work-limit']};
  for(let p=0;p<n;p++)total+=data[p*4+3]/255;
  const allowed=screenTechnologyAllowed(options.technology,options.fabricHex),neutralPaletteIndices=options.palette.flatMap((p,i)=>neutralGray(p.rgb)?[i]:[]),families=options.tonalFamilies??[],ambiguities:V4RoleAmbiguity[]=[];
  const add=(a:V4RoleAmbiguity)=>{if(!ambiguities.includes(a))ambiguities.push(a);};
  if(!allowed)add('technology-incompatible');if(options.technology==='discharge')add('discharge-dye-dependent');if(options.style==='process')add('process-unknown-plates');
  if(!total){const zero=plan('default',[],false,false,'Нет видимой печатной области.');return {defaultPlan:zero,alternativePlans:[],estimatedCount:{default:0,min:0,max:0},white:blankWhite(),blackMatte:blankBlack(),roleAmbiguities:ambiguities,tonalFamilyCount:0,neutralPaletteIndices,technologyAllowed:allowed,complete:true,work:budget.work,reason:'complete',physicalInkCountCertified:false};}
  const frame=framePixels(w,h),flags=new Uint8Array(n),queue=new Int32Array(n);
  const we=whiteEvidence(data,w,h,options,total,frame,budget,flags,queue),be=budget.complete?blackMatteEvidence(data,w,h,options,total,frame,budget,flags,queue):blankBlack();
  const observedWhiteIndices=we.paletteIndices.filter(i=>!we.paletteOnlyIndices.includes(i));
  const whiteIndex=bestWhite(options.palette,observedWhiteIndices)??(!we.sourceVisible?bestWhite(options.palette,we.paletteIndices):undefined),nonwhite=options.palette.some((_,i)=>i!==whiteIndex),base=options.technology==='plastisol'&&options.fabricHex.toLowerCase()!=='#ffffff';
  if(families.some(f=>f.hue==='neutral'&&f.witnessedPixels>0&&f.sourcePixels>0))add('tonal-gray-plates');
  if(!we.sourceVisible&&families.some(f=>f.whiteLikeEndpoint&&f.witnessedPixels>0))add('tonal-white-not-proven');
  if(we.paletteOnlyIndices.length)add('palette-white-unobserved');
  if(we.sourceVisible&&we.independentlyObserved&&!observedWhiteIndices.length)add('source-white-not-in-palette');
  if(be.frameMatteObserved)add('opaque-matte-not-alpha');
  const fabric=toRgb(options.fabricHex);if(options.palette.some(p=>maxDiff(p.rgb,fabric)<=4&&!(white(p.rgb)&&options.fabricHex.toLowerCase()==='#ffffff')))add('fabric-colored-source');
  if(base&&we.embeddedComponentCount>0&&nonwhite)add('white-layer-order');
  if(!budget.complete)add('work-limit');
  const noPalette=options.palette.length===0&&we.visibleWeight!==total;
  if(noPalette)add('palette-incomplete');
  const defaultPlan=noPalette&&options.style!=='process'?emptyPlan('default','Нет подтверждённых исходных цветовых ориентиров для видимой цветной области.'):makeDefault(options,we,whiteIndex,allowed),alternativePlans:V4RolePlan[]=[];
  // Conditional alternatives only when the entire diagnostic is complete.
  // They express plausible user/technologist decisions, never change the
  // default estimated physical count or delete a black artwork stroke.
  if(budget.complete&&allowed&&options.style!=='process'&&!noPalette){
    const matte=be.knockoutAlternativeSupported&&be.mattePaletteIndex!==undefined,top=base&&we.embeddedComponentCount>0&&nonwhite&&we.sourceVisible&&we.independentlyObserved;
    if(matte)alternativePlans.push(plan('matte-as-fabric',knockout(defaultPlan.roles,be.mattePaletteIndex!),true,true,'Гипотеза: непрозрачный чёрный матт является фоном ткани. Нужен явный выбор; по умолчанию чёрная краска сохранена.'));
    if(top)alternativePlans.push(plan('separate-top-white',splitTopWhite(defaultPlan.roles,whiteIndex),true,true,'Фактически видны белые детали внутри непрозрачной цветной области; отдельный верхний белый технологически возможен, но не следует из RGB и не добавляется по умолчанию.'));
    if(matte&&top)alternativePlans.push(plan('matte-and-top-white',splitTopWhite(knockout(defaultPlan.roles,be.mattePaletteIndex!),whiteIndex),true,true,'Только при явном выборе фона ткани и отдельного верхнего белого технологом.'));
  }
  // An incomplete spatial diagnostic cannot certify an estimated range.
  const estimates=[defaultPlan,...alternativePlans].flatMap(p=>p.forms!==null?[p.forms]:[]),range=budget.complete&&defaultPlan.forms!==null?{default:defaultPlan.forms,min:Math.min(...estimates),max:Math.max(...estimates)}:{default:budget.complete?defaultPlan.forms:null,min:null,max:null};
  if(!budget.complete)defaultPlan.requiresPrintDecision=true;
  return {defaultPlan,alternativePlans,estimatedCount:range,white:we,blackMatte:be,roleAmbiguities:ambiguities,tonalFamilyCount:families.length,neutralPaletteIndices,technologyAllowed:allowed,complete:budget.complete,work:budget.work,reason:budget.complete?'complete':'work-limit',physicalInkCountCertified:false};
}
