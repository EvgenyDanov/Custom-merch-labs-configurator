import * as THREE from 'three';

/** Small real-world volumes still need enough texels for the whole curved wrap.
 * Budget independent of millimetres and imported mesh count; apparel retains
 * its existing mm-based texture allocation. */
export function volumeTextureSize(width:number,height:number,zones:number,maxTextureSize:number,full:boolean) {
  const count=Math.max(1,zones);
  const limit=Math.max(1,Math.min(full?2048:384,maxTextureSize));
  const pixels=(full?4*1024*1024:320_000)/count;
  const scale=Math.min(limit/Math.max(width,height),Math.sqrt(pixels/(width*height)));
  return {width:Math.max(1,Math.min(limit,Math.floor(width*scale))),height:Math.max(1,Math.min(limit,Math.floor(height*scale)))};
}

// One stationary 3D noise field for all meshes. World coordinates here are
// the normalized model coordinates (orbit controls only move the camera).
// Different UV islands, rotations and seam vertices share exactly the same field.
export const HEAT_MASK_GLSL = `
uniform float cmlHeatProgress;
uniform vec3 cmlHeatCold;
uniform float cmlHeatMinY;
uniform float cmlHeatHeight;
varying vec3 cmlHeatPosition;
float cmlHeatHash(vec3 cell) {
  vec3 p = fract(cell * .1031);
  p += dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
float cmlHeatNoise(vec3 p) {
  vec3 i=floor(p), f=fract(p);
  f=f*f*f*(f*(f*6.0-15.0)+10.0);
  float a=mix(cmlHeatHash(i),cmlHeatHash(i+vec3(1.,0.,0.)),f.x);
  float b=mix(cmlHeatHash(i+vec3(0.,1.,0.)),cmlHeatHash(i+vec3(1.,1.,0.)),f.x);
  float c=mix(cmlHeatHash(i+vec3(0.,0.,1.)),cmlHeatHash(i+vec3(1.,0.,1.)),f.x);
  float d=mix(cmlHeatHash(i+vec3(0.,1.,1.)),cmlHeatHash(i+vec3(1.,1.,1.)),f.x);
  return mix(mix(a,b,f.y),mix(c,d,f.y),f.z);
}
float cmlHeatMask() {
  if(cmlHeatProgress<=0.) return 0.;
  if(cmlHeatProgress>=1.) return 1.;
  vec3 p=vec3(cmlHeatPosition.x,cmlHeatPosition.y-cmlHeatMinY,cmlHeatPosition.z)/cmlHeatHeight;
  float y=clamp(p.y,0.,1.);
  // Gentle macro-waves; a little finer stationary variation, not animated grain.
  float wave=(cmlHeatNoise(p*3.4+vec3(4.,8.,2.))-.5)*.24
            +(cmlHeatNoise(p*8.0+vec3(7.,2.,11.))-.5)*.055;
  float front=mix(-.22,1.22,cmlHeatProgress);
  return smoothstep(-.055,.055,front-y-wave);
}
`;

/** Stable references: Three caches shader programs for each material. Never
 * replace uniform objects or recompile during a warming/cooling animation. */
export class HeatRevealMaterial {
  private previousCompile:THREE.Material['onBeforeCompile'];
  private previousKey:THREE.Material['customProgramCacheKey'];
  private readonly uniforms={
    cmlHeatProgress:{value:1},
    cmlHeatCold:{value:new THREE.Color('#161616')},
    cmlHeatMinY:{value:0},
    cmlHeatHeight:{value:1},
  };
  constructor(private material:THREE.Material){
    this.previousCompile=material.onBeforeCompile;
    this.previousKey=material.customProgramCacheKey;
    // Compute before changing the compile hook: default cache key stringifies it.
    const key=this.previousKey.call(material);
    material.onBeforeCompile=(shader,renderer)=>{
      this.previousCompile.call(material,shader,renderer);
      Object.assign(shader.uniforms,this.uniforms);
      shader.vertexShader=shader.vertexShader
        .replace('#include <common>','#include <common>\nvarying vec3 cmlHeatPosition;')
        .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 cmlHeatWorld = vec4(transformed,1.);
        #ifdef USE_BATCHING
          cmlHeatWorld = batchingMatrix*cmlHeatWorld;
        #endif
        #ifdef USE_INSTANCING
          cmlHeatWorld = instanceMatrix*cmlHeatWorld;
        #endif
        cmlHeatPosition=(modelMatrix*cmlHeatWorld).xyz;`);
      shader.fragmentShader=shader.fragmentShader
        .replace('#include <common>','#include <common>\n'+HEAT_MASK_GLSL)
        .replace('#include <color_fragment>','#include <color_fragment>\nfloat cmlHeatReveal=cmlHeatMask();\ndiffuseColor.rgb=mix(cmlHeatCold,diffuseColor.rgb,cmlHeatReveal);')
        // The dark coating in cold-state samples is satin compared to the
        // glossy china. Both properties return exactly to the original at 1.
        .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=mix(max(roughnessFactor,.60),roughnessFactor,cmlHeatReveal);')
        .replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
          material.clearcoat*=mix(.15,1.,cmlHeatReveal);
        #endif`);
    };
    material.customProgramCacheKey=()=>key+'|cml-volume-heat-v2';
    material.needsUpdate=true;
  }
  setBounds(minY:number,height:number){
    this.uniforms.cmlHeatMinY.value=minY;
    this.uniforms.cmlHeatHeight.value=Math.max(.001,height);
  }
  setCold(color:string){this.uniforms.cmlHeatCold.value.set(color);}
  setProgress(progress:number){this.uniforms.cmlHeatProgress.value=progress;}
  dispose(){
    this.material.onBeforeCompile=this.previousCompile;
    this.material.customProgramCacheKey=this.previousKey;
    this.material.needsUpdate=true;
  }
}
