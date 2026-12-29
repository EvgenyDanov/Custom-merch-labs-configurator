import {screenDeltaE2000,screenRgbToLab,screenSourceInks,type ScreenAnalysis,type ScreenInk} from './screenAnalysis';

type RGB=[number,number,number];
const rgb=(hex:string):RGB=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)) as RGB;
const lab=(i:ScreenInk)=>screenRgbToLab(rgb(i.sourceHex));
const pigment=(a:ScreenAnalysis)=>screenSourceInks(a.inks);
const difference=(a:ScreenInk,b:ScreenInk)=>screenDeltaE2000(lab(a),lab(b));
const chroma=(l:readonly number[])=>Math.hypot(l[1],l[2]);
/** A second sampling geometry can turn interpolation noise into different RGB values.
 * Agree on physical roles and matched underlying shades rather than Pantone names. */
export function screenSamplesAgree(a:ScreenAnalysis,b:ScreenAnalysis):boolean {
  if(a.status!=='ok'||b.status!=='ok'||a.inks.length!==b.inks.length||a.inks.length>12||
     a.inks.filter(x=>x.role==='underbase').length!==b.inks.filter(x=>x.role==='underbase').length)return false;
  const left=pigment(a),right=pigment(b);
  if(left.length!==right.length)return false;
  const options=left.map(l=>right.flatMap((r,i)=>{
    const roleMatch=!!l.tonalRole&&l.tonalRole===r.tonalRole;
    const d=difference(l,r);
    if(l.tonalRole&&r.tonalRole&&l.tonalRole!==r.tonalRole)return [];
    return d<=(roleMatch?15:6)?[i]:[];
  })).sort((x,y)=>x.length-y.length);
  // One-to-one matching (not an independent nearest match for each color)
  // prevents two independent accents from being silently represented as one.
  const owner=Array<number>(right.length).fill(-1);
  function augment(i:number,seen:Set<number>):boolean {
    for(const j of options[i]){
      if(seen.has(j))continue;seen.add(j);
      if(owner[j]<0||augment(owner[j],seen)){owner[j]=i;return true;}
    }
    return false;
  }
  return options.every((_,i)=>augment(i,new Set()));
}
function sameHue(l:readonly number[],r:readonly number[]) {
  const c1=chroma(l),c2=chroma(r);
  if(c1<14||c2<14)return false;
  const cosine=(l[1]*r[1]+l[2]*r[2])/(c1*c2);
  return cosine>=Math.cos(32*Math.PI/180);
}
/** Supplemental estimates are a fallback for sampling/tonal uncertainty, never
 * a reason to ignore a materially different source hue or an independent spot. */
/** An independently supported stable spot is a separate ink, even if it is
 * close in Lab to another flat swatch. Match each protected spot to its own
 * candidate; never let several real swatches reuse a single nearest anchor. */
export function screenProtectedSpotsFit(other:ScreenAnalysis,protectedSpots:readonly string[]):boolean {
  const q=pigment(other),spots=[...new Set(protectedSpots)];
  if(spots.length>q.length||spots.length>32)return false;
  const options=spots.map(hex=>q.flatMap((i,j)=>screenDeltaE2000(screenRgbToLab(rgb(hex)),lab(i))<=6?[j]:[])).sort((a,b)=>a.length-b.length);
  const owner=Array<number>(q.length).fill(-1);
  function augment(i:number,seen:Set<number>):boolean {
    for(const j of options[i]){
      if(seen.has(j))continue;seen.add(j);
      if(owner[j]<0||augment(owner[j],seen)){owner[j]=i;return true;}
    }
    return false;
  }
  return options.every((_,i)=>augment(i,new Set()));
}
export function screenRescueConsistent(primary:ScreenAnalysis,other:ScreenAnalysis,protectedSpots:readonly string[]=[]):boolean {
  if(primary.status!=='manual'||primary.resampleEligible!==true||other.status!=='ok')return false;
  const p=pigment(primary),q=pigment(other);
  if(!q.length||primary.inks.filter(x=>x.role==='underbase').length!==other.inks.filter(x=>x.role==='underbase').length)return false;
  if(!screenProtectedSpotsFit(other,protectedSpots))return false;
  return p.every(i=>{
    const a=lab(i);
    // Faint nearly neutral antialiasing can be explained by the base or
    // achromatic tonal form. Do not ignore a genuinely saturated color,
    // however tiny, if no compatible pigment family remains in the estimate.
    if(chroma(a)<18)return q.some(j=>chroma(lab(j))<18)||other.inks.some(j=>j.role==='underbase')||i.coverage<.1;
    return q.some(j=>difference(i,j)<=8||sameHue(a,lab(j)));
  });
}

/** A rounded-zero coverage by itself cannot erase even a tiny real ink.
 * But several such supplemental rows with neither a tonal role nor a
 * positively retained source spot do not establish a physical form count
 * when the independent regional reconstruction also failed. This veto
 * preserves every candidate as a reference and does not consult the press
 * limit, garment color, estimated price or matching Pantone names. */
export function hasUnsupportedLegacyTonalExtras(analysis:ScreenAnalysis,regionalAccepted:boolean):boolean {
  if(regionalAccepted||analysis.mode!=='tonal'||analysis.status==='empty'||analysis.formCountsUnconfirmed||!analysis.evidence)return false;
  const independent=new Set(analysis.evidence.independentSpots.map(c=>c.toLowerCase()));
  const unsupported=new Set<string>();
  for(const ink of analysis.inks){
    const hex=ink.sourceHex.toLowerCase();
    if(ink.role==='ink'&&ink.coverage===0&&!ink.tonalRole&&!independent.has(hex))unsupported.add(hex);
  }
  return unsupported.size>=2;
}
