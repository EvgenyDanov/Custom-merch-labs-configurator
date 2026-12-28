import {screenSourceInks,type ScreenAnalysis} from '../../shared/screenAnalysis';
import type {ScreenJob} from './screenQuote';

/** A bounded independent hypothesis for a small, axis-aligned original.
 * The alternate proxy must resolve every native source texel in both axes;
 * nearest-neighbor then cannot introduce interpolated RGBs. Do not apply to
 * text, overlapping layers, transformed/clipped low-resolution surrogates,
 * or photographic/continuous-tone uncertainty. */
export function canTryExactSourceSampling(job:Pick<ScreenJob,'project'>,width:number,height:number,analysis:ScreenAnalysis):boolean {
  if(analysis.status!=='manual'||!analysis.formCountsUnconfirmed||analysis.continuousToneUnconfirmed||
    !analysis.reviewCodes?.length||analysis.reviewCodes.some(c=>c!=='complex')||
    (analysis.evidence?.modeledCoverage??0)<98.5||job.project.layers.length!==1)return false;
  const layer=job.project.layers[0];
  if(layer.type!=='image'||!layer.visible||!layer.srcWidthPx||!layer.srcHeightPx||!Number.isFinite(layer.rotation)||layer.rotation%90!==0)return false;
  // Deliberately conservative for anisotropic stretch and 90/270 rotations.
  const side=Math.max(layer.srcWidthPx,layer.srcHeightPx);
  return side<=Math.min(width,height)&&side<=512;
}

/** Accept only an exact small source palette, not a histogram estimate, and
 * corroborate it against every original source reference. This is a second
 * actual composition render, not a count reduction or a press-limit shortcut. */
export function exactSourceSamplingProof(primary:ScreenAnalysis,other:ScreenAnalysis,rgba:Uint8Array|Uint8ClampedArray):boolean {
  if(primary.status!=='manual'||!primary.formCountsUnconfirmed||primary.continuousToneUnconfirmed||other.status!=='ok'||other.formCountsUnconfirmed)return false;
  const exact=new Set<string>();
  for(let i=0;i<rgba.length;i+=4){if(!rgba[i+3])continue;
    exact.add('#'+[rgba[i],rgba[i+1],rgba[i+2]].map(c=>c.toString(16).padStart(2,'0')).join(''));
    if(exact.size>32)return false;
  }
  const a=screenSourceInks(primary.inks),b=screenSourceInks(other.inks),base=(p:ScreenAnalysis)=>p.inks.filter(x=>x.role==='underbase').length;
  if(!exact.size||exact.size!==b.length||a.length!==b.length||base(primary)!==base(other))return false;
  const wanted=new Set(b.map(i=>i.sourceHex));
  return wanted.size===exact.size&&[...exact].every(c=>wanted.has(c))&&a.every(i=>wanted.has(i.sourceHex))&&
    new Set(a.map(i=>i.sourceHex)).size===wanted.size&&
    (primary.evidence?.independentSpots??[]).every(c=>wanted.has(c));
}
