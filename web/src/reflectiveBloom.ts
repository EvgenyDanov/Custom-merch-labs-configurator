import * as THREE from 'three';
import type { EffectMaterial } from './screenEffectPreview';

const MAX_MASK_SIDE=384;
const vertex=`varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`;
const blurFragment=`
uniform sampler2D source;
uniform vec2 stepUv;
varying vec2 vUv;
void main(){
  // Bilinear-sampled soft Gaussian with a broad, low-energy tail.
  float b=texture2D(source,vUv).r*.22;
  b+=(texture2D(source,vUv+stepUv*1.5).r+texture2D(source,vUv-stepUv*1.5).r)*.195;
  b+=(texture2D(source,vUv+stepUv*3.5).r+texture2D(source,vUv-stepUv*3.5).r)*.115;
  b+=(texture2D(source,vUv+stepUv*6.5).r+texture2D(source,vUv-stepUv*6.5).r)*.06;
  b+=(texture2D(source,vUv+stepUv*10.0).r+texture2D(source,vUv-stepUv*10.0).r)*.02;
  gl_FragColor=vec4(vec3(b),1.);
}`;
const compositeFragment=`
uniform sampler2D coreMask;
uniform sampler2D blurredMask;
varying vec2 vUv;
void main(){
  float core=texture2D(coreMask,vUv).r;
  float spread=max(0.,texture2D(blurredMask,vUv).r);
  // Camera glare has a hot neutral core and a faint cool blue-white spill.
  // Transform the tiny low-resolution tail into a legible soft halo, not a
  // painted outline. White ordinary pixels are never part of these masks.
  float halo=pow(spread,.60)*.70*(1.-.16*core);
  vec3 cool=mix(vec3(.64,.80,1.),vec3(1.),smoothstep(.20,.75,spread));
  gl_FragColor=vec4(cool*halo,1.);
}`;

/** Selective optical glare, allocated only while an illuminated reflective
 * preview is active. One depth-tested low-res scene mask, two tiny blur passes,
 * one fullscreen triangle. All material swaps and renderer state are restored.
 * The mask uses the actual effect shader's retro-reflected radiance, not general
 * image brightness, so DTF/white cloth, glow and fluorescent inks never bloom. */
export class ReflectiveBloom {
  private mask?:THREE.WebGLRenderTarget;
  private horizontal?:THREE.WebGLRenderTarget;
  private vertical?:THREE.WebGLRenderTarget;
  private readonly depthMaterials=new Map<THREE.Side,THREE.MeshBasicMaterial>();
  private readonly black=new THREE.Color(0);
  private readonly quadScene=new THREE.Scene();
  private readonly quadCamera=new THREE.Camera();
  private readonly geometry=new THREE.BufferGeometry();
  private readonly blurMaterial=new THREE.ShaderMaterial({vertexShader:vertex,fragmentShader:blurFragment,
    uniforms:{source:{value:null as THREE.Texture|null},stepUv:{value:new THREE.Vector2()}},depthTest:false,depthWrite:false,toneMapped:false});
  private readonly compositeMaterial=new THREE.ShaderMaterial({vertexShader:vertex,fragmentShader:compositeFragment,
    uniforms:{coreMask:{value:null as THREE.Texture|null},blurredMask:{value:null as THREE.Texture|null}},depthTest:false,depthWrite:false,toneMapped:false,transparent:true,
    // Keep original antialiased garment alpha, and don't add RGB into fully
    // transparent pixels. Optical spill is therefore visible on adjacent fabric
    // without replacing the silhouette or covering the themed preview background.
    blending:THREE.CustomBlending,blendEquation:THREE.AddEquation,blendSrc:THREE.DstAlphaFactor,blendDst:THREE.OneFactor,
    blendEquationAlpha:THREE.AddEquation,blendSrcAlpha:THREE.ZeroFactor,blendDstAlpha:THREE.OneFactor});
  private readonly quad=new THREE.Mesh(this.geometry,this.blurMaterial);
  constructor(){
    // A single screen triangle, not a mesh on the garment or a second viewer.
    this.geometry.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
    this.geometry.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,2,0,0,2],2));
    this.quad.frustumCulled=false;this.quadScene.add(this.quad);
  }
  private depthMaterial(original:THREE.Material|THREE.Material[]){
    // CLO and printable apparel are opaque physical meshes. Respect the same
    // facing as ordinary rendering for depth occlusion of sleeves/back folds.
    const side=Array.isArray(original)?THREE.DoubleSide:original.side;
    let mat=this.depthMaterials.get(side);
    if(!mat){mat=new THREE.MeshBasicMaterial({color:0x000000,side,depthTest:true,depthWrite:true,toneMapped:false});this.depthMaterials.set(side,mat);}
    return mat;
  }
  private ensureTargets(renderer:THREE.WebGLRenderer){
    const size=renderer.getDrawingBufferSize(new THREE.Vector2()),k=Math.min(.44,MAX_MASK_SIDE/Math.max(1,size.x,size.y));
    const w=Math.max(16,Math.round(size.x*k)),h=Math.max(16,Math.round(size.y*k));
    if(this.mask?.width===w&&this.mask.height===h)return;
    this.mask?.dispose();this.horizontal?.dispose();this.vertical?.dispose();
    const make=(depthBuffer:boolean)=>{
      const target=new THREE.WebGLRenderTarget(w,h,{format:THREE.RGBAFormat,type:THREE.UnsignedByteType,minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,generateMipmaps:false,depthBuffer,stencilBuffer:false});
      target.texture.colorSpace=THREE.NoColorSpace;return target;
    };
    this.mask=make(true);this.horizontal=make(false);this.vertical=make(false);
  }
  render(renderer:THREE.WebGLRenderer,scene:THREE.Scene,camera:THREE.Camera,model:THREE.Object3D,sources:ReadonlyMap<THREE.Material,EffectMaterial>){
    if(!sources.size)return;
    this.ensureTargets(renderer);
    const mask=this.mask!,horizontal=this.horizontal!,vertical=this.vertical!;
    const previous=renderer.getRenderTarget(),viewport=renderer.getViewport(new THREE.Vector4()),scissor=renderer.getScissor(new THREE.Vector4());
    const scissorTest=renderer.getScissorTest(),clearColor=renderer.getClearColor(new THREE.Color()),clearAlpha=renderer.getClearAlpha();
    const background=scene.background,autoClear=renderer.autoClear;
    const swapped:Array<[THREE.Mesh,THREE.Material|THREE.Material[]]>=[];
    try{
      model.traverseVisible(object=>{
        const mesh=object as THREE.Mesh;if(!mesh.isMesh)return;
        if(!Array.isArray(mesh.material)&&sources.has(mesh.material))return;
        swapped.push([mesh,mesh.material]);mesh.material=this.depthMaterial(mesh.material);
      });
      for(const effect of sources.values())effect.setBloomMask(true);
      try{
        scene.background=this.black;renderer.autoClear=true;renderer.setScissorTest(false);renderer.setRenderTarget(mask);
        renderer.render(scene,camera);
      }finally{
        scene.background=background;
        for(const [mesh,material] of swapped)mesh.material=material;swapped.length=0;
        for(const effect of sources.values())effect.setBloomMask(false);
      }
      this.quad.material=this.blurMaterial;
      this.blurMaterial.uniforms.source.value=mask.texture;this.blurMaterial.uniforms.stepUv.value.set(1/mask.width,0);
      renderer.setRenderTarget(horizontal);renderer.render(this.quadScene,this.quadCamera);
      this.blurMaterial.uniforms.source.value=horizontal.texture;this.blurMaterial.uniforms.stepUv.value.set(0,1/mask.height);
      renderer.setRenderTarget(vertical);renderer.render(this.quadScene,this.quadCamera);
      this.quad.material=this.compositeMaterial;
      this.compositeMaterial.uniforms.coreMask.value=mask.texture;this.compositeMaterial.uniforms.blurredMask.value=vertical.texture;
      renderer.setRenderTarget(previous);renderer.setViewport(viewport);renderer.setScissor(scissor);renderer.setScissorTest(scissorTest);
      renderer.autoClear=false;renderer.render(this.quadScene,this.quadCamera);
    }finally{
      for(const [mesh,material] of swapped)mesh.material=material;
      for(const effect of sources.values())effect.setBloomMask(false);
      scene.background=background;renderer.setRenderTarget(previous);renderer.setViewport(viewport);renderer.setScissor(scissor);renderer.setScissorTest(scissorTest);
      renderer.setClearColor(clearColor,clearAlpha);renderer.autoClear=autoClear;
    }
  }
  dispose(){
    this.mask?.dispose();this.horizontal?.dispose();this.vertical?.dispose();
    this.mask=this.horizontal=this.vertical=undefined;
    this.blurMaterial.uniforms.source.value=null;this.compositeMaterial.uniforms.coreMask.value=this.compositeMaterial.uniforms.blurredMask.value=null;
    for(const material of this.depthMaterials.values())material.dispose();this.depthMaterials.clear();
    this.geometry.dispose();this.blurMaterial.dispose();this.compositeMaterial.dispose();
  }
}
