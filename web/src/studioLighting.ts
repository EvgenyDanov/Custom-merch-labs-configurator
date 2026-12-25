import * as THREE from 'three';
import { normalizeLighting3D, DEFAULT_LIGHTING_3D, STATIC_LIGHTING_3D } from '../../shared/lighting3d';

/** Same three directional lamps and hemisphere as the original renderer.
 * Dynamic settings rotate the rig and the existing prefiltered environment in view space,
 * without another render pass or any texture/material changes.
 */
export class StudioLighting {
  readonly rig=new THREE.Group();
  readonly key=new THREE.DirectionalLight(0xfff4ea,1.35);
  readonly fill=new THREE.DirectionalLight(0xe8f0ff,0.45);
  readonly rim=new THREE.DirectionalLight(0xffffff,0.8);
  readonly hemisphere=new THREE.HemisphereLight(0xffffff,0xbfc2ca,0.75);
  private settings={...DEFAULT_LIGHTING_3D};
  private cameraRotation=new THREE.Quaternion();
  private offset=new THREE.Quaternion();
  private angles=new THREE.Euler(0,0,0,'YXZ');
  constructor(private scene:THREE.Scene) {
    this.key.position.set(60,90,120);
    this.fill.position.set(-80,20,70);
    this.rim.position.set(-40,60,-100);
    this.rig.add(this.key,this.fill,this.rim);
    this.scene.add(this.rig,this.hemisphere);
    this.configure(this.settings);
  }
  configure(raw:unknown) {
    this.settings=normalizeLighting3D(raw);
    const s=this.settings.mode==='static'?STATIC_LIGHTING_3D:this.settings;
    this.key.intensity=s.keyIntensity;
    this.fill.intensity=s.fillIntensity;
    this.rim.intensity=s.rimIntensity;
    this.hemisphere.intensity=s.ambientIntensity;
    this.scene.environmentIntensity=s.environmentIntensity;
    this.angles.set(THREE.MathUtils.degToRad(-s.elevation),THREE.MathUtils.degToRad(s.angle),0,'YXZ');
    this.offset.setFromEuler(this.angles);
    if(s.mode==='static') {
      this.rig.quaternion.identity();
      this.scene.environmentRotation.set(0,0,0);
    }
    return s.exposure;
  }
  syncCamera(camera:THREE.Camera) {
    if(this.settings.mode==='static')return;
    camera.getWorldQuaternion(this.cameraRotation);
    this.rig.quaternion.copy(this.cameraRotation).multiply(this.offset);
    this.scene.environmentRotation.setFromQuaternion(this.rig.quaternion);
  }
}