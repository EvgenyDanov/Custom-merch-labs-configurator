/** Digital quality comparison of possible neutral-tone screen recipes.
 * Without ink/substrate measurements, neither the estimated area densities
 * nor the preferred recipe certify a number of physical forms. In particular
 * an observed gray shade does not prove that the designer used a gray ink. */
export interface ScreenTonalQualityOptions {
  fabricHex:string;
  technology:'plastisol'|'water'|'discharge';
  currentInks?:readonly {role:'ink'|'underbase';sourceHex:string}[];
}
export interface ScreenTonalQualityAnchor {
  gray:number;sourceHex:string;role:'ink'|'underbase';existing:boolean;
  /** A source neighborhood supports this gray reference, not an independent ink. */
  sourceSamples:number;sourceTiles:number;independentPhysicalInkProved:false;
  /** Assigned digital area in the illustrative central mixing solution, not film density. */
  illustrativeAreaShare:number;illustrativeUseTiles:number;
}
export interface ScreenTonalQualityCandidate {
  anchors:ScreenTonalQualityAnchor[];formCount:number;
  /** Mean encoded-gray error in the digital area-mixing approximation (0..255). */
  reconstructionError:number;
  /** Fraction of source weight with nonzero sparse dots or near-solid holes. */
  unstableDotBurden:number;
  /** Mean detail-weighted expected gray error if extreme dots/holes fail. */
  unstableImportantToneBurden:number;
  /** Illustrative quality/form tradeoff, not a quoted price. */
  score:number;
  /** Digital area left to the known fabric endpoint; not a knockout mask. */
  illustrativeFabricShare:number;
  scenarioWins:number;
  improvingTiles:number;
}
export interface ScreenTonalQualityEvidence {
  neutralCoverage:number;opaqueCoverage:number;toneBands:number;graySpan:number;
  textureCoverage:number;texturedTiles:number;significantTiles:number;
  coarseStructureCoverage:number;coarseToFineVariation:number;
  /** RGB diversity is assessed before alpha compositing. */
  rawPigmentBands:number;
}
export interface ScreenTonalQualityResult {
  status:'not-applicable'|'ambiguous'|'quality-preferred';
  phenotype:'flat-or-alpha'|'broad-neutral-tone'|'unsupported';
  evidence:ScreenTonalQualityEvidence;
  current?:ScreenTonalQualityCandidate;preferred?:ScreenTonalQualityCandidate;
  candidates:ScreenTonalQualityCandidate[];
  scenarioCount:number;robustGain:number;
  physicalInkCountCertified:false;
}
const MAX_PIXELS=1_048_576,HEX=/^#[0-9a-f]{6}$/i;
const clamp=(x:number)=>Math.max(0,Math.min(1,x));
const grayHex=(g:number)=>'#'+Math.round(g).toString(16).padStart(2,'0').repeat(3);
const linear=(x:number)=>{const s=x/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;};
const encode=(x:number)=>255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055);
const rgb=(s:string)=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16));
const gray=(c:readonly number[])=>Math.round(.2126*c[0]+.7152*c[1]+.0722*c[2]);
const chroma=(c:readonly number[])=>Math.max(...c)-Math.min(...c);
const sum=(a:ArrayLike<number>)=>{let s=0;for(let i=0;i<a.length;i++)s+=a[i];return s;};
const q=(hist:ArrayLike<number>,p:number)=>{const target=sum(hist)*p;let s=0;for(let i=0;i<hist.length;i++){s+=hist[i];if(s>=target&&hist[i])return i;}return hist.length-1;};
const round=(x:number)=>Math.round(x*1000)/1000;
const zeroEvidence=():ScreenTonalQualityEvidence=>({neutralCoverage:0,opaqueCoverage:0,toneBands:0,graySpan:0,textureCoverage:0,texturedTiles:0,significantTiles:0,coarseStructureCoverage:0,coarseToFineVariation:0,rawPigmentBands:0});
function noResult(phenotype:ScreenTonalQualityResult['phenotype'],evidence=zeroEvidence()):ScreenTonalQualityResult{return {status:'not-applicable',phenotype,evidence,candidates:[],scenarioCount:0,robustGain:0,physicalInkCountCertified:false};}
interface Samples {plain:Float64Array;important:Float64Array;tiles:Float64Array[];plainTiles:Float64Array[];evidence:ScreenTonalQualityEvidence;eligible:boolean;phenotype:ScreenTonalQualityResult['phenotype']}
function inspect(data:Uint8Array|Uint8ClampedArray,w:number,h:number):Samples {
  const n=w*h,plain=new Float64Array(256),important=new Float64Array(256),tiles=Array.from({length:16},()=>new Float64Array(256)),plainTiles=Array.from({length:16},()=>new Float64Array(256));
  const grayAt=new Uint8Array(n), neutral=new Uint8Array(n),opaque=new Uint8Array(n),raw=new Float64Array(256);
  let visible=0,neutralMass=0,opaqueMass=0;
  for(let p=0;p<n;p++){
    const i=p*4,a=data[i+3]/255;if(a<.03)continue;
    visible+=a;const c=[data[i],data[i+1],data[i+2]],g=gray(c);grayAt[p]=g;raw[g]+=a;
    if(chroma(c)>8)continue;neutral[p]=1;neutralMass+=a;
    if(a>=.94){opaque[p]=1;opaqueMass+=a;}
  }
  const textureTotals=new Uint32Array(16),tileTotals=new Uint32Array(16);
  let tex=0,coarse=0,coarseEnergy=0,fineEnergy=0;
  // Two normalized spatial scales distinguish patterned one-ink dither or
  // simple gradients from actual persistent tone structure. Box-filtered
  // measurements are intentionally source-only and bounded O(pixel count).
  const stride=w+1,integral=new Float64Array((w+1)*(h+1)),valid=new Uint32Array(integral.length);
  for(let y=0;y<h;y++){let ink=0,count=0;for(let x=0;x<w;x++){const p=y*w+x,j=(y+1)*stride+x+1;if(opaque[p]){ink+=grayAt[p];count++;}integral[j]=integral[j-stride]+ink;valid[j]=valid[j-stride]+count;}}
  const scale=Math.max(.5,Math.max(w,h)/256),r1=Math.max(1,Math.round(scale)),r2=Math.max(r1+1,Math.round(2.5*scale)),r3=Math.max(r2+1,Math.round(6*scale));
  const avg=(x:number,y:number,r:number)=>{const a=(y-r)*stride+x-r,b=(y-r)*stride+x+r+1,c=(y+r+1)*stride+x-r,d=(y+r+1)*stride+x+r+1;const n=valid[d]-valid[b]-valid[c]+valid[a];return n>=(2*r+1)**2*.95?(integral[d]-integral[b]-integral[c]+integral[a])/n:NaN;};
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const p=y*w+x;if(!opaque[p])continue;
    const g=grayAt[p],tile=Math.min(3,Math.floor(y*4/h))*4+Math.min(3,Math.floor(x*4/w));
    let structured=false;
    // Reject antialiasing and broad mathematically smooth ramps. A local
    // field needs several actually observed tones with curvature, not only
    // a pair of endpoints at a sharp text edge. Restrict to opaque interiors.
    if(x>=2&&x<w-2&&y>=2&&y<h-2){
      const offsets=[-1,1,-w,w,-w-1,-w+1,w-1,w+1,-2,2,-2*w,2*w];
      if(offsets.every(o=>opaque[p+o])){
        const neighbors=offsets.map(o=>grayAt[p+o]);const lo=Math.min(g,...neighbors),hi=Math.max(g,...neighbors);
        const distinct=new Set(neighbors.map(v=>v>>2));distinct.add(g>>2);
        const curvature=Math.abs(grayAt[p-1]+grayAt[p+1]-2*g)+Math.abs(grayAt[p-w]+grayAt[p+w]-2*g);
        const abrupt=neighbors.filter(v=>Math.abs(v-g)>48).length;
        structured=hi-lo>=15&&distinct.size>=4&&curvature>=9&&abrupt<=2;
      }
    }
    if(x>=r3&&x<w-r3&&y>=r3&&y<h-r3){
      const a=avg(x,y,r1),b=avg(x,y,r2),c=avg(x,y,r3);
      if(Number.isFinite(a+b+c)){const fine=Math.abs(g-a),broad=Math.abs(b-c);fineEnergy+=fine;coarseEnergy+=broad;if(broad>=5.5)coarse++;}
    }
    const weight=structured?3:1;
    plain[g]++;important[g]+=weight;plainTiles[tile][g]++;tiles[tile][g]+=weight;tileTotals[tile]++;
    if(structured){tex++;textureTotals[tile]++;}
  }
  const mass=sum(plain),band=new Float64Array(16),rawBand=new Float64Array(16);
  for(let i=0;i<256;i++){band[i>>4]+=plain[i];rawBand[i>>4]+=raw[i];}
  const toneBands=band.filter(v=>v>=Math.max(3,mass*.004)).length,rawPigmentBands=rawBand.filter(v=>v>=Math.max(3,visible*.004)).length;
  const significantTiles=Array.from(tileTotals).filter(v=>v>=Math.max(36,mass*.015)).length;
  const texturedTiles=Array.from(tileTotals).filter((v,i)=>v>=Math.max(36,mass*.015)&&textureTotals[i]>=Math.max(9,v*.07)).length;
  const evidence={neutralCoverage:round(neutralMass/Math.max(1,visible)),opaqueCoverage:round(opaqueMass/Math.max(1,visible)),toneBands,graySpan:q(plain,.95)-q(plain,.05),textureCoverage:round(tex/Math.max(1,mass)),texturedTiles,significantTiles,coarseStructureCoverage:round(coarse/Math.max(1,mass)),coarseToFineVariation:round(coarseEnergy/Math.max(1,fineEnergy)),rawPigmentBands};
  const phenotype:Samples['phenotype']=neutralMass/Math.max(1,visible)<.995?'unsupported':'flat-or-alpha';
  const eligible=phenotype!=='unsupported'&&mass>=1024&&opaqueMass>=visible*.90&&rawPigmentBands>=9&&toneBands>=10&&evidence.graySpan>=90&&tex>=mass*.12&&coarse>=mass*.10&&coarseEnergy>=fineEnergy*.45&&texturedTiles>=4&&texturedTiles>=significantTiles*.35;
  return {plain,important,tiles,plainTiles,evidence,eligible,phenotype:eligible?'broad-neutral-tone':phenotype};
}
interface Scenario {gain:number;tail:number;screenCost:number}
// Deliberately compare several illustrative press assumptions rather than
// choosing a single density cutoff or pretending these are calibrated values.
const SCENARIOS:Scenario[]=[
  {gain:1,tail:.07,screenCost:.35},{gain:1,tail:.10,screenCost:.50},{gain:1,tail:.14,screenCost:.80},
  {gain:1.25,tail:.07,screenCost:.35},{gain:1.25,tail:.10,screenCost:.50},{gain:1.25,tail:.14,screenCost:.80},
];
const BASELINE=SCENARIOS[1];
interface ToneMetric {reconstruction:number;dot:number;burden:number;mix:[number,number,number]}
/** Local area-mixing hypothesis: a gray target may use an opaque endpoint
 * or an area mixture of two endpoint colors. At low/near-solid coverage,
 * losing the sparse dot or hole moves the encoded tone to an endpoint.
 * Estimate the harm, not merely how many extra density values exist. */
function metricTable(levels:number[],s:Scenario):ToneMetric[] {
  const values=levels.map(linear);
  return Array.from({length:256},(_,g)=>{
    const target=linear(g);let best:ToneMetric|undefined,bestLoss=Infinity;
    for(let i=0;i<levels.length;i++){
      const reconstruction=Math.abs(g-levels[i]);
      if(reconstruction<bestLoss){best={reconstruction,dot:0,burden:0,mix:[levels[i],levels[i],0]};bestLoss=reconstruction;}
      for(let j=i+1;j<levels.length;j++){
        const den=values[j]-values[i];if(den<1e-8||target<values[i]||target>values[j])continue;
        const a=clamp((target-values[i])/den),near=a<=.5?values[i]:values[j];
        // Area mixing is in linear reflectance. An illustrative nominal
        // dot-gain curve maps effective area to nominal raster density.
        // Unknown print order: evaluate the less stable of both orientations.
        const nominalHigh=1-(1-a)**(1/s.gain),nominalLow=1-a**(1/s.gain);
        const tail=Math.min(nominalHigh,1-nominalHigh,nominalLow,1-nominalLow);
        const unstable=tail>1e-6&&tail<s.tail;
        // Tail failure is unknown; linearly decreasing risk between zero
        // and the assumed stable density is only a sensitivity model.
        const burden=unstable?Math.abs(g-encode(near))*(1-tail/s.tail):0;
        const candidate:ToneMetric={reconstruction:0,dot:unstable?1:0,burden,mix:[levels[i],levels[j],a]};
        if(burden<bestLoss||burden===bestLoss&&candidate.dot<(best?.dot??1)){best=candidate;bestLoss=burden;}
      }
    }
    return best??{reconstruction:255,dot:1,burden:255,mix:[levels[0],levels[0],0]};
  });
}
function metrics(table:readonly ToneMetric[],plain:ArrayLike<number>,important:ArrayLike<number>){
  let reconstruction=0,dot=0,burden=0,error=0;const p=Math.max(1,sum(plain)),m=Math.max(1,sum(important));
  for(let i=0;i<256;i++){reconstruction+=table[i].reconstruction*plain[i];dot+=table[i].dot*plain[i];burden+=table[i].burden*important[i];error+=table[i].reconstruction*important[i];}
  return {reconstruction:reconstruction/p,dot:dot/p,burden:burden/m,loss:(error+burden)/m};
}
function anchor(g:number,role:ScreenTonalQualityAnchor['role'],existing:boolean,source:Samples,sourceHex=grayHex(g)):ScreenTonalQualityAnchor {
  let samples=0;const support=source.plainTiles.map(h=>{let n=0;for(let i=Math.max(0,g-4);i<=Math.min(255,g+4);i++)n+=h[i];samples+=n;return n;});
  return {gray:g,sourceHex,role,existing,sourceSamples:samples,sourceTiles:support.filter(n=>n>=8).length,independentPhysicalInkProved:false,illustrativeAreaShare:0,illustrativeUseTiles:0};
}
/** Digital endpoint contributions, not production coverage. A level equal
 * to cloth is credited to fabric first; ink vs cloth at that same reflectance
 * is not identifiable from RGB. */
function areaAt(table:readonly ToneMetric[],hist:ArrayLike<number>,level:number){
  let mass=0;for(let i=0;i<256;i++){const [lo,hi,a]=table[i].mix;if(lo===level)mass+=hist[i]*(1-a);if(hi===level)mass+=hist[i]*a;}return mass;
}
/** Independent of machine form limit. Search only a bounded set of observed
 * source gray references, never insert arbitrary named gray inks. Existing
 * forms are not removed by the quality comparison (their roles may be real). */
export function assessScreenTonalQuality(data:Uint8Array|Uint8ClampedArray,w:number,h:number,o:ScreenTonalQualityOptions):ScreenTonalQualityResult {
  if(!(data instanceof Uint8Array||data instanceof Uint8ClampedArray)||!Number.isInteger(w)||!Number.isInteger(h)||w<12||h<12||w*h>MAX_PIXELS||data.length!==w*h*4||!o||!HEX.test(o.fabricHex)||!['plastisol','water','discharge'].includes(o.technology))return noResult('unsupported');
  const f=rgb(o.fabricHex);if(chroma(f)>8)return noResult('unsupported');
  const source=inspect(data,w,h);if(Math.max(w,h)<128||Math.min(w,h)<64||!source.eligible)return noResult(source.phenotype,source.evidence);
  const fabric=gray(f),current:ScreenTonalQualityAnchor[]=[];
  if(o.currentInks){
    if(!o.currentInks.length||o.currentInks.length>6||o.currentInks.some(i=>!HEX.test(i.sourceHex)||chroma(rgb(i.sourceHex))>8))return noResult('unsupported',source.evidence);
    for(const i of o.currentInks)current.push(anchor(gray(rgb(i.sourceHex)),i.role,true,source,i.sourceHex.toLowerCase()));
    if(new Set(current.map(i=>i.gray)).size!==current.length)return noResult('unsupported',source.evidence);
  }else{
    if(o.technology==='plastisol'&&fabric<248)current.push(anchor(255,'underbase',true,source));
    const lo=q(source.plain,.01),hi=q(source.plain,.99);
    if(lo<Math.min(fabric,...current.map(x=>x.gray))-12)current.push(anchor(lo,'ink',true,source));
    if(hi>Math.max(fabric,...current.map(x=>x.gray))+12)current.push(anchor(hi,'ink',true,source));
    if(!current.length){const g=fabric>=128?lo:hi;current.push(anchor(g,'ink',true,source));}
  }
  const mass=sum(source.plain),pool:ScreenTonalQualityAnchor[]=[];
  // Quantiles provide a reproducible bounded search; every candidate must
  // have real nearby opaque source support in several spatial tiles.
  for(const p of [.05,.15,.25,.35,.45,.55,.65,.75,.85,.95]){
    const g=q(source.important,p);if([fabric,...current.map(x=>x.gray),...pool.map(x=>x.gray)].some(v=>Math.abs(v-g)<13))continue;
    const a=anchor(g,'ink',false,source);if(a.sourceSamples>=Math.max(24,mass*.008)&&a.sourceTiles>=2)pool.push(a);
  }
  const sets:ScreenTonalQualityAnchor[][]=[current];
  for(let i=0;i<pool.length;i++){sets.push([...current,pool[i]]);for(let j=i+1;j<pool.length;j++)if(Math.abs(pool[i].gray-pool[j].gray)>=18){sets.push([...current,pool[i],pool[j]]);}}
  const evaluated=sets.map(anchors=>{
    const levels=[...new Set([fabric,...anchors.map(a=>a.gray)])].sort((a,b)=>a-b);
    const scenarios=SCENARIOS.map(s=>{const table=metricTable(levels,s),global=metrics(table,source.plain,source.important);return {global,score:global.loss+s.screenCost*(anchors.length-current.length),table};});
    const b=scenarios[1];
    const shown=anchors.map(a=>({...a,illustrativeAreaShare:a.gray===fabric?0:round(areaAt(b.table,source.plain,a.gray)/mass),
      illustrativeUseTiles:a.gray===fabric?0:source.plainTiles.filter(t=>{const n=sum(t);return n>=Math.max(36,mass*.015)&&areaAt(b.table,t,a.gray)>=Math.max(8,n*.01);}).length}));
    const used=shown.filter(a=>!a.existing).every(a=>a.illustrativeAreaShare>=.005&&a.illustrativeUseTiles>=2&&scenarios.every(s=>areaAt(s.table,source.plain,a.gray)>=mass*.003));
    const out:ScreenTonalQualityCandidate={anchors:shown,formCount:anchors.length,reconstructionError:round(b.global.reconstruction),unstableDotBurden:round(b.global.dot),unstableImportantToneBurden:round(b.global.burden),score:round(b.score),illustrativeFabricShare:round(areaAt(b.table,source.plain,fabric)/mass),scenarioWins:0,improvingTiles:0};
    return {out,scenarios,used};
  });
  const baseline=evaluated[0],base=baseline.out;
  const admissible=evaluated.filter(e=>e.used);
  for(let i=0;i<SCENARIOS.length;i++){
    const best=admissible.reduce((a,b)=>b.scenarios[i].score<a.scenarios[i].score-1e-6?b:a);
    best.out.scenarioWins++;
  }
  for(const e of evaluated.slice(1)){
    // Spatial sensitivity: candidate levels fixed, no per-tile retuning.
    // This is a within-image stress test, not independent-job validation.
    for(let j=0;j<source.tiles.length;j++){
      if(sum(source.plainTiles[j])<Math.max(36,mass*.015))continue;
      const old=metrics(baseline.scenarios[1].table,source.plainTiles[j],source.tiles[j]);
      const next=metrics(e.scenarios[1].table,source.plainTiles[j],source.tiles[j]);
      if(old.loss-next.loss>BASELINE.screenCost*(e.out.formCount-base.formCount)+.05)e.out.improvingTiles++;
    }
  }
  admissible.sort((a,b)=>a.scenarios[1].score-b.scenarios[1].score||a.out.formCount-b.out.formCount);
  const best=admissible[0],gain=Math.min(...best.scenarios.map((s,i)=>baseline.scenarios[i].score-s.score));
  // A positive provisional quality recommendation needs beneficial cost/error
  // in *every* illustrative assumption, not just one hand-picked threshold.
  // The chosen form count must additionally win most scenario comparisons.
  const countWins=admissible.filter(e=>e.out.formCount===best.out.formCount).reduce((s,e)=>s+e.out.scenarioWins,0);
  const preferred=best.out.formCount>base.formCount&&gain>.12&&countWins>=4&&best.out.improvingTiles>=Math.max(3,Math.ceil(source.evidence.significantTiles*.35));
  return {status:preferred?'quality-preferred':'ambiguous',phenotype:source.phenotype,evidence:source.evidence,current:base,preferred:best.out,candidates:admissible.map(e=>e.out),scenarioCount:SCENARIOS.length,robustGain:round(gain),physicalInkCountCertified:false};
}
