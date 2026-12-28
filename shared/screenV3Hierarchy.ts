import {screenRgbToLabD50} from './screenColorLab';
import {screenDeltaE2000} from './screenAnalysis';
import type {V2Rgb,V2Regions} from './screenV2Regions';

type Pixels=Uint8Array|Uint8ClampedArray;
export interface V3HierarchyMergeEvidence {
  from:V2Rgb[];
  representative:V2Rgb;
  maxDeltaE:number;
  bridgePairs:number;
  mixedPatches:number;
  densityWitnesses:number;
  retainedSupport:number;
  removedSupport:number;
  kind:'near-mode'|'alpha-density';
}
export interface V3HierarchyHypothesis {
  regions:V2Regions;
  removed:V2Rgb[];
  /** Original candidate indices; eliminated dependent anchors are -1. */
  sourceToCandidate:Int16Array;
  evidence:V3HierarchyMergeEvidence[];
}
export interface V3Hierarchy {
  hypotheses:V3HierarchyHypothesis[];
  consideredPairs:number;
  exactAnchors:V2Rgb[];
  patchCount:number;
}
const MAX_PIXELS=1_048_576,MAX_CANDIDATES=32,MAX_SAMPLES=160,MAX_HYPOTHESES=3;
const DIRECTION=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]] as const;
const d2=(a:V2Rgb,b:V2Rgb)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
const at=(data:Pixels,p:number):V2Rgb=>[data[p*4],data[p*4+1],data[p*4+2]];
const neutralEndpoint=(c:V2Rgb)=>Math.max(...c)<=16||Math.min(...c)>=240&&Math.max(...c)-Math.min(...c)<=5;
const validColor=(c:V2Rgb)=>Array.isArray(c)&&c.length===3&&c.every(v=>Number.isFinite(v)&&v>=0&&v<=255);
interface NodeEvidence {count:number;opaque:number;alphaSum:number;exact:boolean;samples:number[]}
interface Edge {a:number;b:number;kind:'near-mode'|'alpha-density';delta:number;bridges:number;patches:number;density:number;score:number;removedSupport:number;retainedSupport:number;}

/** A bounded experiment inspired by hierarchical local pure-colour palettes
 * and RGBXY geometry. This is a new proposal graph, not production masks or
 * a copy of either paper's algorithm. Start from V2's source anchors, then
 * ask whether spatially interleaved/local transitions connect similar noisy
 * modes. Never merge merely because the display colors are near or because
 * a press has few screens. All alternatives require independent validation
 * by the caller. */
export function buildV3Hierarchy(data:Pixels,w:number,h:number,regions:V2Regions):V3Hierarchy {
  const empty:V3Hierarchy={hypotheses:[],consideredPairs:0,exactAnchors:[],patchCount:0};
  const n=w*h,k=regions.candidates.length;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||n>MAX_PIXELS||data.length!==n*4||regions.labels.length!==n||regions.overflow||k>MAX_CANDIDATES||k<2||!regions.candidates.every(c=>validColor(c.rgb)))return empty;
  const nodes=regions.candidates.map(():NodeEvidence=>({count:0,opaque:0,alphaSum:0,exact:false,samples:[]}));
  const protectedIds=regions.candidates.flatMap((c,i)=>c.protected?[i]:[]);
  if(protectedIds.length<2)return empty;
  // Count every reliable observed anchor. A single exact opaque interior
  // is a positive reason not to delete a source swatch: even a very small
  // patch may be deliberately authored. Lines/accents are guarded separately.
  for(let p=0;p<n;p++){
    const id=regions.labels[p],a=data[p*4+3];if(id<0||id>=k||!regions.candidates[id].protected||!a)continue;
    const t=nodes[id];t.count++;t.alphaSum+=a;t.opaque+=Number(a>=240);
    if(t.exact||a<240)continue;
    const x=p%w,y=Math.floor(p/w);if(x===0||x===w-1||y===0||y===h-1)continue;
    const i=p*4,r=data[i],g=data[i+1],b=data[i+2];
    let exact=true;
    for(let dy=-1;dy<=1&&exact;dy++)for(let dx=-1;dx<=1;dx++){
      const q=4*(p+dy*w+dx);
      if(data[q+3]<240||data[q]!==r||data[q+1]!==g||data[q+2]!==b){exact=false;break;}
    }
    if(exact){t.exact=true;continue;}
    // The classification may say 'region' for a repeated fine stroke.
    // Preserve a separate exact opaque centerline even without a 3x3
    // interior: one-pixel typography and engraving details are not noise.
    const same=(xx:number,yy:number)=>{
      if(xx<0||xx>=w||yy<0||yy>=h)return false;
      const q=4*(yy*w+xx);return data[q+3]>=240&&data[q]===r&&data[q+1]===g&&data[q+2]===b;
    };
    for(const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1]]){
      if(same(x-dx,y-dy)&&same(x+dx,y+dy)&&same(x-2*dx,y-2*dy)&&same(x+2*dx,y+2*dy)){t.exact=true;break;}
    }
  }
  const exactAnchors=protectedIds.filter(i=>nodes[i].exact).map(i=>regions.candidates[i].rgb);
  const seen=new Uint32Array(k);
  // Deterministic stride sampling across all source support; never rely on
  // a crop chosen solely from the dominant color. Every eliminated label
  // remains independently checked by the model validator.
  for(let p=0;p<n;p++){
    const id=regions.labels[p];if(id<0||id>=k||!nodes[id].count||!data[p*4+3])continue;
    const step=Math.max(1,Math.ceil(nodes[id].count/MAX_SAMPLES));
    if(seen[id]++%step===Math.floor(step/2))nodes[id].samples.push(p);
  }
  const labs=regions.candidates.map(c=>screenRgbToLabD50(c.rgb));
  const distances=labs.map(a=>labs.map(b=>screenDeltaE2000(a,b)));
  const colorSeparation=(a:number,b:number)=>Math.sqrt(d2(regions.candidates[a].rgb,regions.candidates[b].rgb));
  const densityFit=(p:number,base:number)=>{
    const rgb=regions.candidates[base].rgb,raw=at(data,p),alpha=data[p*4+3]/255;
    if(alpha<.15||alpha>.96)return false;
    const norm=rgb[0]**2+rgb[1]**2+rgb[2]**2;
    if(norm<45**2)return false;
    const projection=(raw[0]*rgb[0]+raw[1]*rgb[1]+raw[2]*rgb[2])/norm;
    return projection>=alpha-.05&&projection<=alpha+.08&&d2(raw,[rgb[0]*projection,rgb[1]*projection,rgb[2]*projection])<=7**2;
  };
  const possible:Edge[]=[];
  for(const a of protectedIds){
    if(nodes[a].exact||regions.candidates[a].kind!=='region'||neutralEndpoint(regions.candidates[a].rgb)||nodes[a].count<8)continue;
    for(const b of protectedIds){
      if(a===b||nodes[b].count<nodes[a].count||nodes[b].count===nodes[a].count&&b>a)continue;
      if(!nodes[b].count||regions.candidates[b].kind!=='region')continue;
      const delta=distances[a][b],separation=colorSeparation(a,b);
      const near=delta<=7.5&&separation<=28&&separation>=2;
      const density=nodes[a].opaque===0&&nodes[a].alphaSum/nodes[a].count<220&&nodes[b].alphaSum/nodes[b].count>nodes[a].alphaSum/nodes[a].count+20&&nodes[b].opaque>=Math.min(8,nodes[b].count);
      if(!near&&!density)continue;
      if(density&&nodes[a].samples.filter(p=>densityFit(p,b)).length>=nodes[a].samples.length*.95)possible.push({a,b,kind:'alpha-density',delta,bridges:0,patches:0,density:0,score:0,removedSupport:0,retainedSupport:0});
      if(near)possible.push({a,b,kind:'near-mode',delta,bridges:0,patches:0,density:0,score:0,removedSupport:0,retainedSupport:0});
    }
  }
  if(!possible.length)return {...empty,exactAnchors};
  // Two translated overlapping spatial tile scales. Tally co-presence by
  // source support, not by global histogram frequency. An independently
  // filled region retains support in tiles where the other mode is absent.
  // Sparse row maps avoid k^2 work per tile when a graphic is mostly flat.
  const fine=Math.max(6,Math.ceil(Math.max(w,h)/96));
  const mixedMassFine=new Float64Array(k*k),mixedMassCoarse=new Float64Array(k*k),mixedTiles=new Uint32Array(k*k);
  let patchCount=0;
  function tileScan(side:number,offset:number,coarse:boolean){
    const counts=new Uint32Array(k),touched:number[]=[];
    for(let y=-offset;y<h;y+=side)for(let x=-offset;x<w;x+=side){
      for(let yy=Math.max(0,y);yy<Math.min(h,y+side);yy++)for(let xx=Math.max(0,x);xx<Math.min(w,x+side);xx++){
        const p=yy*w+xx,id=regions.labels[p];if(id<0||id>=k||!regions.candidates[id].protected||!data[p*4+3])continue;
        if(!counts[id])touched.push(id);counts[id]++;
      }
      if(touched.length){
        patchCount++;
        for(const a of touched)for(const b of touched){
          // Three reliable samples of both modes within one local XY patch
          // prevent a distant single accent from licensing a merge.
          if(a===b||counts[a]<3||counts[b]<3)continue;
          (coarse?mixedMassCoarse:mixedMassFine)[a*k+b]+=counts[a];
          if(!coarse)mixedTiles[a*k+b]++;
        }
      }
      for(const id of touched)counts[id]=0;touched.length=0;
    }
  }
  tileScan(fine,0,false);tileScan(fine,Math.floor(fine/2),false);tileScan(fine*2,0,true);tileScan(fine*2,fine,true);
  const nrm=(raw:V2Rgb,a:V2Rgb,b:V2Rgb)=>{
    const v:V2Rgb=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],dd=v[0]**2+v[1]**2+v[2]**2;
    if(dd<4)return {t:0,err:Infinity};
    const s:V2Rgb=[raw[0]-a[0],raw[1]-a[1],raw[2]-a[2]],t=(v[0]*s[0]+v[1]*s[1]+v[2]*s[2])/dd;
    return {t,err:Math.sqrt(d2(raw,[a[0]+t*v[0],a[1]+t*v[1],a[2]+t*v[2]]))};
  };
  function bridge(p:number,a:number,b:number):boolean {
    const x=p%w,y=Math.floor(p/w),alpha=data[p*4+3],A=regions.candidates[a].rgb,B=regions.candidates[b].rgb,L=colorSeparation(a,b);
    const radius=Math.min(12,Math.max(4,fine));
    for(const [dx,dy] of DIRECTION){
      let previous=at(data,p),low=0,steps=0;
      for(let d=1;d<=radius;d++){
        const xx=x+d*dx,yy=y+d*dy;if(xx<0||xx>=w||yy<0||yy>=h)break;
        const q=yy*w+xx;if(data[q*4+3]<80||Math.abs(data[q*4+3]-alpha)>30)break;
        const qId=regions.labels[q],raw=at(data,q),ch=nrm(raw,A,B),distance=Math.sqrt(d2(previous,raw));
        // A genuine transition traverses intermediate raw color values
        // without an abrupt step (unlike a neighboring flat ink edge).
        if(ch.err>Math.max(4,L*.4)||ch.t<-.3||ch.t>1.3||distance>Math.max(5,L*.8))break;
        if(ch.t>.18&&ch.t<.82)low++;
        if(distance>=.8)steps++;
        if(qId===b&&d>=2&&low>=1&&steps>=2)return true;
        if(qId>=0&&qId!==a&&qId!==b)break;
        previous=raw;
      }
    }
    return false;
  }
  function densityWitness(p:number,b:number):boolean{
    if(!densityFit(p,b))return false;
    const x=p%w,y=Math.floor(p/w),source=regions.candidates[b].rgb,a=data[p*4+3];
    let base=false,levels=0,contradiction=0;const levelSeen=new Uint8Array(16);
    for(let yy=Math.max(0,y-3);yy<=Math.min(h-1,y+3);yy++)for(let xx=Math.max(0,x-3);xx<=Math.min(w-1,x+3);xx++){
      const q=yy*w+xx,qa=data[q*4+3];if(qa<48||q===p)continue;
      const t=qa/255,expected:V2Rgb=[source[0]*t,source[1]*t,source[2]*t];
      if(qa>=240&&regions.labels[q]===b&&d2(at(data,q),source)<=9**2)base=true;
      if(Math.abs(qa-a)<14)continue;
      if(d2(at(data,q),expected)>10**2){contradiction++;continue;}
      if(!levelSeen[qa>>4]){levelSeen[qa>>4]=1;levels++;}
    }
    return base&&levels>=2&&contradiction<3;
  }
  const accepted:Edge[]=[];
  for(const edge of possible){
    const {a,b}=edge,source=nodes[a],other=nodes[b];
    const i=a*k+b,nearFraction=mixedMassFine[i]/(2*source.count),wideFraction=mixedMassCoarse[i]/(2*source.count);
    // Mixed patches on both levels ensure the candidate never disappears
    // simply because a globally similar mode is common elsewhere. A long
    // isolated block may have a few mixed/transition edge tiles, but not
    // this fraction of its actual support.
    if(mixedTiles[i]<3||wideFraction<.90||nearFraction<(edge.kind==='alpha-density'?.65:.82))continue;
    edge.patches=mixedTiles[i];edge.removedSupport=nearFraction;edge.retainedSupport=mixedMassFine[b*k+a]/(2*other.count);
    if(edge.kind==='near-mode'){
      for(const p of source.samples)edge.bridges+=Number(bridge(p,a,b));
      if(edge.bridges<Math.max(8,source.samples.length*.70))continue;
      edge.score=edge.bridges/source.samples.length+nearFraction*.2-edge.delta*.015;
    }else{
      for(const p of source.samples)edge.density+=Number(densityWitness(p,b));
      if(edge.density<Math.max(8,source.samples.length*.90))continue;
      edge.score=1+edge.density/source.samples.length;
    }
    accepted.push(edge);
  }
  accepted.sort((a,b)=>b.score-a.score||a.delta-b.delta||a.a-b.a||a.b-b.b);
  const active=new Set(protectedIds),members=regions.candidates.map((_,i)=>[i]),evidence:V3HierarchyMergeEvidence[]=[];
  const removedIds=new Set<number>(),hypotheses:V3HierarchyHypothesis[]=[];
  function snapshot(){
    const labels=regions.labels.slice(),candidates=regions.candidates.map((c,i)=>removedIds.has(i)?{...c,protected:false}:c),sourceToCandidate=new Int16Array(k);
    let stableWeight=regions.stableWeight;
    for(let i=0;i<k;i++)sourceToCandidate[i]=removedIds.has(i)?-1:i;
    for(let p=0;p<n;p++)if(labels[p]>=0&&removedIds.has(labels[p])){labels[p]=-1;stableWeight-=data[p*4+3]/255;}
    hypotheses.push({regions:{...regions,candidates,labels,stableWeight:Math.max(0,stableWeight)},removed:[...removedIds].sort((a,b)=>a-b).map(i=>regions.candidates[i].rgb),sourceToCandidate,evidence:evidence.slice()});
  }
  // Complete-link hierarchy, not single-link chaining: every member of a
  // proposed near-mode group must be close to every member of the other,
  // avoiding a long chain of subtle swatches that merges distant colors.
  // Density alternatives are single-source branches and cannot form a
  // mixed transitive chain with other alpha hypotheses. Keep the actual
  // stronger observed RGB as representative, never an invented RGB average.
  for(const e of accepted){
    if(!active.has(e.a)||!active.has(e.b)||members[e.a].length!==1)continue;
    if(e.kind==='alpha-density'&&members[e.b].length!==1)continue;
    if(e.kind==='near-mode'&&members[e.b].some(c=>distances[e.a][c]>7.5||colorSeparation(e.a,c)>28))continue;
    // A previous dependent-color proposal cannot be the evidence for the
    // removal of another independent anchor; active endpoints are original.
    const merged=[...members[e.b],e.a];members[e.b]=merged;active.delete(e.a);removedIds.add(e.a);
    evidence.push({from:merged.map(i=>regions.candidates[i].rgb),representative:regions.candidates[e.b].rgb,maxDeltaE:Math.max(...merged.flatMap(i=>merged.map(j=>distances[i][j]))),bridgePairs:e.bridges,mixedPatches:e.patches,densityWitnesses:e.density,kind:e.kind,removedSupport:e.removedSupport,retainedSupport:e.retainedSupport});
    snapshot();if(hypotheses.length>=MAX_HYPOTHESES)break;
  }
  return {hypotheses,consideredPairs:possible.length,exactAnchors,patchCount};
}

export interface V3LocalMode {
  /** Actual observed source pixel; no interpolated palette color. */
  rgb:V2Rgb;
  /** Existing unprotected V2 proposal, when a local patch matches it. */
  candidateIndex?:number;
  kind:'exact-core'|'robust-core';
  finePatches:number;
  coarsePatches:number;
  shiftedPatches:number;
  /** Positive local edge witnesses; counts are not physical ink coverage. */
  abruptEdges:number;
  supportedAxes:number;
  bounds:{x0:number;y0:number;x1:number;y1:number};
  anchorPixels:number[];
}
export interface V3LocalModesReport {modes:V3LocalMode[];scannedPatches:number;overflow:boolean}
interface PatchMode {rgb:V2Rgb;candidateIndex?:number;exact:boolean;fine:number;coarse:number;shift:number;edges:number;axes:number;bounds:V3LocalMode['bounds'];anchors:number[];}
const maxDiff=(a:V2Rgb,b:V2Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const rgbKey=(a:V2Rgb)=>a[0]*65536+a[1]*256+a[2];

/** Complementary independent local pure-colour sampler. It explores
 * observed coherent source patches on two translated spatial scales,
 * rather than sorting image-wide color frequencies. This can surface
 * a weak V2 candidate with positive compact-region evidence, but is a
 * diagnostic only: a possible spot may equally be an encoded halftone.
 * Do not turn these hypotheses into a pricing palette without independent
 * reconstruction/ambiguity validation. */
export function discoverV3LocalModes(data:Pixels,w:number,h:number,regions:V2Regions):V3LocalModesReport {
  const n=w*h,k=regions.candidates.length;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||n>MAX_PIXELS||data.length!==n*4||regions.labels.length!==n||k>MAX_CANDIDATES||regions.overflow||!regions.candidates.every(c=>validColor(c.rgb)))return {modes:[],scannedPatches:0,overflow:true};
  const candidates=regions.candidates,protectedIds=candidates.flatMap((c,i)=>c.protected?[i]:[]);
  const MATCH_LIMIT=8,MAX_RAW_MODES=256,MAX_LOCAL_MODES=32;
  const fine=Math.max(3,Math.round(Math.max(w,h)/256)|1),coarse=fine*2+1;
  const rawModes=new Map<string,PatchMode>(),counts=new Uint32Array(k),touched:number[]=[];
  let scannedPatches=0,overflow=false;
  // Count genuine abrupt local boundaries, not merely a different average
  // color far away. Opposite sides of a broad uniform core may be remote;
  // nearby edge patches provide the required witness independently of area.
  function localEdges(x:number,y:number,side:number,rgb:V2Rgb,exact:boolean,spread:number){
    const offset=Math.floor(side/2),range=side*2,threshold=exact?7:Math.max(14,spread*2+5);
    let edges=0,axes=0;
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      // Probe three parallel normal rays. Seek a color jump with a stable
      // neighboring color (or real transparent silhouette). This avoids a
      // smooth gradient passing simply because its distant hue has changed.
      let hits=0;
      for(const lateral of [-Math.max(1,offset-1),0,Math.max(1,offset-1)]){
        let prev=rgb;
        for(let d=0;d<=range;d++){
          const xx=x+dx*(offset+d)-dy*lateral,yy=y+dy*(offset+d)+dx*lateral;
          if(xx<0||xx>=w||yy<0||yy>=h)break;
          const p=yy*w+xx,alpha=data[p*4+3],color=at(data,p);
          if(alpha<24){if(d>=1&&maxDiff(prev,rgb)<=3)hits++;break;}
          if(alpha<240)break;
          if(maxDiff(color,prev)>=threshold&&maxDiff(prev,rgb)<=Math.max(3,spread)){
            const xx1=xx+dx,yy1=yy+dy;
            if(xx1>=0&&xx1<w&&yy1>=0&&yy1<h){
              const q=yy1*w+xx1;
              if(data[q*4+3]>=240&&maxDiff(at(data,q),color)<=Math.max(4,spread))hits++;
            }
            break;
          }
          if(maxDiff(color,rgb)>Math.max(5,spread))break;
          prev=color;
        }
      }
      if(hits>=2){edges++;axes|=dx?1:2;}
    }
    return {edges,axes};
  }
  function scan(side:number,scale:'fine'|'coarse',shift:number){
    const step=side;
    for(let y=shift;y+side<=h;y+=step)for(let x=shift;x+side<=w;x+=step){
      scannedPatches++;
      let sr=0,sg=0,sb=0,rlo=255,glo=255,blo=255,rhi=0,ghi=0,bhi=0,ok=true,protectedCount=0;
      const area=side*side;
      for(let yy=y;yy<y+side&&ok;yy++)for(let xx=x;xx<x+side;xx++){
        const p=yy*w+xx,i=p*4,l=regions.labels[p];if(data[i+3]<240){ok=false;break;}
        const r=data[i],g=data[i+1],b=data[i+2];sr+=r;sg+=g;sb+=b;rlo=Math.min(rlo,r);rhi=Math.max(rhi,r);glo=Math.min(glo,g);ghi=Math.max(ghi,g);blo=Math.min(blo,b);bhi=Math.max(bhi,b);
        if(Math.max(rhi-rlo,ghi-glo,bhi-blo)>8){ok=false;break;}
        if(l>=0&&l<k){if(!counts[l])touched.push(l);counts[l]++;if(candidates[l].protected)protectedCount++;}
      }
      const spread=Math.max(rhi-rlo,ghi-glo,bhi-blo);
      // A patch already explained by a protected source anchor is not a
      // new mode merely because it has a slightly different local mean.
      if(!ok||protectedCount>area*.25){for(const id of touched)counts[id]=0;touched.length=0;continue;}
      const exact=spread===0,mean:V2Rgb=[sr/area,sg/area,sb/area];
      let center=-1,dist=Infinity;
      for(let yy=y;yy<y+side;yy++)for(let xx=x;xx<x+side;xx++){
        const p=yy*w+xx,d=d2(at(data,p),mean);if(d<dist){dist=d;center=p;}
      }
      const color=at(data,center);
      let weak=-1,weakCount=0;
      for(const id of touched){if(!candidates[id].protected&&counts[id]>weakCount&&maxDiff(color,candidates[id].rgb)<=MATCH_LIMIT){weak=id;weakCount=counts[id];}counts[id]=0;}
      touched.length=0;
      if(weak<0){let best=MATCH_LIMIT+.1;for(let i=0;i<k;i++)if(!candidates[i].protected){const d=maxDiff(color,candidates[i].rgb);if(d<best){best=d;weak=i;}}}
      // Never generate a redundant mode identical to an existing protected
      // pigment. A distinctly observed exact core may be close to one,
      // but it must have its own sharp local evidence and survive both scales.
      if(protectedIds.some(i=>maxDiff(color,candidates[i].rgb)<(exact?7:9)))continue;
      const id=`${weak}:${rgbKey(color)}`;
      let mode=rawModes.get(id);
      if(!mode){
        if(rawModes.size>=MAX_RAW_MODES){overflow=true;return;}
        mode={rgb:color,candidateIndex:weak>=0?weak:undefined,exact,fine:0,coarse:0,shift:0,edges:0,axes:0,bounds:{x0:x,y0:y,x1:x+side,y1:y+side},anchors:[]};rawModes.set(id,mode);
      }
      mode.exact ||= exact;mode[scale]++;mode.shift+=Number(shift>0);
      mode.bounds.x0=Math.min(mode.bounds.x0,x);mode.bounds.y0=Math.min(mode.bounds.y0,y);mode.bounds.x1=Math.max(mode.bounds.x1,x+side);mode.bounds.y1=Math.max(mode.bounds.y1,y+side);
      const proof=localEdges(x+Math.floor(side/2),y+Math.floor(side/2),side,color,exact,spread);
      mode.edges+=proof.edges;mode.axes|=proof.axes;
      if(mode.anchors.length<64)mode.anchors.push(center);
    }
  }
  for(const [side,scale] of [[fine,'fine'],[coarse,'coarse']] as const){
    scan(side,scale,0);if(overflow)break;
    scan(side,scale,Math.floor(side/2));if(overflow)break;
  }
  if(overflow)return {modes:[],scannedPatches,overflow:true};
  // Hierarchical complete-link consensus of *observed local modes*. For
  // noisy patches a small range of local RGB tuples can be one candidate;
  // independently exact source cores stay distinct. Sort deterministically
  // by positive local evidence, use an observed RGB medoid (never average),
  // avoid a transitive chain across a spectrum of subtle swatches.
  const proposals=[...rawModes.values()].sort((a,b)=>Number(b.exact)-Number(a.exact)||b.coarse-a.coarse||b.fine-a.fine||rgbKey(a.rgb)-rgbKey(b.rgb));
  const groups:{members:PatchMode[];representative:PatchMode}[]=[];
  const localLabs=new Map(proposals.map(m=>[m,screenRgbToLabD50(m.rgb)]));
  for(const mode of proposals){
    const group=groups.find(g=>g.members.every(m=>m.candidateIndex===mode.candidateIndex&&maxDiff(m.rgb,mode.rgb)<=6&&!(m.exact&&mode.exact&&rgbKey(m.rgb)!==rgbKey(mode.rgb))&&screenDeltaE2000(localLabs.get(m)!,localLabs.get(mode)!)<=3.5));
    if(group)group.members.push(mode);else groups.push({members:[mode],representative:mode});
  }
  const modes:V3LocalMode[]=[];
  for(const {members,representative} of groups){
    const finePatches=members.reduce((n,m)=>n+m.fine,0),coarsePatches=members.reduce((n,m)=>n+m.coarse,0),shiftedPatches=members.reduce((n,m)=>n+m.shift,0),abruptEdges=members.reduce((n,m)=>n+m.edges,0),axes=members.reduce((n,m)=>n|m.axes,0);
    // Two physical scales, translated grids, positive abrupt edge evidence
    // in both axes. This is intentionally a candidate diagnostic, not a
    // detector of every fine detail; V2 remains the thin-line/isolated mark
    // authority. A lone exact JPEG/nearest texel does not qualify.
    if(finePatches<3||coarsePatches<1||shiftedPatches<1||abruptEdges<2||axes!==3)continue;
    const bounds={x0:Math.min(...members.map(m=>m.bounds.x0)),y0:Math.min(...members.map(m=>m.bounds.y0)),x1:Math.max(...members.map(m=>m.bounds.x1)),y1:Math.max(...members.map(m=>m.bounds.y1))};
    modes.push({rgb:representative.rgb,...(representative.candidateIndex!==undefined?{candidateIndex:representative.candidateIndex}:{}),kind:representative.exact?'exact-core':'robust-core',finePatches,coarsePatches,shiftedPatches,abruptEdges,supportedAxes:axes===3?2:1,bounds,anchorPixels:members.flatMap(m=>m.anchors).slice(0,128)});
  }
  // Never pick just the largest colors to fit a press. If the independent
  // diagnostic overflows, return ambiguity rather than a truncated palette.
  if(modes.length>MAX_LOCAL_MODES)return {modes:[],scannedPatches,overflow:true};
  return {modes,scannedPatches,overflow:false};
}
