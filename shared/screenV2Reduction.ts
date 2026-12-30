import {screenRgbToLabD50,screenLinearRgbChord} from './screenColorLab';
import {screenDeltaE2000,type ScreenAnalysisOptions} from './screenAnalysis';
import {verifyV2Palette,type V2Reconstruction} from './screenV2Reconstruction';
import type {V2Rgb,V2Regions} from './screenV2Regions';

type Pixels=Uint8Array|Uint8ClampedArray;
export interface V2Reduction {
  regions:V2Regions;
  reconstruction:V2Reconstruction;
  /** Confirmed dependent candidates, in original source-palette order. */
  removed:V2Rgb[];
  /** Retained colours with a spatially corroborated, unresolved mixture hypothesis. */
  ambiguousDependent:V2Rgb[];
}
const MAX_PIXELS=1_048_576, MAX_CANDIDATES=32;
const SAMPLE_LIMIT=192, RADIUS=5;
const DIRECTIONS=[[1,0],[0,1],[1,1],[1,-1],[-1,0],[0,-1],[-1,-1],[-1,1]] as const;
const at=(rgba:Pixels,p:number):V2Rgb=>[rgba[p*4],rgba[p*4+1],rgba[p*4+2]];
const dist=(a:V2Rgb,b:V2Rgb)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const maxDiff=(a:V2Rgb,b:V2Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
const clamp=(x:number)=>Math.max(0,Math.min(1,x));
function chord(p:V2Rgb,a:V2Rgb,b:V2Rgb){
  const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2],d=dx*dx+dy*dy+dz*dz;
  if(d<9)return undefined;
  const t=((p[0]-a[0])*dx+(p[1]-a[1])*dy+(p[2]-a[2])*dz)/d;
  const color:V2Rgb=[a[0]+dx*clamp(t),a[1]+dy*clamp(t),a[2]+dz*clamp(t)];
  return {t,error:dist(p,color),color};
}
const de=(a:V2Rgb,b:V2Rgb)=>screenDeltaE2000(screenRgbToLabD50(a),screenRgbToLabD50(b));
const pureNeutral=(c:V2Rgb)=>Math.max(...c)<=16||Math.min(...c)>=240&&Math.max(...c)-Math.min(...c)<=5;

interface Ray {id:number; samples:V2Rgb[]; end:V2Rgb}
/** An actual local trail to another labelled ink. Source samples are retained
 * so a coincidental global colour-space chord cannot license removal. */
function rays(data:Pixels,w:number,h:number,p:number,id:number,regions:V2Regions,excluded:Set<number>):(Ray|undefined)[]{
  const x=p%w,y=Math.floor(p/w),start=at(data,p),alpha=data[4*p+3];
  return DIRECTIONS.map(([dx,dy])=>{
    const samples:V2Rgb[]=[];
    for(let d=1;d<=RADIUS;d++){
      const xx=x+d*dx,yy=y+d*dy;if(xx<0||xx>=w||yy<0||yy>=h)break;
      const q=yy*w+xx,qa=data[q*4+3];if(qa<80||Math.abs(qa-alpha)>30)break;
      const rgb=at(data,q),label=regions.labels[q];
      if(label>=0&&label!==id&&regions.candidates[label]?.protected&&!excluded.has(label)){
        const target=regions.candidates[label].rgb;
        if(dist(rgb,target)<=18&&dist(start,rgb)>=4)return {id:label,end:rgb,samples};
      }
      samples.push(rgb);
    }
    return undefined;
  });
}
/** Evidence of graded transition: at least two genuine intermediate
 * levels, in order, not a jump to a different flat spot next door. */
function progressive(start:V2Rgb,ray:Ray){
  if(ray.samples.length<2)return false;
  const length=dist(start,ray.end);if(length<5)return false;
  let previous=0,levels=0;
  for(const sample of ray.samples){
    const projected=chord(sample,start,ray.end);if(!projected)return false;
    const {t,error}=projected;
    if(error>Math.max(3.2,length*.17)||t<-.10||t>1.10||t<previous-.12||t-previous>.62)return false;
    if(t>previous+.10&&t<.91)levels++;
    previous=Math.max(previous,t);
  }
  return levels>=2&&previous>=.38&&previous<=1.10;
}
/** Local alpha-density proof, deliberately disallow an opaque shade on a
 * ray to black, which may be an independent printed spot. */
function densityWitness(data:Pixels,w:number,h:number,p:number,id:number,regions:V2Regions,excluded:Set<number>):number|undefined{
  const alpha=data[p*4+3]/255;if(alpha>=.94||alpha<.15)return;
  const rgb=at(data,p),x=p%w,y=Math.floor(p/w);
  for(let i=0;i<regions.candidates.length;i++){
    if(i===id||excluded.has(i)||!regions.candidates[i].protected)continue;
    const a=regions.candidates[i].rgb,den=a[0]**2+a[1]**2+a[2]**2;if(den<625)continue;
    const t=(rgb[0]*a[0]+rgb[1]*a[1]+rgb[2]*a[2])/den;
    if(t<alpha-.06||t>.94||t<.12||dist(rgb,[a[0]*t,a[1]*t,a[2]*t])>10)continue;
    let stronger=0,weaker=0,contradiction=0,anchor=false,lo=alpha,hi=alpha;
    for(let yy=Math.max(0,y-3);yy<=Math.min(h-1,y+3);yy++)for(let xx=Math.max(0,x-3);xx<=Math.min(w-1,x+3);xx++){
      const q=yy*w+xx,qa=data[q*4+3]/255;if(q===p||qa<.12)continue;
      const c=at(data,q),v=(c[0]*a[0]+c[1]*a[1]+c[2]*a[2])/den;
      if(v<qa-.1||v>1.035||dist(c,[a[0]*v,a[1]*v,a[2]*v])>12)continue;
      lo=Math.min(lo,qa);hi=Math.max(hi,qa);
      if(qa>.92&&v>.9&&regions.labels[q]===i)anchor=true;
      if(Math.abs(qa-alpha)<.06||Math.abs(v-t)<.04)continue;
      if(qa>alpha&&v>t)stronger++;else if(qa<alpha&&v<t)weaker++;else contradiction++;
    }
    if(anchor&&hi-lo>=.20&&stronger>=3&&stronger+weaker>=5&&contradiction===0)return i;
  }
  return undefined;
}
/** Local continuous texture rather than a monotonic silhouette edge. A
 * displaced modal RGB inside the same ink's texture has the original
 * anchor on opposing sides and multiple source colour levels through the
 * local neighbourhood. Merely touching a similar colour on one side, or
 * lying on its global chromatic axis, does not satisfy this witness. */
function textureWitness(data:Pixels,w:number,h:number,p:number,id:number,regions:V2Regions,excluded:Set<number>,close:readonly boolean[],local:readonly (Ray|undefined)[]):number|undefined{
  const start=at(data,p),alpha=data[p*4+3],x=p%w,y=Math.floor(p/w);
  for(let k=0;k<4;k++){
    const a=local[k],b=local[k+4];if(!a||!b||a.id!==b.id||!close[a.id]||excluded.has(a.id))continue;
    const anchor=regions.candidates[a.id].rgb,shade=regions.candidates[id].rgb,len=dist(shade,anchor);
    if(len<5||alpha<240)continue;
    let actualAnchor=0,intermediate=0,variable=0,lower=0,upper=0,foreign=0,total=0;
    for(let yy=Math.max(0,y-3);yy<=Math.min(h-1,y+3);yy++)for(let xx=Math.max(0,x-3);xx<=Math.min(w-1,x+3);xx++){
      const q=yy*w+xx;if(q===p||data[q*4+3]<240)continue;
      total++;
      const rgb=at(data,q),fit=chord(rgb,anchor,shade);if(!fit)continue;
      if(dist(rgb,start)>=2.5)variable++;
      if(fit.error>Math.max(4,len*.35)||fit.t<-.35||fit.t>1.45){foreign++;continue;}
      if(regions.labels[q]===a.id&&fit.t<=.30)actualAnchor++;
      if(fit.t>=.17&&fit.t<=.83){intermediate++;if(fit.t<=.5)lower++;else upper++;}
    }
    // Need actual connected/noisy colour support between the two observed
    // modes, not a row of exact same-colour pixels from a thin third stroke.
    if(total>=12&&actualAnchor>=4&&variable>=total*.55&&intermediate>=Math.max(6,total*.22)&&lower>=2&&upper>=2&&foreign<=total*.18)return a.id;
  }
  return undefined;
}
/** Candidate removal is justified by raw local structure, independent of
 * the number of colours the press can print. The return is the set of
 * endpoint pigments needed to explain this particular source pixel. */
function witness(data:Pixels,w:number,h:number,p:number,id:number,regions:V2Regions,excluded:Set<number>,close:readonly boolean[]):number[]|undefined {
  const d=densityWitness(data,w,h,p,id,regions,excluded);if(d!==undefined)return [d];
  const start=at(data,p),local=rays(data,w,h,p,id,regions,excluded);
  // Opposing endpoints, plausible continuous colour progression. Requiring
  // a witnessed multilevel ramp avoids deleting an actual thin flat third
  // fill that merely happens to lie between the other two inks.
  for(let k=0;k<4;k++){
    const a=local[k],b=local[k+4];if(!a||!b||a.id===b.id)continue;
    const fit=chord(start,regions.candidates[a.id].rgb,regions.candidates[b.id].rgb);
    if(!fit||fit.t<.03||fit.t>.97||fit.error>12||de(start,fit.color)>4.5)continue;
    if((progressive(start,a)||progressive(start,b))&&dist(a.end,b.end)>15)return [a.id,b.id];
  }
  // Slightly displaced codec/texture samples may only have one surviving
  // nearby pigment. Require an actual gradual trail into that pigment; a
  // neighbouring similar hue or an isolated noisy fill is not sufficient.
  for(const a of local)if(a&&close[a.id]&&progressive(start,a))return [a.id];
  const texture=textureWitness(data,w,h,p,id,regions,excluded,close,local);if(texture!==undefined)return [texture];
  return undefined;
}
function exactInterior(data:Pixels,w:number,h:number,p:number):boolean{
  const x=p%w,y=Math.floor(p/w);if(x<=0||x>=w-1||y<=0||y>=h-1||data[p*4+3]<240)return false;
  const r=data[p*4],g=data[p*4+1],b=data[p*4+2];
  for(let yy=y-1;yy<=y+1;yy++)for(let xx=x-1;xx<=x+1;xx++){
    const q=(yy*w+xx)*4;if(data[q+3]<240||data[q]!==r||data[q+1]!==g||data[q+2]!==b)return false;
  }
  return true;
}
interface Evidence {count:number;exactInterior:boolean;samples:number[]}
function sampleLabels(data:Pixels,w:number,h:number,regions:V2Regions):Evidence[]{
  const evidence=regions.candidates.map(()=>({count:0,exactInterior:false,samples:[]} as Evidence));
  for(let p=0;p<regions.labels.length;p++){
    const id=regions.labels[p];if(id<0||!regions.candidates[id]?.protected||regions.candidates[id].kind!=='region')continue;
    const e=evidence[id];e.count++;
    // Even one positive exact 3x3 plateau conservatively protects a true
    // flat spot, regardless of tiny global area. It is not discarded merely
    // because there is a closer/larger candidate elsewhere in the image.
    if(!e.exactInterior&&exactInterior(data,w,h,p))e.exactInterior=true;
  }
  const seen=new Uint32Array(evidence.length);
  for(let p=0;p<regions.labels.length;p++){
    const id=regions.labels[p];if(id<0||id>=evidence.length)continue;
    const e=evidence[id];if(!e.count||e.exactInterior||regions.candidates[id].kind!=='region')continue;
    // Deterministic evenly spread sampling across all labelled components.
    const n=seen[id]++,step=Math.max(1,Math.ceil(e.count/SAMPLE_LIMIT));
    if(n%step===Math.floor(step/2))e.samples.push(p);
  }
  return evidence;
}

interface MixturePair {a:number;b:number;error:number}
/** An exact compact plateau can result from nearest-neighbour resampling of
 * a pre-mixed tonal raster. It is not by itself evidence for removal, nor
 * should we assert a physical form count when the *distribution* strongly
 * indicates local mixtures. Here we retain all those swatches, but surface
 * this independent ambiguity. In particular a global RGB chord or a single
 * authored stripe between fills cannot satisfy this witness. */
function ambiguousDependencies(data:Pixels,w:number,h:number,regions:V2Regions):V2Rgb[]{
  const n=w*h,protectedIds=regions.candidates.flatMap((c,i)=>c.protected?[i]:[]);
  if(protectedIds.length<3)return [];
  // A protected accent can encode a different class of evidence than a
  // broad independent ink: the source classifier may have labelled only
  // rare compact islands inside a diffuse, already mixed raster. Consider
  // this ambiguity-only extension for fully opaque, exact limited RGB
  // artwork. Do not extend to independently supported line/ridge or
  // fractional-alpha families, and never remove any such candidate.
  const possibleDetails=protectedIds.filter(id=>regions.candidates[id].kind==='accent'&&regions.candidates[id].corePixels===0);
  const exactDetails=new Set<number>();
  const packed=(c:V2Rgb)=>(c[0]*256+c[1])*256+c[2];
  if(possibleDetails.length){
    const visible=new Set<number>();let literal=true;
    for(let i=0;i<data.length;i+=4){
      if(!data[i+3])continue;
      if(data[i+3]!==255){literal=false;break;}
      visible.add((data[i]*256+data[i+1])*256+data[i+2]);
      if(visible.size>12){literal=false;break;}
    }
    if(literal)for(const id of possibleDetails)if(visible.has(packed(regions.candidates[id].rgb)))exactDetails.add(id);
  }
  const labs=regions.candidates.map(c=>screenRgbToLabD50(c.rgb));
  const distances=labs.map((a,i)=>labs.map((b,j)=>j===i?0:screenDeltaE2000(a,b)));
  const pairsById=new Map<number,MixturePair[]>();
  for(const id of protectedIds){
    const c=regions.candidates[id];if(c.kind!=='region'&&!exactDetails.has(id)||pureNeutral(c.rgb))continue;
    const pairs:MixturePair[]=[];
    for(let i=0;i<protectedIds.length;i++)for(let j=i+1;j<protectedIds.length;j++){
      const a=protectedIds[i],b=protectedIds[j];if(a===id||b===id)continue;
      const A=regions.candidates[a].rgb,B=regions.candidates[b].rgb;
      // A near duplicate can be an authored shade, not evidence of
      // interpolation. Both observed local endpoints must be distinct.
      if(distances[a][b]<15||distances[a][id]<5||distances[b][id]<5)continue;
      const fit=chord(c.rgb,A,B);
      let error=fit&&fit.t>=.10&&fit.t<=.90&&fit.error<=9?de(c.rgb,fit.color):Infinity;
      // Digital linear-light interpolation is used by real compositors;
      // require the SAME positive spatial conflict and keep every candidate.
      const linear=screenLinearRgbChord(c.rgb,A,B);
      if(linear&&linear.t>=.10&&linear.t<=.90&&linear.error<=3)error=Math.min(error,de(c.rgb,linear.color));
      // A separate ambiguity-only hypothesis for a dark overlapping
      // raster: a subtractive/display-multiply color can be below both
      // endpoints, so an RGB chord alone cannot establish its independence.
      // This is NOT a calibrated ink reflectance model, never a removal or
      // a physical-count rule. It requires the same interleaved spatial
      // witness below, and rejects arbitrary darkening/close spots.
      const multiply:V2Rgb=[A[0]*B[0]/255,A[1]*B[1]/255,A[2]*B[2]/255];
      if(dist(c.rgb,multiply)<=10&&Math.max(...c.rgb.map((v,k)=>Math.min(A[k],B[k])-v))>=12)error=Math.min(error,de(c.rgb,multiply));
      if(error>3.5)continue;
      pairs.push({a,b,error});
    }
    if(pairs.length)pairsById.set(id,pairs.sort((a,b)=>a.error-b.error||a.a-b.a||a.b-b.b).slice(0,8));
  }
  if(!pairsById.size)return [];
  // Up to 128 deterministic samples per candidate, from its actual opaque
  // label support; no inference from the weight of an RGB histogram bin.
  const counts=new Uint32Array(regions.candidates.length),seen=new Uint32Array(counts.length);
  const sampled=regions.candidates.map(()=>[] as number[]);
  const detailAt=new Map<number,number>();
  for(const id of exactDetails)if(pairsById.has(id))detailAt.set(packed(regions.candidates[id].rgb),id);
  // Preserve the established region-label sampling exactly. The new
  // detail support is independent; it can never steal old region samples.
  for(let p=0;p<n;p++){const id=regions.labels[p];if(id>=0&&pairsById.has(id)&&!exactDetails.has(id)&&data[p*4+3]>=240)counts[id]++;}
  for(let p=0;p<n;p++){const id=regions.labels[p];if(id<0||!pairsById.has(id)||exactDetails.has(id)||data[p*4+3]<240||counts[id]<12)continue;const step=Math.max(1,Math.ceil(counts[id]/128));if(seen[id]++%step===Math.floor(step/2))sampled[id].push(p);}
  if(detailAt.size){
    const owner=(p:number)=>{const i=p*4;return data[i+3]===255?detailAt.get((data[i]*256+data[i+1])*256+data[i+2]):-1;};
    for(let p=0;p<n;p++){const id=owner(p);if(id!==undefined&&id>=0)counts[id]++;}
    for(let p=0;p<n;p++){const id=owner(p);if(id===undefined||id<0||counts[id]<12)continue;const step=Math.max(1,Math.ceil(counts[id]/128));if(seen[id]++%step===Math.floor(step/2))sampled[id].push(p);}
  }
  const radius=Math.min(10,Math.max(4,Math.ceil(Math.max(w,h)/128)));
  const exactOwner=new Map<number,number>();
  const key=(rgb:V2Rgb)=>(rgb[0]*256+rgb[1])*256+rgb[2];
  for(const id of protectedIds)exactOwner.set(key(regions.candidates[id].rgb),id);
  function matches(p:number,id:number){
    if(data[p*4+3]<240)return false;
    const rgb=at(data,p),own=exactOwner.get(key(rgb));
    if(own!==undefined)return own===id;
    const label=regions.labels[p];if(label>=0&&regions.candidates[label]?.protected&&label!==id)return false;
    return maxDiff(rgb,regions.candidates[id].rgb)<=5;
  }
  function endpointAt(xx:number,yy:number,pair:MixturePair):number{
    if(xx<0||xx>=w||yy<0||yy>=h)return -1;
    const q=yy*w+xx;if(data[q*4+3]<240)return -1;
    const i=q*4,own=exactOwner.get((data[i]*256+data[i+1])*256+data[i+2]);
    if(own===pair.a)return 0;if(own===pair.b)return 1;if(own!==undefined)return -1;
    const label=regions.labels[q];if(label!==pair.a&&label!==pair.b)return -1;
    const a=regions.candidates[label].rgb;
    if(Math.max(Math.abs(data[i]-a[0]),Math.abs(data[i+1]-a[1]),Math.abs(data[i+2]-a[2]))<=10)return label===pair.a?0:1;
    return -1;
  }
  function pairWitness(p:number,pair:MixturePair,localRadius=radius):boolean {
    const x=p%w,y=Math.floor(p/w);
    // Alternations on a complete local ring: A/B/A/B indicates interleaved
    // endpoint islands, unlike the two transitions around a straight edge.
    for(const r of [...new Set([Math.max(2,localRadius-2),localRadius,localRadius+2])]){
      if(x-r<0||x+r>=w||y-r<0||y+r>=h)continue;
      const step=Math.max(1,Math.floor(r/9));
      let first=-1,last=-1,changes=0,na=0,nb=0;
      const add=(xx:number,yy:number)=>{const a=endpointAt(xx,yy,pair);if(a<0)return;if(a===0)na++;else nb++;if(first<0)first=a;if(last>=0&&last!==a)changes++;last=a;};
      for(let xx=x-r;xx<x+r;xx+=step)add(xx,y-r);
      for(let yy=y-r;yy<y+r;yy+=step)add(x+r,yy);
      for(let xx=x+r;xx>x-r;xx-=step)add(xx,y+r);
      for(let yy=y+r;yy>y-r;yy-=step)add(x-r,yy);
      if(last>=0&&first>=0&&first!==last)changes++;
      if(changes>=4&&na>=Math.max(3,r/step)&&nb>=Math.max(3,r/step))return true;
    }
    return false;
  }
  /** Inspect a source-patch collar on two scales relative to the actual
   * compact plateau, so nearest-neighbour replication of a small source
   * texel does not manufacture evidence of an independent pigment. The
   * orientation is an undirected endpoint axis: repeated patches on the
   * same edge do not count as a two-dimensional texture. */
  function patchWitness(x:number,y:number,localRadius:number,pair:MixturePair):{axis:number;interleaved:boolean}|undefined{
    for(const r of [localRadius,Math.ceil(localRadius*1.6)]){
      const step=Math.max(1,Math.floor(r/5)),aSectors=new Uint8Array(8),bSectors=new Uint8Array(8);
      let na=0,nb=0,ax=0,ay=0,bx=0,by=0;
      for(let dy=-r;dy<=r;dy+=step)for(let dx=-r;dx<=r;dx+=step){
        if(Math.max(Math.abs(dx),Math.abs(dy))<r*.35)continue;
        const endpoint=endpointAt(x+dx,y+dy,pair);if(endpoint<0)continue;
        const sector=(Math.round(Math.atan2(dy,dx)*4/Math.PI)+8)%8;
        if(endpoint===0){na++;ax+=dx;ay+=dy;aSectors[sector]++;}else {nb++;bx+=dx;by+=dy;bSectors[sector]++;}
      }
      if(na<5||nb<5||!aSectors.some((v,i)=>v&&bSectors[(i+4)%8])||aSectors.filter(Boolean).length<2||bSectors.filter(Boolean).length<2)continue;
      // A repeated A/B boundary or sandwich has a single geometric normal;
      // alternative normals across spatially separated patches corroborate
      // true local tonal texture instead of merely a third authored stripe.
      const dx=ax/na-bx/nb,dy=ay/na-by/nb;
      const mixed=aSectors.filter((v,i)=>v>=2&&bSectors[i]>=2).length>=3;
      const axis=Math.hypot(dx,dy)<r*.20?-1:(Math.round(Math.atan2(dy,dx)*4/Math.PI)+8)%4;
      return {axis,interleaved:mixed||axis<0};
    }
    return undefined;
  }
  const result:V2Rgb[]=[];let componentBudget=4*n,detailComponentBudget=2*n;
  const hypotheses=[...pairsById].sort(([a],[b])=>Number(exactDetails.has(a))-Number(exactDetails.has(b))||regions.candidates[a].largestComponent-regions.candidates[b].largestComponent||a-b);
  for(const [id,pairs] of hypotheses){
    const points=sampled[id];if(points.length<12)continue;
    // Actual local core dimension hints at a replicated texel size, never
    // alone at whether its color is independent. A final component-based
    // patch certificate measures the true extent rather than trusting this.
    const proposalRadius=Math.min(32,Math.max(radius,Math.ceil(Math.sqrt(regions.candidates[id].largestComponent)*1.5)));
    const positive=new Set(points.filter(p=>pairs.some(pair=>pairWitness(p,pair)||patchWitness(p%w,Math.floor(p/w),proposalRadius,pair))));
    if(positive.size<Math.max(12,points.length*.60))continue;
    if(exactDetails.has(id)){if(detailComponentBudget<n)break;detailComponentBudget-=n;}else {if(componentBudget<n)break;componentBudget-=n;}
    const component=new Int32Array(n),queue=new Int32Array(n);let componentId=0;
    const certificate=new Set<number>(),locations:{p:number;spacing:number}[]=[],axes=new Set<number>();let coherent=false,strong=0;
    // Examine *all* sampled connected components, including those without
    // a local mixture witness. A genuine broad/elongated authored area
    // disqualifies this candidate even if small texture patches also exist.
    for(const p of points){
      if(component[p])continue;
      componentId++;let x0=w,x1=-1,y0=h,y1=-1,head=0,tail=0;
      queue[tail++]=p;component[p]=componentId;
      while(head<tail){
        const q=queue[head++],x=q%w,y=Math.floor(q/w);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
        const visit=(v:number)=>{if(!component[v]&&matches(v,id)){component[v]=componentId;queue[tail++]=v;}};
        if(x>0)visit(q-1);if(x+1<w)visit(q+1);if(y>0)visit(q-w);if(y+1<h)visit(q+w);
      }
      const cw=x1-x0+1,ch=y1-y0+1,size=Math.max(cw,ch);
      if(size>Math.max(16,proposalRadius*2)||size>4*Math.min(cw,ch)||tail<cw*ch*.33){coherent=true;break;}
      let proof:{axis:number;interleaved:boolean}|undefined;
      const centerX=Math.round((x0+x1)/2),centerY=Math.round((y0+y1)/2),center=centerY*w+centerX;
      const localRadius=Math.min(48,Math.max(radius,Math.ceil(size*1.5)));
      for(const pair of pairs){
        if(pairWitness(center,pair,Math.min(32,localRadius))||pairWitness(p,pair)){proof={axis:-1,interleaved:true};break;}
        const q=patchWitness(centerX,centerY,localRadius,pair);if(q&&(!proof||q.interleaved)){proof=q;if(q.interleaved)break;}
      }
      if(!proof)continue;
      certificate.add(componentId);
      if(proof.axis>=0)axes.add(proof.axis);
      if(proof.interleaved)strong++;
      const spacing=Math.max(radius*2,size*1.5);
      if(locations.every(q=>Math.hypot(p%w-q.p%w,Math.floor(p/w)-Math.floor(q.p/w))>=Math.max(spacing,q.spacing)))locations.push({p,spacing});
    }
    const certifiedSupport=points.filter(p=>certificate.has(component[p])).length;
    if(!coherent&&certificate.size>=4&&locations.length>=4&&certifiedSupport>=points.length*.65&&(strong>=3||axes.size>=2))result.push(regions.candidates[id].rgb);
  }
  return result;
}

/** An independent verification of all original removed labels, NOT a global
 * percentage threshold. A single unexplained retained-pigment assignment
 * invalidates the batch; no tiny standalone island is silently erased. */
function localFit(data:Pixels,original:V2Regions,removed:Set<number>,model:V2Reconstruction):boolean{
  if(!model.masks)return false;
  const {primary,secondary,mix,background}=model.masks;
  const hist=original.candidates.map(()=>({count:0,close:0}));
  // Cache exact source + fit RGB pairs. Bounded by actual label count and
  // memory, never used to approximate different colours as one sample.
  const cache=new Map<number,number>();
  const key=(a:V2Rgb)=>Math.round(a[0])*65536+Math.round(a[1])*256+Math.round(a[2]);
  for(let p=0;p<original.labels.length;p++){
    const id=original.labels[p];if(!removed.has(id))continue;
    const a=primary[p],b=secondary[p];if(a<0||a>=model.palette.length)return false;
    const source=at(data,p),ink=model.palette[a].rgb,end=b>=0?model.palette[b]?.rgb:b===-2?background:b===-3?[0,0,0] as V2Rgb:ink;
    if(!end)return false;
    const t=mix[p]/255,target:V2Rgb=[Math.round(ink[0]*(1-t)+end[0]*t),Math.round(ink[1]*(1-t)+end[1]*t),Math.round(ink[2]*(1-t)+end[2]*t)];
    const k=key(source)*16777216+key(target);let error=cache.get(k);
    if(error===undefined){error=de(source,target);if(cache.size<32768)cache.set(k,error);}
    error*=data[p*4+3]/255;
    // Per-region fidelity stronger than reconstruction's whole-image gate.
    if(error>7)return false;
    hist[id].count++;if(error<=4.2)hist[id].close++;
  }
  for(const i of removed){const e=hist[i];if(!e.count||e.close<e.count*.95)return false;}
  return true;
}

/** Reduce only positively proved dependent candidates, at most one extra
 * masked reconstruction. Input labels and source alpha/RGB stay untouched.
 * No image/press-limit-specific heuristics, no forced target count. */
export function reduceV2Palette(data:Pixels,w:number,h:number,regions:V2Regions,fabricHex:string,initial?:V2Reconstruction,technology:ScreenAnalysisOptions['technology']='plastisol'):V2Reduction {
  const baseline=initial??verifyV2Palette(data,w,h,regions,fabricHex,technology);
  const unchanged:V2Reduction={regions,reconstruction:baseline,removed:[],ambiguousDependent:[]};
  const n=w*h;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||n>MAX_PIXELS||data.length!==n*4||regions.labels.length!==n||regions.overflow||regions.candidates.length>MAX_CANDIDATES||regions.candidates.filter(c=>c.protected).length<2)return unchanged;
  const evidence=sampleLabels(data,w,h,regions);
  const removed=new Set<number>(),required=new Set<number>();
  // Prefer testing weaker proposals first. The number of seeds is only an
  // ordering for deterministic work, never sufficient reason for removal.
  const order=regions.candidates.map((c,id)=>({c,id})).filter(({c,id})=>c.protected&&c.kind==='region'&&!pureNeutral(c.rgb)&&!evidence[id].exactInterior&&evidence[id].count>=3)
    .sort((a,b)=>a.c.weight-b.c.weight||a.id-b.id);
  const labs=regions.candidates.map(c=>screenRgbToLabD50(c.rgb));
  let remainingWitnesses=8192;
  for(const {c,id} of order){
    if(required.has(id))continue;
    const points=evidence[id].samples;if(!points.length)continue;
    const close=regions.candidates.map((v,j)=>j!==id&&v.protected&&v.weight>=c.weight&&maxDiff(c.rgb,v.rgb)<=25&&screenDeltaE2000(labs[id],labs[j])<=7);
    const endpoints=new Set<number>();let explained=0;
    for(const p of points){
      const proof=witness(data,w,h,p,id,regions,removed,close);if(!proof)continue;
      explained++;for(const j of proof)endpoints.add(j);
    }
    // Most source-specific labelled support, even for small candidates,
    // must witness a real graded transition or positive alpha-density.
    // Ambiguous supports remain independent, pending a technologist.
    if(explained!==points.length||!endpoints.size)continue;
    // Sampling is only a cheap proposal gate. Check every source-label
    // pixel before deleting a candidate, preserving even an isolated
    // untested component. Fail closed if the bounded proof budget runs out.
    if(evidence[id].count>remainingWitnesses)continue;
    let complete=true;
    for(let p=0;p<n;p++)if(regions.labels[p]===id){
      remainingWitnesses--;
      const proof=witness(data,w,h,p,id,regions,removed,close);
      if(!proof){complete=false;break;}
      for(const j of proof)endpoints.add(j);
    }
    if(!complete)continue;
    removed.add(id);for(const j of endpoints)required.add(j);
  }
  if(!removed.size)return {...unchanged,ambiguousDependent:ambiguousDependencies(data,w,h,regions)};
  const candidates=regions.candidates.map((v,i)=>removed.has(i)?{...v,protected:false}:v);
  const labels=regions.labels.slice();let stableWeight=regions.stableWeight;
  for(let p=0;p<n;p++)if(removed.has(labels[p])){labels[p]=-1;stableWeight-=data[p*4+3]/255;}
  const reduced={...regions,candidates,labels,stableWeight:Math.max(0,stableWeight)};
  const verified=verifyV2Palette(data,w,h,reduced,fabricHex,technology);
  if(baseline.accepted&&!verified.accepted||verified.unexplainedAccent&&!baseline.unexplainedAccent||verified.modeledCoverage<baseline.modeledCoverage-.35||verified.p95Error>baseline.p95Error+1||verified.residualLargest>Math.max(baseline.residualLargest,Math.ceil(regions.visibleWeight*.0005),5)||!localFit(data,regions,removed,verified))return {...unchanged,ambiguousDependent:ambiguousDependencies(data,w,h,regions)};
  return {regions:reduced,reconstruction:verified,removed:regions.candidates.flatMap((c,i)=>removed.has(i)?[c.rgb]:[]),ambiguousDependent:ambiguousDependencies(data,w,h,reduced)};
}
