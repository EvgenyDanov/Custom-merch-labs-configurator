/**
 * A spatial source-ink proposal, not a histogram palette or a physical
 * separation. Only positively evidenced local regions seed candidates;
 * unresolved pixels remain for the independent reconstruction check.
 */
export type V2Rgb = readonly [number,number,number];
export interface V2Candidate {
  rgb:V2Rgb;
  corePixels:number;
  largestComponent:number;
  weight:number;
  protected:boolean;
  kind:'region'|'line'|'accent';
}
export interface V2Regions {
  candidates:V2Candidate[];
  /** A nonnegative label denotes reliable evidence for that candidate, not a production mask. */
  labels:Int16Array;
  visibleWeight:number;
  stableWeight:number;
  overflow:boolean;
}
const MAX_PIXELS=1_048_576, MAX_CANDIDATES=32, BINS=32768;
const CORE=1,LINE=2,ACCENT=4,EXACT=8;
const bin=(r:number,g:number,b:number)=>(r>>3)*1024+(g>>3)*32+(b>>3);
const dirs=[[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]] as const;

export function extractV2Regions(rgba:Uint8Array|Uint8ClampedArray,w:number,h:number):V2Regions {
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>MAX_PIXELS||!(rgba instanceof Uint8Array||rgba instanceof Uint8ClampedArray)||rgba.length!==w*h*4)
    return {candidates:[],labels:new Int16Array(0),visibleWeight:0,stableWeight:0,overflow:true};
  const n=w*h,scale=Math.max(1,Math.floor(Math.max(w,h)/512)),labels=new Int16Array(n);labels.fill(-1);
  const candidates:V2Candidate[]=[];
  const flags=new Uint8Array(n),retired=new Uint8Array(n);
  const heads=new Int32Array(BINS),next=new Int32Array(n);heads.fill(-1);
  const coreScores=new Float64Array(BINS),otherScores=new Float64Array(BINS),exactModes=new Map<number,number>();
  let visibleWeight=0,stableWeight=0,overflow=false;
  const at=(p:number):V2Rgb=>[rgba[p*4],rgba[p*4+1],rgba[p*4+2]];
  const distance=(p:number,r:number,g:number,b:number)=>Math.max(Math.abs(rgba[p*4]-r),Math.abs(rgba[p*4+1]-g),Math.abs(rgba[p*4+2]-b));
  const colorDistance=(a:V2Rgb,b:V2Rgb)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]));
  const alpha=(p:number)=>rgba[p*4+3];
  const visible=(p:number)=>alpha(p)>=80;
  const near=(p:number,r:number,g:number,b:number,tolerance:number)=>visible(p)&&distance(p,r,g,b)<=tolerance;
  // Packed values are used only for equality (independent of endianness).
  // An unaligned typed-array view still follows the generic path.
  const packed=rgba.byteOffset%4===0?new Uint32Array(rgba.buffer,rgba.byteOffset,n):undefined;
  const uniformAt=(p:number,stride:number,d:number,value:number)=>
    packed![p-stride-d]===value&&packed![p-stride]===value&&packed![p-stride+d]===value&&
    packed![p-d]===value&&packed![p+d]===value&&packed![p+stride-d]===value&&packed![p+stride]===value&&packed![p+stride+d]===value;

  // Analyse native local geometry first. Quantisation only indexes the
  // candidate search; it does not decide which colours are distinct.
  for(let p=0;p<n;p++){
    const a=alpha(p);visibleWeight+=a/255;if(!visible(p))continue;
    const i=p*4,r=rgba[i],g=rgba[i+1],b=rgba[i+2],x=p%w,y=Math.floor(p/w);
    // Flat opaque interiors are common. Eight identical packed neighbors
    // are a sufficient exact-positive witness, not a relaxed RGB tolerance.
    // The full geometry path remains for every edge, alpha change or noise.
    if(packed&&x>=scale&&x+scale<w&&y>=scale&&y+scale<h&&uniformAt(p,w,1,packed[p])&&(scale===1||uniformAt(p,w*scale,scale,packed[p]))){
      flags[p]=CORE|LINE|EXACT;
      const key=r*65536+g*256+b,k=bin(r,g,b),weight=a/255;
      exactModes.set(key,(exactModes.get(key)??0)+1);
      next[p]=heads[k];heads[k]=p;
      coreScores[k]+=weight*5;otherScores[k]+=weight;
      continue;
    }
    let same=0,valid=0,transparent=0,foreign=0,foreignReference=-1,foreignUniform=true,nearMask=0,wide=0,wideTransparent=0,exactNeighbors=0;
    for(let k=0;k<8;k++){
      const dx=dirs[k][0],dy=dirs[k][1],xx=x+dx,yy=y+dy;
      if(scale>1){
        const wx=x+dx*scale,wy=y+dy*scale;
        if(wx<0||wx>=w||wy<0||wy>=h)wideTransparent++;
        else {const q=wy*w+wx;if(alpha(q)<24)wideTransparent++;else if(near(q,r,g,b,10))wide++;}
      }
      if(xx<0||xx>=w||yy<0||yy>=h){transparent++;continue;}
      const q=yy*w+xx,qa=alpha(q);
      if(qa<24){transparent++;continue;}
      if(qa<80){foreignUniform=false;continue;}
      valid++;
      const d=distance(q,r,g,b);
      if(d<=10){same++;nearMask|=1<<k;if(d===0)exactNeighbors++;continue;}
      foreign++;
      // A tiny independent mark is supported by a strongly different,
      // otherwise uniform surrounding field. Weak changes and a mix of
      // backgrounds (typical anti-aliasing/chroma ringing) do not qualify.
      if(d<34)foreignUniform=false;
      if(foreignReference<0)foreignReference=q;
      else {
        const j=foreignReference*4;
        if(distance(q,rgba[j],rgba[j+1],rgba[j+2])>8)foreignUniform=false;
      }
    }
    let kind=0;
    if(scale===1){wide=same;wideTransparent=transparent;}
    if((same>=7&&wide>=7) || (same>=5&&valid===same&&transparent>=3&&wide>=5&&wide+wideTransparent===8))kind|=CORE;
    if(exactNeighbors>=7&&kind&CORE){
      kind|=EXACT;
      const key=r*65536+g*256+b;
      exactModes.set(key,(exactModes.get(key)??0)+1);
    }
    if((nearMask&129)===129||(nearMask&66)===66||(nearMask&36)===36||(nearMask&24)===24)kind|=LINE;
    if(a>=240&&((foreignUniform&&foreign>=4&&foreign+same===8)||(same+transparent===8&&transparent>=5)))kind|=ACCENT;
    if(!kind)continue;
    flags[p]=kind;
    const k=bin(r,g,b),weight=a/255;
    heads[k]>=0&&(next[p]=heads[k]);if(heads[k]<0)next[p]=-1;heads[k]=p;
    if(kind&CORE)coreScores[k]+=weight*5;
    if(kind&(LINE|ACCENT))otherScores[k]+=weight*((kind&LINE)?1:2);
  }

  // Connected evidence is found in a radius around a *fixed* observed modal
  // RGB, never by chaining small pairwise changes along a gradient.
  const visited=new Uint32Array(n),queued=new Int32Array(n);let epoch=0;
  const seedBuffer:number[]=[];
  const index=(p:number)=>bin(rgba[p*4],rgba[p*4+1],rgba[p*4+2]);
  const consume=(p:number)=>{
    if(retired[p])return;
    retired[p]=1;
    const k=index(p),weight=alpha(p)/255,t=flags[p];
    if(t&CORE)coreScores[k]-=weight*5;
    if(t&(LINE|ACCENT))otherScores[k]-=weight*((t&LINE)?1:2);
  };

  // Preserve a second intrinsically uniform shade even when close to
  // a noisier/modal neighbor. Exact local interiors, not an RGB count,
  // establish this possibility. The later local boundary witness decides
  // whether it is protected against reconstruction.
  const excludedExact=(p:number,rgb:V2Rgb)=>{
    if(!(flags[p]&EXACT)||distance(p,rgb[0],rgb[1],rgb[2])<7)return false;
    const i=p*4,key=rgba[i]*65536+rgba[i+1]*256+rgba[i+2];
    return (exactModes.get(key)??0)>=8;
  };
  const supportedExact=(rgb:V2Rgb)=>(exactModes.get(rgb[0]*65536+rgb[1]*256+rgb[2])??0)>=8;

  function collectSeeds(rgb:V2Rgb,tolerance:number) {
    seedBuffer.length=0;
    const [r,g,b]=rgb;
    const low=(v:number)=>Math.max(0,(v-tolerance)>>3),high=(v:number)=>Math.min(31,(v+tolerance)>>3);
    for(let rr=low(r);rr<=high(r);rr++)for(let gg=low(g);gg<=high(g);gg++)for(let bb=low(b);bb<=high(b);bb++)
      for(let p=heads[rr*1024+gg*32+bb];p>=0;p=next[p]){
        if(!retired[p]&&labels[p]<0&&distance(p,r,g,b)<=tolerance&&!excludedExact(p,rgb))seedBuffer.push(p);
      }
    return seedBuffer;
  }

  const ycbcr=(c:V2Rgb):V2Rgb=>[.299*c[0]+.587*c[1]+.114*c[2],-.168736*c[0]-.331264*c[1]+.5*c[2],.5*c[0]-.418688*c[1]-.081312*c[2]];
  const codecCompatible=(rgb:V2Rgb,a:V2Rgb,b:V2Rgb)=>{
    const p=ycbcr(rgb),x=ycbcr(a),z=ycbcr(b);
    if(p[0]<Math.min(x[0],z[0])-9||p[0]>Math.max(x[0],z[0])+9)return false;
    const u=z[1]-x[1],v=z[2]-x[2],len=u*u+v*v;
    const t=len?Math.max(0,Math.min(1,((p[1]-x[1])*u+(p[2]-x[2])*v)/len)):0;
    return Math.hypot(p[1]-x[1]-t*u,p[2]-x[2]-t*v)<=10;
  };

  // Thin colour candidates must not just be an interpolated fringe between
  // two already verified pigments. Use local opposing rays as evidence. A
  // distant global colour match does not erase a real isolated tiny detail.
  const anchorCache=new Int16Array(n);anchorCache.fill(-2);
  const nearAnchor=(p:number):number=>{
    if(p<0||p>=n||!visible(p))return -1;
    if(labels[p]>=0&&candidates[labels[p]].protected)return labels[p];
    if(anchorCache[p]!==-2)return anchorCache[p];
    let best=-1,dist=13;
    for(let j=0;j<candidates.length;j++){
      if(!candidates[j].protected)continue;
      const c=candidates[j].rgb,d=distance(p,c[0],c[1],c[2]);
      if(d<dist){dist=d;best=j;}
    }
    anchorCache[p]=best;return best;
  };
  function lineFringe(p:number,rgb:V2Rgb):boolean {
    if(!candidates.length)return false;
    const x=p%w,y=Math.floor(p/w);
    const [r,g,b]=rgb;
    const owner=(q:number)=>{
      const j=nearAnchor(q);
      if(j<0)return -1;
      const c=candidates[j].rgb;
      return distance(q,c[0],c[1],c[2])+2<distance(q,r,g,b)?j:-1;
    };
    // A close existing pigment in the same tiny neighborhood is enough to
    // explain a weak line estimate (never used to discard a core/mark).
    for(let k=0;k<candidates.length;k++){
      if(!candidates[k].protected||colorDistance(rgb,candidates[k].rgb)>21)continue;
      for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
        if((!dx&&!dy)||x+dx<0||x+dx>=w||y+dy<0||y+dy>=h)continue;
        if(owner((y+dy)*w+x+dx)===k)return true;
      }
    }
    // A shade is supported by endpoints on opposite rays, not by arbitrary
    // candidate pairs. This also handles blurred strokes and chroma ringing
    // between different source plates.
    for(const [dx,dy] of [[1,0],[0,1],[1,1],[1,-1]]){
      let A=-1,B=-1;
      for(let step=1;step<=4*scale&&(A<0||B<0);step++){
        if(A<0){
          const xx=x-dx*step,yy=y-dy*step;
          if(xx>=0&&xx<w&&yy>=0&&yy<h)A=owner(yy*w+xx);
        }
        if(B<0){
          const xx=x+dx*step,yy=y+dy*step;
          if(xx>=0&&xx<w&&yy>=0&&yy<h)B=owner(yy*w+xx);
        }
      }
      if(A<0||B<0||A===B)continue;
      const a=candidates[A].rgb,z=candidates[B].rgb,dr=z[0]-a[0],dg=z[1]-a[1],db=z[2]-a[2];
      const den=dr*dr+dg*dg+db*db;if(!den)continue;
      const t=((r-a[0])*dr+(g-a[1])*dg+(b-a[2])*db)/den;
      if(codecCompatible(rgb,a,z))return true;
      if(t<0||t>1)continue;
      const err=Math.hypot(r-a[0]-t*dr,g-a[1]-t*dg,b-a[2]-t*db);
      if(err<=20)return true;
    }
    return false;
  }

  // Independent thin strokes have a stable centreline and either a
  // contrasting uniform background or a chromatic extremum across the
  // normal. A monotonic dark-to-light anti-aliased edge does not qualify.
  function lineDistinct(p:number,rgb:V2Rgb):boolean {
    const x=p%w,y=Math.floor(p/w);
    const get=(dx:number,dy:number)=>{
      const xx=x+dx,yy=y+dy;return xx>=0&&xx<w&&yy>=0&&yy<h?yy*w+xx:-1;
    };
    for(const [tx,ty] of [[1,0],[0,1],[1,1],[1,-1]]){
      const a=get(tx,ty),b=get(-tx,-ty);
      if(a<0||b<0||!near(a,rgb[0],rgb[1],rgb[2],11)||!near(b,rgb[0],rgb[1],rgb[2],11))continue;
      let A=-2,B=-2;
      for(let t=1;t<=3*scale;t++){
        const s=get(-ty*t,tx*t),u=get(ty*t,-tx*t);
        if(A===-2){if(s<0||alpha(s)<24)A=-1;else if(visible(s)&&distance(s,rgb[0],rgb[1],rgb[2])>=20)A=s;}
        if(B===-2){if(u<0||alpha(u)<24)B=-1;else if(visible(u)&&distance(u,rgb[0],rgb[1],rgb[2])>=20)B=u;}
        if(A!==-2&&B!==-2)break;
      }
      if(A===-2||B===-2)continue;
      if(A===-1&&B===-1)return true; // opaque detached line
      if(A<0||B<0){
        const q=Math.max(A,B),c=at(q);
        const low=Math.max(...rgb),high=Math.max(...c);
        // Dark contour next to transparent silhouette, or a separately
        // chromatic stroke, not a brighter halo on the dark edge.
        const m=(v:V2Rgb)=>{const a=(v[0]+v[1]+v[2])/3;return [v[0]-a,v[1]-a,v[2]-a];};
        const d=m(rgb),z=m(c),mag=Math.hypot(...d),len=Math.hypot(...z);
        const orth=len?Math.sqrt(Math.max(0,mag*mag-((d[0]*z[0]+d[1]*z[1]+d[2]*z[2])/len)**2)):mag;
        if(low+22<high||orth>24||mag>len+25)return true;
        continue;
      }
      const c=at(A),z=at(B),dr=z[0]-c[0],dg=z[1]-c[1],db=z[2]-c[2];
      const den=dr*dr+dg*dg+db*db;
      const t=den?Math.max(0,Math.min(1,((rgb[0]-c[0])*dr+(rgb[1]-c[1])*dg+(rgb[2]-c[2])*db)/den)):0;
      const err=Math.hypot(rgb[0]-c[0]-t*dr,rgb[1]-c[1]-t*dg,rgb[2]-c[2]-t*db);
      if(err>=24)return true;
    }
    return false;
  }

  function accentDistinct(p:number,rgb:V2Rgb):boolean {
    const x=p%w,y=Math.floor(p/w);
    let background=-1,count=0,transparency=0;
    for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
      if(!dx&&!dy)continue;
      const xx=x+dx,yy=y+dy;
      if(xx<0||xx>=w||yy<0||yy>=h){transparency++;continue;}
      const q=yy*w+xx,a=alpha(q);
      if(a<24){transparency++;continue;}
      if(a<240)return false;
      const d=distance(q,rgb[0],rgb[1],rgb[2]);
      if(d<=10)continue;if(d<32)return false;
      if(background<0)background=q;
      else {
        const i=background*4;
        if(distance(q,rgba[i],rgba[i+1],rgba[i+2])>8)return false;
      }
      count++;
    }
    return count>=12&&!transparency||transparency>=12&&!count;
  }

  // Plausibility is used only to downgrade unresolved local evidence;
  // the reconstruction stage must independently prove that the candidate
  // is unnecessary. A novel chromatic direction remains protected.
  const blendError=(rgb:V2Rgb,a:V2Rgb,b:V2Rgb)=>{
    const dr=b[0]-a[0],dg=b[1]-a[1],db=b[2]-a[2],den=dr*dr+dg*dg+db*db;
    const t=den?Math.max(0,Math.min(1,((rgb[0]-a[0])*dr+(rgb[1]-a[1])*dg+(rgb[2]-a[2])*db)/den)):0;
    return Math.hypot(rgb[0]-a[0]-t*dr,rgb[1]-a[1]-t*dg,rgb[2]-a[2]-t*db);
  };
  function plausibleShade(rgb:V2Rgb) {
    const black:V2Rgb=[0,0,0],white:V2Rgb=[255,255,255];
    // Neutral middle greys can be halftones only if a verified neutral
    // anchor is present; never start an arbitrary grayscale palette.
    for(let i=0;i<candidates.length;i++){
      if(!candidates[i].protected)continue;
      const c=candidates[i].rgb;
      if(colorDistance(c,rgb)<=23||blendError(rgb,c,black)<=20||blendError(rgb,c,white)<=20)return true;
      for(let j=0;j<i;j++)if(candidates[j].protected&&(blendError(rgb,c,candidates[j].rgb)<=17||codecCompatible(rgb,c,candidates[j].rgb)))return true;
    }
    return false;
  }

  // Bound proposal work independently of the press capacity. If evidence
  // cannot be represented within the analyser's own budget, abstain.
  for(const phase of ['core','detail'] as const){
    const scores=phase==='core'?coreScores:otherScores;
    // Scores only decrease during proposals; empty bins can never become seeds.
    const activeBins:number[]=[];
    for(let j=0;j<BINS;j++)if(scores[j]>1e-6)activeBins.push(j);
    for(let attempt=0;attempt<(phase==='core'?96:128);attempt++){
      let k=-1,best=1e-6;
      for(const j of activeBins)if(scores[j]>best){best=scores[j];k=j;}
      if(k<0)break;
      const modal=new Map<number,number>();
      let picked=-1;
      for(let p=heads[k];p>=0;p=next[p]){
        if(retired[p]||!(flags[p]&(phase==='core'?CORE:LINE|ACCENT)))continue;
        const i=p*4,key=rgba[i]*65536+rgba[i+1]*256+rgba[i+2];
        modal.set(key,(modal.get(key)??0)+alpha(p)/255*((flags[p]&CORE)?5:1));
        picked=p;
      }
      if(picked<0){scores[k]=0;continue;}
      let max=0,color=0;
      for(const [rgb,count] of modal)if(count>max){max=count;color=rgb;}
      const rgb:V2Rgb=[color>>16,(color>>8)&255,color&255];
      const tolerance=phase==='core'?12:10;
      const seeds=collectSeeds(rgb,tolerance);
      const accepted:number[]=[];
      let weight=0,corePixels=0,largestComponent=0,kind:V2Candidate['kind']='accent',protectedCandidate=false,protectedSupport=0;
      const plausible=plausibleShade(rgb);
      epoch++;
      // Queue all anchored source pixels for connectivity, but label only
      // evidence seeds. Continuous tones are deliberately left unassigned.
      for(const p of seeds){
        if(visited[p]===epoch)continue;
        let head=0,tail=0,core=0,line=0,accent=0,seedCount=0,maxAlpha=0,minAlpha=255,exact=0,exactCore=0,boundary=0,strongBoundary=0;
        const members:number[]=[];
        visited[p]=epoch;queued[tail++]=p;
        while(head<tail){
          const q=queued[head++],x=q%w,y=Math.floor(q/w),a=alpha(q);
          maxAlpha=Math.max(maxAlpha,a);minAlpha=Math.min(minAlpha,a);
          if(!retired[q]&&flags[q]&&labels[q]<0&&!excludedExact(q,rgb)){
            members.push(q);seedCount++;
            if(flags[q]&CORE)core++;
            if(flags[q]&LINE)line++;
            if(flags[q]&ACCENT)accent++;
            if(distance(q,rgb[0],rgb[1],rgb[2])===0){exact++;if(flags[q]&CORE)exactCore++;}
          }
          for(let k=0;k<8;k++){
            const dx=dirs[k][0],dy=dirs[k][1],xx=x+dx,yy=y+dy;
            if(xx<0||xx>=w||yy<0||yy>=h){boundary++;strongBoundary++;continue;}
            const t=yy*w+xx;
            if(visited[t]===epoch)continue;
            if(labels[t]>=0||excludedExact(t,rgb)||!near(t,rgb[0],rgb[1],rgb[2],tolerance)){
              boundary++;
              let strong=alpha(t)<24||visible(t)&&distance(t,rgba[q*4],rgba[q*4+1],rgba[q*4+2])>=18;
              if(!strong&&scale>1){
                const xx2=x+dx*scale*2,yy2=y+dy*scale*2;
                if(xx2<0||xx2>=w||yy2<0||yy2>=h)strong=true;
                else {const t2=yy2*w+xx2;strong=alpha(t2)<24||visible(t2)&&distance(t2,rgba[q*4],rgba[q*4+1],rgba[q*4+2])>=24;}
              }
              if(strong)strongBoundary++;
              continue;
            }
            visited[t]=epoch;queued[tail++]=t;
          }
        }
        let confidence:V2Candidate['kind']|undefined;
        // A 3x3/4x4 interior or a repeated narrow core is sufficient
        // spatial evidence. A diffuse tonal boundary is not given a label.
        if(core>=4*scale*scale && core>=seedCount*.08)confidence='region';
        else if(phase==='detail'){
          // Single exact strong isolated marks are retained, independently
          // of their share of total artwork area. Larger thin strokes need
          // connected support and positive evidence away from the fringes.
          if(accent>=1&&maxAlpha>=240&&seedCount<=8&&accent===seedCount){
            if(members.some(q=>(flags[q]&ACCENT)&&!lineFringe(q,rgb)) && !candidates.some(c=>colorDistance(c.rgb,rgb)<=22))confidence='accent';
          }
          if(!confidence&&line>=5&&tail>=5){
            const lineMembers=members.filter(q=>flags[q]&LINE);
            let independent=0;
            for(const q of lineMembers)if(lineDistinct(q,rgb)&&!lineFringe(q,rgb))independent++;
            // Reject fragmented and weakly repeated antialiased edge tails.
            // Strongly compact exact strokes are recoverable even at 1 px.
            if(independent>=Math.max(4,line*.45)&&(exact>=line*.22||line>=12&&seedCount>=tail*.45))confidence='line';
          }
        }
        if(!confidence)continue;
        // A core on a gradual slope is a plausible hypothesis, not proof
        // of a separate plate. Preserve even nearby hues when the source
        // has a genuinely uniform plateau, or an abrupt independent edge.
        const extreme=(Math.max(...rgb)<=16||Math.min(...rgb)>=240)&&Math.max(...rgb)-Math.min(...rgb)<=5;
        let independentCore=0,testedCore=0;
        if(plausible&&confidence==='region'){
          // Inspect deterministic samples of the *actual* local core. A
          // small series of codec blocks on an established boundary can
          // have exact local modes, but not a core independent of the
          // neighboring pigment/transition.
          const step=Math.max(1,Math.floor(core/48));
          let seen=0;
          for(const q of members)if(flags[q]&CORE&&seen++%step===0){
            testedCore++;if(!lineFringe(q,rgb))independentCore++;
          }
        }
        const coreIndependent=!plausible||testedCore>0&&independentCore>=testedCore*.65;
        const flatPlateau=coreIndependent&&core>=Math.max(6*scale*scale,tail*.22)&&exactCore>=Math.max(4,core*.35);
        const abrupt=coreIndependent&&core>=16*scale*scale&&core>=tail*.35&&strongBoundary>=Math.max(12,boundary*.52);
        const definiteAccent=confidence==='accent'&&members.some(q=>accentDistinct(q,rgb));
        const alphaShade=maxAlpha<240&&maxAlpha-minAlpha>=26&&plausible;
        if(!plausible||extreme&&confidence!=='accent'||definiteAccent||confidence==='line'&&exact>=Math.max(6,line*.55)||!alphaShade&&flatPlateau)protectedCandidate=true;
        let lineWitness=0,lineTested=0;
        if(plausible&&confidence==='region'&&!flatPlateau&&!abrupt&&line>=12*scale){
          let seen=0;const step=Math.max(1,Math.floor(line/48));
          for(const q of members)if(flags[q]&LINE&&seen++%step===0){
            lineTested++;
            if(lineDistinct(q,rgb)&&!lineFringe(q,rgb))lineWitness++;
          }
        }
        const stroke=lineTested>=8&&lineWitness>=lineTested*.55;
        const supported=(!alphaShade&&(abrupt||stroke))||definiteAccent;
        // Credit actual positive source pixels, including the reliable
        // thin centreline. The reconstructor handles all other pixels.
        for(const q of members)if(confidence==='region'||(flags[q]&(LINE|ACCENT))&&!lineFringe(q,rgb)&&(confidence==='accent'||lineDistinct(q,rgb))){
          accepted.push(q);weight+=alpha(q)/255;if(supported)protectedSupport+=alpha(q)/255;if(flags[q]&CORE)corePixels++;
        }
        largestComponent=Math.max(largestComponent,tail);
        if(confidence==='region'||kind==='accent'&&confidence==='line')kind=confidence;
      }
      // Consume only the considered positive-evidence pixels. They are
      // left at -1 on rejection; no speculative colour is created.
      for(const p of seeds){
        if(phase==='core'&&!(flags[p]&CORE))continue;
        consume(p);
      }
      if(!accepted.length)continue;
      protectedCandidate ||= protectedSupport >= Math.max(4,weight*.4);
      if(candidates.length>=MAX_CANDIDATES){overflow=true;break;}
      const prior=candidates.findIndex(c=>colorDistance(c.rgb,rgb)<=8&&!(supportedExact(c.rgb)&&supportedExact(rgb)&&colorDistance(c.rgb,rgb)>=7));
      const i=prior>=0?prior:candidates.length;
      if(prior>=0){
        const c=candidates[i];c.weight+=weight;c.corePixels+=corePixels;c.largestComponent=Math.max(c.largestComponent,largestComponent);
        if(kind==='region'||c.kind==='accent'&&kind==='line')c.kind=kind;
        if(!c.protected&&protectedCandidate){c.protected=true;anchorCache.fill(-2);}
      }else {candidates.push({rgb,corePixels,largestComponent,weight,protected:protectedCandidate,kind});anchorCache.fill(-2);}
      stableWeight+=weight;
      for(const p of accepted){labels[p]=i;consume(p);}
    }
    if(overflow)break;
  }
  return {candidates,labels,visibleWeight,stableWeight,overflow};
}
