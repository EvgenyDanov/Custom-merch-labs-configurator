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
  // Opposite lamps form a soft, two-sided studio in static mode. They are
  // not in the live light set in off/dynamic modes. No material shader or
  // geometry normal is changed, including models with correct normals.
  readonly oppositeKey=new THREE.DirectionalLight(0xfff4ea,0);
  readonly oppositeFill=new THREE.DirectionalLight(0xe8f0ff,0);
  readonly oppositeRim=new THREE.DirectionalLight(0xffffff,0);
  private cameraRotation=new THREE.Quaternion();
  private offset=new THREE.Quaternion();
  private angles=new THREE.Euler(0,0,0,'YXZ');
  constructor(private scene:THREE.Scene) {
    this.rig.add(this.key,this.fill,this.rim,this.oppositeKey,this.oppositeFill,this.oppositeRim);
    this.scene.add(this.rig,this.hemisphere);
    this.configure(this.settings);
  }
  configure(raw:unknown) {
    this.settings=normalizeLighting3D(raw);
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
    // Opposite directions make diffuse illumination continuous for both
    // orientations of a surface normal: max(N·L,0)+max(-N·L,0)=|N·L|.
    // The usual lamps still provide the user-controlled fold relief.
    for(const [lamp,opposite] of [[this.key,this.oppositeKey],[this.fill,this.oppositeFill],[this.rim,this.oppositeRim]]) {
      opposite.position.copy(lamp.position).negate();
      opposite.visible=s.mode==='static';
      opposite.intensity=opposite.visible?lamp.intensity:0;
    }
    this.hemisphere.groundColor.setHex(s.mode==='static'?0xffffff:0xbfc2ca);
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
