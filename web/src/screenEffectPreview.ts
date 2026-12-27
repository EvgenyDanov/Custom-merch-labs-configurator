import * as THREE from 'three';
import type { Layer, Project } from '../../shared/types';
import { layerApplication } from '../../shared/printApplications';
import { getScreenEffectVisual, type ScreenEffectSetting, type ScreenEffectVisual } from '../../shared/screenSettings';
import { layerExtent } from '../../shared/prints';

export type EffectCatalog = readonly Pick<ScreenEffectSetting,'id'|'visual'|'enabled'>[];
export type EffectRecipe = { surface: [number,number,number,number]; accent: [number,number,number,number]; tint?: {color:string; amount:number}; fluorescent?:number };
const NOTHING: EffectRecipe = {surface:[0,0,0,0],accent:[0,0,0,0]};
const unit=(n:number)=>Math.min(1,Math.max(0,Number.isFinite(n)?n:0));
const q=(n:number)=>Math.round(unit(n)*255);

/** Packed non-color data, intentionally independent of production colors or tariffs.
 * Surface = premultiplied roughness, metalness, print strength, foam; accent = relief,
 * emission, glitter, retroreflection. Zero everywhere outside the visible artwork. */
export function combinePrintEffects(visuals: readonly ScreenEffectVisual[]): EffectRecipe {
  const active=visuals.filter(v=>unit(v.intensity)>0);
  if(!active.length)return NOTHING;
  const strength=Math.max(...active.map(v=>unit(v.intensity)));
  const rough=Math.min(...active.map(v=>unit(v.roughness)));
  const max=(f:(v:ScreenEffectVisual)=>number)=>Math.max(0,...active.map(v=>unit(f(v))*unit(v.intensity)));
  const tint=active.filter(v=>v.color&&/^#[a-f\d]{6}$/i.test(v.color)).sort((a,b)=>b.intensity-a.intensity)[0];
  return {
    surface:[q(rough*strength),q(max(v=>v.kind==='foil'?1:v.kind==='metallic'?.83:v.kind==='glitter'?.48:0)),q(strength),q(max(v=>v.kind==='puff'?v.relief:0))],
    accent:[q(max(v=>v.relief)),q(max(v=>v.kind==='glow'?1:0)),q(max(v=>v.kind==='glitter'?1:0)),q(max(v=>v.kind==='reflective'?1:0))],
    ...(tint?{tint:{color:tint.color!,amount:unit(tint.intensity)}}:{}),
    ...(max(v=>v.kind==='fluorescent'?1:0)>0?{fluorescent:max(v=>v.kind==='fluorescent'?1:0)}:{})
  };
}
export function effectRecipeForLayer(layer:Layer,legacy:Pick<Project,'technique'|'screenPrinting'>,catalog:EffectCatalog):EffectRecipe {
  const application=layerApplication(legacy,layer);
  if(application.technique!=='screen')return NOTHING;
  return combinePrintEffects(application.effects.map(id=>getScreenEffectVisual(catalog.find(e=>e.id===id)??{id})));
}
export const hasPrintEffect=(recipe:EffectRecipe)=>recipe.surface[2]>0;

/** Source-over same alpha and layer order as the color painter. Ordinary prints erase
 * effect channels below them, while transparent holes preserve underlying effects. */
export function blendEffectMask(surface:Uint8Array,accent:Uint8Array,stride:number,mask:Uint8ClampedArray,w:number,h:number,x:number,y:number,recipe:EffectRecipe) {
  const values=recipe.surface, extras=recipe.accent;
  for(let row=0; row<h; row++)for(let col=0; col<w; col++){
    const a=mask[(row*w+col)*4+3];if(!a)continue;
    const i=((row+y)*stride+col+x)*4;
    if(a===255){surface.set(values,i);accent.set(extras,i);}
    else for(let j=0;j<4;j++){
      surface[i+j]=Math.round((values[j]*a+surface[i+j]*(255-a))/255);
      accent[i+j]=Math.round((extras[j]*a+accent[i+j]*(255-a))/255);
    }
  }
}

type PieceSize={width:number;height:number};
type Draw=(ctx:CanvasRenderingContext2D,layer:Layer)=>void;
function rasterBox(layer:Layer,piece:PieceSize,w:number,h:number) {
  // Legacy fonts can extend beyond the nominal box. Preserve their original draw path.
  if(layer.type==='text')return {x:0,y:0,w,h};
  const e=layerExtent(layer),sx=w/piece.width,sy=h/piece.height;
  const x=Math.max(0,Math.floor(e.x0*sx)-2), y=Math.max(0,Math.floor(e.y0*sy)-2);
  return {x,y,w:Math.max(0,Math.min(w,Math.ceil(e.x1*sx)+2)-x),h:Math.max(0,Math.min(h,Math.ceil(e.y1*sy)+2)-y)};
}

/** One reusable local canvas per Preview3D, never allocates one image per layer. */
export class EffectPainter {
  private scratch?:HTMLCanvasElement;
  private raster(layer:Layer,piece:PieceSize,w:number,h:number,draw:Draw,clip?:Path2D) {
    const box=rasterBox(layer,piece,w,h);
    if(!box.w||!box.h)return;
    const canvas=this.scratch??=document.createElement('canvas');
    if(canvas.width!==box.w)canvas.width=box.w;
    if(canvas.height!==box.h)canvas.height=box.h;
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
    ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,box.w,box.h);
    ctx.save();ctx.translate(-box.x,-box.y);ctx.scale(w/piece.width,h/piece.height);
    if(clip)ctx.clip(clip,'evenodd');
    draw(ctx,layer);ctx.restore();
    return {box,canvas,ctx};
  }
  tint(ctx:CanvasRenderingContext2D,layer:Layer,piece:PieceSize,w:number,h:number,draw:Draw,tint:NonNullable<EffectRecipe['tint']>) {
    const item=this.raster(layer,piece,w,h,draw);
    if(!item)return;
    const {box,canvas,ctx:local}=item;
    local.save();local.globalCompositeOperation='source-atop';local.globalAlpha=tint.amount;
    local.fillStyle=tint.color;local.fillRect(0,0,box.w,box.h);local.restore();
    // Same exact alpha, not original+another translucent copy (which would inflate alpha).
    ctx.drawImage(canvas,box.x*piece.width/w,box.y*piece.height/h,box.w*piece.width/w,box.h*piece.height/h);
  }
  mask(layer:Layer,piece:PieceSize,target:EffectMaps,draw:Draw,recipe:EffectRecipe,clip?:Path2D) {
    const item=this.raster(layer,piece,target.width,target.height,draw,clip);
    if(!item)return;
    const {box,ctx}=item;
    blendEffectMask(target.surface.image.data as Uint8Array,target.accent.image.data as Uint8Array,target.width,ctx.getImageData(0,0,box.w,box.h).data,box.w,box.h,box.x,box.y,recipe);
  }
  clear(){if(this.scratch)this.scratch.width=this.scratch.height=1;this.scratch=undefined;}
}

/** Bounded two-pass chamfer distance. Rounds a raised deposit inward (not an
 * expanding glow/filter). Fine details keep their original silhouettes and a
 * lower bump; broad areas get a softly rounded bevel. No source pixels change. */
export function roundReliefHeight(surface:Uint8Array,accent:Uint8Array,width:number,height:number,pixelsPerMm:number,dist:Uint16Array=new Uint16Array(width*height)) {
  const n=width*height,INF=0x3fff;
  for(let i=0;i<n;i++)dist[i]=accent[i*4]>1?INF:0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=y*width+x;let d=dist[i];if(!d)continue;
    if(x===0||y===0||x===width-1||y===height-1)d=Math.min(d,3);
    if(x)d=Math.min(d,dist[i-1]+3);
    if(y){d=Math.min(d,dist[i-width]+3);if(x)d=Math.min(d,dist[i-width-1]+4);if(x+1<width)d=Math.min(d,dist[i-width+1]+4);}
    dist[i]=d;
  }
  for(let y=height-1;y>=0;y--)for(let x=width-1;x>=0;x--){
    const i=y*width+x;let d=dist[i];if(!d)continue;
    if(x+1<width)d=Math.min(d,dist[i+1]+3);
    if(y+1<height){d=Math.min(d,dist[i+width]+3);if(x)d=Math.min(d,dist[i+width-1]+4);if(x+1<width)d=Math.min(d,dist[i+width+1]+4);}
    dist[i]=d;
    const a=i*4,foam=surface[a+3]/255;
    const radius=Math.max(1.0,pixelsPerMm*(foam>.03?7.5:3.0));
    const t=unit((d/3-.55)/radius);
    accent[a]=Math.round(accent[a]*t*t*(3-2*t));
  }
}

export class EffectMaps {
  readonly surface:THREE.DataTexture;
  readonly accent:THREE.DataTexture;
  readonly width:number;
  readonly height:number;
  hasRelief=false;
  hasRetro=false;
  private reliefDistance?:Uint16Array;
  constructor(piece:PieceSize,limit:number,mip:boolean){
    const k=limit/Math.max(piece.width,piece.height);
    this.width=Math.max(16,Math.round(piece.width*k));this.height=Math.max(16,Math.round(piece.height*k));
    const make=()=>{
      const t=new THREE.DataTexture(new Uint8Array(this.width*this.height*4),this.width,this.height,THREE.RGBAFormat,THREE.UnsignedByteType);
      t.flipY=false;t.colorSpace=THREE.NoColorSpace;
      t.minFilter=mip?THREE.LinearMipmapLinearFilter:THREE.LinearFilter;t.magFilter=THREE.LinearFilter;t.generateMipmaps=mip;
      t.needsUpdate=true;return t;
    };
    this.surface=make();this.accent=make();
  }
  draw(painter:EffectPainter,piece:PieceSize,layers:readonly {layer:Layer;recipe:EffectRecipe}[],draw:Draw,clip?:Path2D){
    (this.surface.image.data as Uint8Array).fill(0);(this.accent.image.data as Uint8Array).fill(0);
    const first=layers.findIndex(x=>hasPrintEffect(x.recipe));
    this.hasRelief=layers.some(x=>x.recipe.accent[0]>0);this.hasRetro=layers.some(x=>x.recipe.accent[3]>0);
    if(first>=0)for(let i=first;i<layers.length;i++)painter.mask(layers[i].layer,piece,this,draw,layers[i].recipe,clip);
    if(this.hasRelief){
      this.reliefDistance??=new Uint16Array(this.width*this.height);
      roundReliefHeight(this.surface.image.data as Uint8Array,this.accent.image.data as Uint8Array,this.width,this.height,Math.min(this.width/piece.width,this.height/piece.height),this.reliefDistance);
    }
    this.surface.needsUpdate=this.accent.needsUpdate=true;
  }
  dispose(){this.surface.dispose();this.accent.dispose();}
}

/** Extend the already allocated physical material; no overlay mesh or renderer.
 * Textures sample the same vMapUv as the artwork. Cloth retains the original material
 * arithmetic wherever effect strength is zero. No effect means unmodified shader. */
const shaderPars=`
uniform sampler2D cmlEffectSurface;
uniform sampler2D cmlEffectAccent;
uniform vec2 cmlEffectTexel;
uniform vec2 cmlEffectSize;
uniform bool cmlEffectRelief;
uniform bool cmlEffectDark;
float cmlRandom(vec2 p) { return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
float cmlHeight(vec2 p) {
  vec2 d=cmlEffectTexel*2.65;
  return texture2D(cmlEffectAccent,p).r*.4 + .15*(texture2D(cmlEffectAccent,p+vec2(d.x,0.)).r + texture2D(cmlEffectAccent,p-vec2(d.x,0.)).r + texture2D(cmlEffectAccent,p+vec2(0.,d.y)).r + texture2D(cmlEffectAccent,p-vec2(0.,d.y)).r);
}
vec3 cmlReliefNormal(vec3 pos,vec3 n,float h,float faceDir) {
  vec3 dx=dFdx(pos),dy=dFdy(pos);
  vec3 r1=cross(dy,n),r2=cross(n,dx);
  float det=dot(dx,r1)*faceDir;
  vec2 slope=vec2(dFdx(h),dFdy(h));
  if(abs(det)<1e-8)return n;
  return normalize(abs(det)*n-sign(det)*(slope.x*r1+slope.y*r2));
}
`;
const sampleEffects=`
vec4 cmlSurface=texture2D(cmlEffectSurface,vMapUv);
vec4 cmlAccent=texture2D(cmlEffectAccent,vMapUv);
float cmlStrength=cmlSurface.b;
vec2 cmlCell=floor(vMapUv*cmlEffectSize*1.35);
float cmlFlake=cmlRandom(cmlCell);
float cmlGlint=cmlAccent.b*smoothstep(.72,.93,cmlFlake);
roughnessFactor=clamp(roughnessFactor*(1.-cmlStrength)+cmlSurface.r,0.045,1.);
roughnessFactor=mix(roughnessFactor,.065,cmlGlint);
metalnessFactor=clamp(metalnessFactor*(1.-cmlStrength)+cmlSurface.g,0.,1.);
metalnessFactor=max(metalnessFactor,cmlGlint*.96);
`;
const normalEffects=`
// Coating smooths textile weave, while leaving large model folds intact.
normal=normalize(mix(normal,nonPerturbedNormal,cmlStrength*(.78-.38*cmlSurface.a)));
if(cmlEffectRelief){
  vec2 mm=vMapUv*cmlEffectSize;
  float foam=sin(mm.x*2.8+2.*sin(mm.y*1.7+sin(mm.x*.9)))*sin(mm.y*3.1+2.*sin(mm.x*1.3));
  float softHeight=cmlHeight(vMapUv);
  float height=(cmlAccent.r*.75+softHeight*.25)*.68+cmlSurface.a*foam*.012;
  // Inner contact shadow reads as a curved edge even at overview resolution.
  float foamEdge=cmlSurface.a*(1.-saturate(cmlAccent.r/max(cmlSurface.a,.001)));
  diffuseColor.rgb*=1.-.22*foamEdge-.14*saturate((cmlAccent.r-softHeight)*4.);
  vec3 raised=cmlReliefNormal(-vViewPosition,normal,height,faceDirection);
  normal=normalize(mix(normal,raised,smoothstep(0.,.20,cmlStrength)));
}
`;
const lightEffects=`
#ifdef USE_SPECULAR
float cmlPolish=cmlStrength*(.38+.62*(1.-roughnessFactor));
material.specularColor=mix(material.specularColor,vec3(.055),cmlPolish);
material.specularF90=mix(material.specularF90,1.,cmlPolish);
material.specularColorBlended=mix(material.specularColor,diffuseColor.rgb,metalnessFactor);
#endif
#ifdef USE_RETROREFLECTION
material.retroreflectivity=cmlAccent.a;
#endif
// Approximate photoluminescence/fluorescence, not a measured physical luminance.
totalEmissiveRadiance+=diffuseColor.rgb*cmlAccent.g*.85;
// Tiny stationary glitter flecks catch the light; no animated noise or extra frame loop.
float cmlAngle=saturate(dot(normal,normalize(vViewPosition)));
float cmlSparkle=pow(saturate(1.-abs(cmlAngle-cmlRandom(cmlCell+vec2(7.,13.)))*5.),5.);
if(!cmlEffectDark)totalEmissiveRadiance+=vec3(.42)*cmlGlint*cmlSparkle;
`;

export class EffectMaterial {
  private enabled=false;
  private previousCompile:THREE.Material['onBeforeCompile'];
  private previousKey:THREE.Material['customProgramCacheKey'];
  private previousRetro:number;
  private uniforms={cmlEffectSurface:{value:null as THREE.Texture|null},cmlEffectAccent:{value:null as THREE.Texture|null},cmlEffectTexel:{value:new THREE.Vector2()},cmlEffectSize:{value:new THREE.Vector2()},cmlEffectRelief:{value:false},cmlEffectDark:{value:false}};
  constructor(private mat:THREE.MeshPhysicalMaterial){
    this.previousCompile=mat.onBeforeCompile;this.previousKey=mat.customProgramCacheKey;this.previousRetro=mat.retroreflectivity;
  }
  apply(maps:EffectMaps,piece:PieceSize){
    const u=this.uniforms;u.cmlEffectSurface.value=maps.surface;u.cmlEffectAccent.value=maps.accent;
    u.cmlEffectTexel.value.set(1/maps.width,1/maps.height);u.cmlEffectSize.value.set(piece.width,piece.height);u.cmlEffectRelief.value=maps.hasRelief;
    if(!this.enabled){
      this.enabled=true;
      const old=this.previousCompile,key=this.previousKey.call(this.mat);
      this.mat.onBeforeCompile=(shader,renderer)=>{
        old.call(this.mat,shader,renderer);Object.assign(shader.uniforms,u);
        shader.fragmentShader=shader.fragmentShader
          .replace('#include <map_pars_fragment>','#include <map_pars_fragment>\n'+shaderPars)
          .replace('#include <metalnessmap_fragment>','#include <metalnessmap_fragment>\n'+sampleEffects)
          .replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\n'+normalEffects)
          .replace('#include <lights_physical_fragment>','#include <lights_physical_fragment>\n'+lightEffects);
      };
      this.mat.customProgramCacheKey=()=>key+'|cml-effects-v1';this.mat.needsUpdate=true;
    }
    this.mat.retroreflectivity=maps.hasRetro?1:this.previousRetro;
  }
  setDark(dark:boolean){this.uniforms.cmlEffectDark.value=dark;}
  dispose(){
    if(!this.enabled)return;
    this.enabled=false;
    this.mat.onBeforeCompile=this.previousCompile;this.mat.customProgramCacheKey=this.previousKey;this.mat.retroreflectivity=this.previousRetro;this.mat.needsUpdate=true;
    this.uniforms.cmlEffectSurface.value=this.uniforms.cmlEffectAccent.value=null;
  }
}
