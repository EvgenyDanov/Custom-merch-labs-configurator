import * as THREE from 'three';
import { normalizeLighting3D, DEFAULT_LIGHTING_3D, OFF_LIGHTING_3D } from '../../shared/lighting3d';

/** Camera-relative studio or world-fixed lamps. The unchanged historical rig is
 * restored in off mode; no extra lights, textures, or render pass are created.
 */
export class StudioLighting {
  readonly rig=new THREE.Group();
  readonly key=new THREE.DirectionalLight(0xfff4ea,1.35);
  readonly fill=new THREE.DirectionalLight(0xe8f0ff,0.45);
  readonly rim=new THREE.DirectionalLight(0xffffff,0.8);
  readonly hemisphere=new THREE.HemisphereLight(0xffffff,0xbfc2ca,0.75);
  private settings={...DEFAULT_LIGHTING_3D};
  private readonly orientClothNormals={value:1};
  /** CLO can export cloth shells whose vertex normals disagree with triangle
   * winding. In static studio mode only, orient the shading normal to the
   * visible hemisphere: even a tangential CLO fold must not face away from
   * the camera-relative lamps. Preserve smoothing, maps, material and geometry;
   * legacy/off and directional dynamic modes retain original shading. */
  orientApparelMaterial(material:THREE.MeshPhysicalMaterial) {
    material.onBeforeCompile=shader=>{
      shader.uniforms.cmlOrientClothNormals=this.orientClothNormals;
      shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        if (cmlOrientClothNormals > 0.5) {
          vec3 visibleFaceNormal=normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
          if (dot(nonPerturbedNormal, visibleFaceNormal) < 0.0) {
            normal = -normal;
            nonPerturbedNormal = -nonPerturbedNormal;
          }
          vec3 toViewer=normalize(vViewPosition);
          if (dot(nonPerturbedNormal, toViewer) < 0.0) {
            normal = -normal;
            nonPerturbedNormal = -nonPerturbedNormal;
          }
        }`);
      shader.fragmentShader='uniform float cmlOrientClothNormals;\n'+shader.fragmentShader;
    };
    material.customProgramCacheKey=()=> 'cml-orient-apparel-normal-v1';
  }
  private cameraRotation=new THREE.Quaternion();
  private offset=new THREE.Quaternion();
  private angles=new THREE.Euler(0,0,0,'YXZ');
  constructor(private scene:THREE.Scene) {
    this.rig.add(this.key,this.fill,this.rim);
    this.scene.add(this.rig,this.hemisphere);
    this.configure(this.settings);
  }
  configure(raw:unknown) {
    this.settings=normalizeLighting3D(raw);
    this.orientClothNormals.value=this.settings.mode==='static'?1:0;
    const s=this.settings.mode==='off'?OFF_LIGHTING_3D:this.settings;
    if(s.mode==='static'){
      // A centered key faces the visible surface, with two balanced angled edge lamps
      // rather than a strong lateral key and a rear lamp. This avoids a dark side view.
      this.key.position.set(0,64,140);
      this.fill.position.set(-100,28,68);
      this.rim.position.set(100,28,68);
    }else{
      // This is the original arrangement, exactly, in the unadjusted off preset.
      this.key.position.set(60,90,120);
      this.fill.position.set(-80,20,70);
      this.rim.position.set(-40,60,-100);
    }
    this.key.intensity=s.keyIntensity;
    this.fill.intensity=s.fillIntensity;
    this.rim.intensity=s.rimIntensity;
    this.hemisphere.intensity=s.ambientIntensity;
    this.scene.environmentIntensity=s.environmentIntensity;
    this.angles.set(THREE.MathUtils.degToRad(-s.elevation),THREE.MathUtils.degToRad(s.angle),0,'YXZ');
    this.offset.setFromEuler(this.angles);
    // Dynamic means the studio is attached to the item/world, not to the camera.
    // An off-mode switch always clears the old viewing quaternion immediately.
    if(s.mode==='off'){
      this.rig.quaternion.identity();
      this.scene.environmentRotation.set(0,0,0);
    }else{
      this.rig.quaternion.copy(this.offset);
      this.scene.environmentRotation.setFromQuaternion(this.offset);
    }
    return s.exposure;
  }
  syncCamera(camera:THREE.Camera) {
    if(this.settings.mode!=='static')return;
    camera.getWorldQuaternion(this.cameraRotation);
    this.rig.quaternion.copy(this.cameraRotation).multiply(this.offset);
    this.scene.environmentRotation.setFromQuaternion(this.rig.quaternion);
  }
}
