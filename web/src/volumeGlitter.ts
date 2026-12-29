import * as THREE from 'three';

// Procedural microflakes, not a speckled color texture: the print remains
// the original diffuse artwork. A tiny separate specular lobe responds to
// the actual directional studio lamps and viewing direction. No emissive
// paint, time uniform, screen-space random phase, or extra render pass.
// World position is model space after normalization (the preview rotates its
// camera, not the product), so dots stay put over the wrap and across meshes.
export const VOLUME_GLITTER_GLSL = `
uniform vec3 cmlGlitterColor;
varying vec3 cmlGlitterPosition;
float cmlGlitterHash(vec3 cell) {
  vec3 p=fract(cell*.1031);
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
vec3 cmlGlitterRandom(vec3 cell) {
  return vec3(cmlGlitterHash(cell+vec3(3.,7.,13.)),
              cmlGlitterHash(cell+vec3(19.,2.,11.)),
              cmlGlitterHash(cell+vec3(5.,23.,17.)));
}
`;

// Executed after the regular material lighting, before tone mapping. The
// sphere/cell intersection yields a stationary irregular field even on a
// mesh with no UVs, without UV seams or directional projection artifacts.
// Fragments smaller than a flake footprint fade smoothly at a distance;
// otherwise thin, high-contrast grains would alias into moving pixel noise.
export const VOLUME_GLITTER_LIGHT_GLSL = `
// A fixed oblique lattice avoids aligning the grain with straight mug
// edges and vertical mesh lines. Orientation is independent of the camera.
vec3 cmlGlitterQ=mat3(.7071,.40825,.57735,-.7071,.40825,.57735,0.,-.81650,.57735)*cmlGlitterPosition*2.85;
vec3 cmlGlitterCell=floor(cmlGlitterQ);
vec3 cmlGlitterCenter=vec3(.5)+(cmlGlitterRandom(cmlGlitterCell)-.5)*.18;
float cmlGlitterSize=max(length(dFdx(cmlGlitterQ)),length(dFdy(cmlGlitterQ)));
float cmlGlitterAA=clamp(cmlGlitterSize*.38,.015,.24);
float cmlGlitterRadius=.29+.085*cmlGlitterHash(cmlGlitterCell+vec3(31.,3.,5.));
float cmlGlitterDistance=length(fract(cmlGlitterQ)-cmlGlitterCenter);
float cmlGlitterCoverage=(1.-smoothstep(cmlGlitterRadius-cmlGlitterAA,cmlGlitterRadius+cmlGlitterAA,
    cmlGlitterDistance))*(1.-smoothstep(.95,1.90,cmlGlitterSize));
// Most grains reflect a softer, broad highlight even when they are not at
// the exact mirror angle. The fine coverage/tilt variation is averaged into
// a uniform lobe at a small projected footprint, not animated pixel noise.
float cmlGlitterGrain=.24+.76*(1.-smoothstep(.12,.70,cmlGlitterDistance));
cmlGlitterGrain*=.38+.62*cmlGlitterHash(cmlGlitterCell+vec3(3.,43.,37.));
float cmlGlitterDetail=1.-smoothstep(1.0,2.1,cmlGlitterSize);
float cmlGlitterSoftCoverage=mix(.40,cmlGlitterGrain,cmlGlitterDetail);
// Pigmented artwork absorbs most of the broad underlying sheen; only rare
// narrow flake reflections are strong on a dark printed area.
float cmlGlitterArtTransmission=mix(.28,1.,smoothstep(.015,.32,dot(diffuseColor.rgb,vec3(.2126,.7152,.0722))));
#if NUM_DIR_LIGHTS > 0
  {
    // Fixed random facet tilt, transformed into view space just like the
    // real surface. Rotating the view changes which facets catch the lamps,
    // not their distribution. A wide faint lobe plus a narrow highlight.
    vec3 cmlGlitterTilt=(viewMatrix*vec4(cmlGlitterRandom(cmlGlitterCell+vec3(12.,41.,29.))*2.-1.,0.)).xyz;
    vec3 cmlGlitterFacet=normalize(normal+.90*cmlGlitterTilt);
    vec3 cmlGlitterView=isOrthographic?vec3(0.,0.,1.):normalize(vViewPosition);
    // Highly reflective flakes are much less tinted than the underlying
    // coating. Tint the softer sheen more than the mirror-like flashes.
    vec3 cmlGlitterTint=mix(vec3(.91),cmlGlitterColor,.18);
    float cmlGlitterReflectivity=.78+.44*cmlGlitterHash(cmlGlitterCell+vec3(53.,19.,7.));
    vec3 cmlGlitterReflected=vec3(0.);
    vec3 cmlGlitterL,cmlGlitterH;
    float cmlGlitterNdotL,cmlGlitterNH,cmlGlitterLobe,cmlGlitterBroad;
    #pragma unroll_loop_start
    for(int i=0;i<NUM_DIR_LIGHTS;i++) {
      cmlGlitterL=directionalLights[i].direction;
      cmlGlitterNdotL=max(dot(normal,cmlGlitterL),0.);
      cmlGlitterH=normalize(cmlGlitterL+cmlGlitterView+vec3(.00001));
      cmlGlitterNH=max(dot(cmlGlitterFacet,cmlGlitterH),0.);
      // Two finite-width specular lobes approximate a lacquered flake:
      // a quiet shoulder plus a sharper, angle-selective glint. Coverage
      // bounds individual highlights, preserving the original art around
      // them. Strong peaks are deliberately not absorbed by dark pigment:
      // they are reflected from the coating rather than the dye underneath.
      cmlGlitterBroad=.006+.045*pow(cmlGlitterNH,8.);
      cmlGlitterLobe=(.075*pow(cmlGlitterNH,22.)+1.65*pow(cmlGlitterNH,115.))
        *cmlGlitterCoverage*cmlGlitterReflectivity
        +cmlGlitterBroad*cmlGlitterSoftCoverage*cmlGlitterArtTransmission;
      cmlGlitterReflected+=directionalLights[i].color*(cmlGlitterNdotL*cmlGlitterLobe);
    }
    #pragma unroll_loop_end
    // Small, bounded contribution. It neither substitutes nor multiplies
    // diffuse pixels; in particular a dark blue print is not dyed gold.
    outgoingLight+=min(cmlGlitterReflected*cmlGlitterTint,vec3(.92));
  }
#endif
`;

/** Stable program key and uniforms, scoped to the selected material. */
export class VolumeGlitterMaterial {
  private readonly previousCompile:THREE.Material['onBeforeCompile'];
  private readonly previousKey:THREE.Material['customProgramCacheKey'];
  private readonly uniforms={cmlGlitterColor:{value:new THREE.Color('#d9ad39')}};
  private disposed=false;
  constructor(private readonly material:THREE.Material){
    this.previousCompile=material.onBeforeCompile;
    this.previousKey=material.customProgramCacheKey;
    const key=this.previousKey.call(material);
    material.onBeforeCompile=(shader,renderer)=>{
      this.previousCompile.call(material,shader,renderer);
      Object.assign(shader.uniforms,this.uniforms);
      shader.vertexShader=shader.vertexShader
        .replace('#include <common>','#include <common>\nvarying vec3 cmlGlitterPosition;')
        .replace('#include <project_vertex>',`#include <project_vertex>
          vec4 cmlGlitterWorld=vec4(transformed,1.);
          #ifdef USE_BATCHING
            cmlGlitterWorld=batchingMatrix*cmlGlitterWorld;
          #endif
          #ifdef USE_INSTANCING
            cmlGlitterWorld=instanceMatrix*cmlGlitterWorld;
          #endif
          cmlGlitterPosition=(modelMatrix*cmlGlitterWorld).xyz;`);
      shader.fragmentShader=shader.fragmentShader
        .replace('#include <common>','#include <common>\n'+VOLUME_GLITTER_GLSL)
        .replace('#include <opaque_fragment>',VOLUME_GLITTER_LIGHT_GLSL+'\n#include <opaque_fragment>');
    };
    material.customProgramCacheKey=()=>key+'|cml-volume-glitter-v4';
    material.needsUpdate=true;
  }
  setColor(color:string){this.uniforms.cmlGlitterColor.value.set(color);}
  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    this.material.onBeforeCompile=this.previousCompile;
    this.material.customProgramCacheKey=this.previousKey;
    this.material.needsUpdate=true;
  }
}
