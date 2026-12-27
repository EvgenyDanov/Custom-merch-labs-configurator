/**
 * Display-only daylight-fluorescent ink approximation.
 *
 * Fluorescent pigments absorb incident light and emit part of it in visible
 * wavelengths; the apparent color can lie beyond the sRGB output gamut.
 * We keep the original hue, bring chromatic areas, including dark and muted colors, toward bright display
 * gamut; leave achromatic pixels and near-black detail alone, and separately represent
 * incident-light-driven fluorescence. These values are generated from RGB
 * mathematics, not Pantone measurements or a production ink formulation.
 */
const unit=(n:number)=>Math.min(1,Math.max(0,Number.isFinite(n)?n:0));
const smooth=(a:number,b:number,x:number)=>{const t=unit((x-a)/(b-a));return t*t*(3-2*t);};

/** Input channels are unpremultiplied sRGB bytes. Subtle compression noise in
 * achromatic pixels and near-black artwork do not become fluorescent. */
function weightFromExtrema(peak:number,floor:number,strength:number):number {
  const high=peak/255,low=floor/255,chroma=high-low;
  // The previous gates required bright, highly saturated RGB. That left
  // dark forest greens, deep blues, and subdued chromatic artwork virtually
  // unchanged. Separate certainty that a hue is present from its luminance:
  // a clear hue may be dark, and a light hue may have modest saturation.
  // ≤6 levels of RGB variation are protected as achromatic noise; the
  // tiny near-black toe preserves true dark linework and compression noise.
  if(chroma<=.025||high<=.085)return 0;
  const saturation=chroma/high;
  const chromaticConfidence=smooth(.025,.075,chroma)*smooth(.035,.14,saturation);
  // Strong chromatic shadows receive the same treatment sooner than weak
  // near-gray shadows. Never apply an abrupt on/off threshold to the ramp.
  const darkEnd=.19-.035*smooth(.20,.75,saturation);
  return strength*chromaticConfidence*smooth(.085,darkEnd,high);
}
export function fluorescentWeight(r:number,g:number,b:number,strength=1):number {
  return weightFromExtrema(Math.max(r,g,b),Math.min(r,g,b),unit(strength));
}

/** Preserve channel ordering and the exact relative position of the middle
 * channel (hue). Lift vivid colors toward the bright sRGB boundary, preserving
 * tonal detail. The most blue-dominant hues get a slightly less saturated,
 * higher luminance approximation rather than being turned into cyan. */
function enhance(data:Uint8Array|Uint8ClampedArray,index:number,strength:number) {
  const r=data[index],g=data[index+1],b=data[index+2];
  const high=Math.max(r,g,b),low=Math.min(r,g,b),chroma=high-low;
  const weight=weightFromExtrema(high,low,strength);
  if(!weight)return;
  const blueDominance=smooth(0,.85,(b-Math.max(r,g))/chroma);
  // Keep a nonzero tonal slope even at full intensity.
  const targetHigh=168+.34*high;
  const targetLow=targetHigh*(.025+.15*blueDominance);
  // Affine transform for a pixel's RGB: preserves hue, not a palette lookup.
  const nextHigh=high+(targetHigh-high)*weight;
  const nextLow=low+(targetLow-low)*weight;
  const k=(nextHigh-nextLow)/chroma;
  data[index]=Math.round(nextLow+(r-low)*k);
  data[index+1]=Math.round(nextLow+(g-low)*k);
  data[index+2]=Math.round(nextLow+(b-low)*k);
}
/** Allocation-free selective preview pass. Call only for visible pixels. */
export function enhanceFluorescentPixel(data:Uint8Array|Uint8ClampedArray,index:number,strength:number):void {
  enhance(data,index,unit(strength));
}
export function fluorescentRgb(rgb:readonly [number,number,number],strength=1):[number,number,number] {
  const bytes=new Uint8ClampedArray(rgb);
  enhance(bytes,0,unit(strength));
  return [bytes[0],bytes[1],bytes[2]];
}
/** Mutates only a private preview raster; source uploads and alpha are untouched. */
export function enhanceFluorescentRaster(rgba:Uint8Array|Uint8ClampedArray,strength:number):void {
  const amount=unit(strength);
  if(!amount)return;
  for(let i=0;i+3<rgba.length;i+=4)if(rgba[i+3]!==0)enhance(rgba,i,amount);
}
