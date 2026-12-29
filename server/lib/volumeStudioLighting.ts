/** Bounded material-based studio approximation for CPU previews of volume products.
 * The two elongated softboxes are reflected by smooth surfaces rather than
 * painted into textures; source designs/colours and manufacturing files stay intact.
 */
export interface StudioFinish { width:number; gloss:number; metalness:number }
const unit=(v:unknown,fallback:number)=>typeof v==='number'&&Number.isFinite(v)?Math.max(0,Math.min(1,v)):fallback;
const fourth=(v:number)=>{const a=v*v;return a*a;};

export function studioFinish(roughness:unknown,metalness:unknown,coat:unknown,coatRoughness:unknown,specular:unknown):StudioFinish {
  const r=unit(roughness,1),m=unit(metalness,0),c=unit(coat,0),cr=unit(coatRoughness,0),s=unit(specular,1);
  return {width:.075+.22*(c>0?Math.min(r,cr+.12):r),
    gloss:Math.min(.33,.25*(1-r)*(1-r)*s+.17*c*(1-cr)+.15*m*(1-r)),metalness:m};
}

/** Reuse the same output vector in the tight rasterizer loop. */
export function studioLight(out:Float64Array,x:number,y:number,z:number,finish:StudioFinish){
  const n=Math.sqrt(x*x+y*y+z*z);
  if(!(n>1e-9)||!Number.isFinite(n)){x=0;y=0;z=1;}else{x/=n;y/=n;z/=n;}
  const key=Math.max(0,-.48*x+.62*y+.62*z),fill=Math.max(0,.68*x+.20*y+.705*z);
  const diffuse=Math.min(.98,.725+.20*key+.11*fill+.075*Math.max(0,z)+.055*Math.max(0,y));
  // Elongated, soft-edged (not razor-thin) panel reflected around the left
  // half-vector. A weaker strip on the other side defines the curved silhouette.
  const vertical=1/(1+fourth((y+.015)/.48));
  const facing=Math.max(0,Math.min(1,z*2.7));
  const highlight=finish.gloss*facing*vertical*(1/(1+fourth((x+.48)/finish.width))
    +.44/(1+fourth((x-.59)/(finish.width*.72))));
  out[0]=diffuse;out[1]=Math.min(.34,highlight);
}

/** Fine coated microflakes, only on opted-in volume meshes. Hash a fragment
 * with a stable seed rather than sampling randomness: reopening a snapshot
 * gives identical previews and the per-fragment work has a fixed bound.
 * Dark artwork gets weaker, mostly tonal reflections so ink remains legible.
 * This changes the final shaded preview only, never its source texture. */
export function studioGlitter(data:Uint8ClampedArray,offset:number,fragment:number,seed:number,
  color:readonly number[],diffuse:number,gloss:number){
  let bits=Math.imul(fragment^seed,0x45d9f3b);
  bits=Math.imul(bits^(bits>>>16),0x45d9f3b);
  bits=(bits^(bits>>>16))>>>0;
  const grain=(bits&255)/255,flake=((bits>>>8)&255)/255,facet=((bits>>>16)&255)/255;
  const lum=(data[offset]*.2126+data[offset+1]*.7152+data[offset+2]*.0722)/255;
  // Dense muted grain plus a sparse bright glint. Use the actual studio
  // lighting so the flecks fade in the shadows of the finished render.
  const body=.92+.13*grain;
  const sparkle=(flake<.085?.50+.30*facet:flake<.37?.09+.18*facet:0)*(.63+.27*diffuse+.25*gloss)
    *(.26+.74*lum);
  for(let ch=0;ch<3;ch++){
    const shaded=data[offset+ch]*body;
    const glint=255*.80+color[ch]*.20;
    data[offset+ch]=shaded+(glint-shaded)*sparkle;
  }
}
