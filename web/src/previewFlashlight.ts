import * as THREE from 'three';

export const FLASHLIGHT_REFERENCE_INTENSITY=1.65;
/** Exposure-like boost for low-reflectance fabrics. The beam itself is a
 * real spotlight; the calibrated retroreflection shader receives reference
 * intensity independently so a dark shirt cannot bleach its print. */
export function flashlightFabricGain(hex:string):number {
  const match=/^#([0-9a-f]{6})$/i.exec(hex);
  if(!match)return 1.15;
  const n=Number.parseInt(match[1],16);
  const linear=(v:number)=>{const s=v/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;};
  const y=.2126*linear(n>>16)+.7152*linear((n>>8)&255)+.0722*linear(n&255);
  const t=THREE.MathUtils.clamp((y-.015)/(.6-.015),0,1);
  return 1.15+3.85*(1-t*t*(3-2*t));
}

/** Preview-only head-positioned spotlight. The target is a camera ray, not a
 * raycast against the model, so steering is independent of mesh complexity. */
export class PreviewFlashlight {
  private fabricGain=flashlightFabricGain('#ffffff');
  readonly light=new THREE.SpotLight(0xfffaf0,FLASHLIGHT_REFERENCE_INTENSITY*this.fabricGain,0,.112,.76,0);
  private ray=new THREE.Raycaster();
  private aim=new THREE.Vector2();
  private enabled=false;
  private touches=new Set<number>();
  private priorRotate=true;
  private priorTabindex:string|null=null;
  private priorLabel:string|null=null;
  constructor(private scene:THREE.Scene,private host:HTMLElement,private canvas:HTMLCanvasElement,
    private controls:{enableRotate:boolean},private changed:()=>void){
    // One ordinary light pass, no shadows or textures. In this normalized preview
    // rig a constant falloff keeps the brightness useful across all zoom levels.
    this.light.visible=false;this.light.castShadow=false;scene.add(this.light,this.light.target);
    canvas.addEventListener('pointermove',this.onPointerMove);
    canvas.addEventListener('pointerdown',this.onPointerDown,true);
    canvas.addEventListener('pointerup',this.onPointerEnd,true);
    canvas.addEventListener('pointercancel',this.onPointerEnd,true);
    canvas.addEventListener('lostpointercapture',this.onPointerEnd,true);
    canvas.addEventListener('keydown',this.onKey);
  }
  get active(){return this.enabled;}
  get gain(){return this.fabricGain;}
  setFabricColor(hex:string){
    this.fabricGain=flashlightFabricGain(hex);
    this.light.intensity=FLASHLIGHT_REFERENCE_INTENSITY*this.fabricGain;
  }
  private aimAt(x:number,y:number){
    // x/y in normalized canvas coordinates, upper-left origin.
    x=THREE.MathUtils.clamp(x,0,1);y=THREE.MathUtils.clamp(y,0,1);
    const nx=x*2-1,ny=1-y*2;
    if(this.aim.x===nx&&this.aim.y===ny)return;
    this.aim.set(nx,ny);
    this.host.style.setProperty('--cml-flashlight-x',`${x*100}%`);
    this.host.style.setProperty('--cml-flashlight-y',`${y*100}%`);
    this.changed();
  }
  private aimFromPointer(e:PointerEvent){
    if(!this.enabled)return;
    const rect=this.canvas.getBoundingClientRect();if(!rect.width||!rect.height)return;
    this.aimAt((e.clientX-rect.left)/rect.width,(e.clientY-rect.top)/rect.height);
  }
  private onPointerMove=(e:PointerEvent)=>{this.aimFromPointer(e);};
  private onPointerDown=(e:PointerEvent)=>{
    if(!this.enabled)return;
    // A one-finger touch steers the light without rotating the shirt. Desktop
    // mouse drag and two-finger pinch/pan retain the normal camera controls.
    if(e.pointerType==='touch'){
      if(!this.touches.size){this.priorRotate=this.controls.enableRotate;this.controls.enableRotate=false;}
      this.touches.add(e.pointerId);
    }
    this.aimFromPointer(e);
  };
  private onPointerEnd=(e:PointerEvent)=>{
    if(!this.touches.delete(e.pointerId))return;
    if(!this.touches.size)this.controls.enableRotate=this.priorRotate;
  };
  private onKey=(e:KeyboardEvent)=>{
    if(!this.enabled)return;
    let x=(this.aim.x+1)/2,y=(1-this.aim.y)/2;
    switch(e.key){
      case 'ArrowLeft':x-=.05;break;
      case 'ArrowRight':x+=.05;break;
      case 'ArrowUp':y-=.05;break;
      case 'ArrowDown':y+=.05;break;
      case 'Home':x=y=.5;break;
      default:return;
    }
    e.preventDefault();this.aimAt(x,y);
  };
  setActive(active:boolean){
    if(active===this.enabled)return;
    this.enabled=active;
    if(active){
      this.priorTabindex=this.canvas.getAttribute('tabindex');this.priorLabel=this.canvas.getAttribute('aria-label');
      this.canvas.tabIndex=0;this.canvas.setAttribute('aria-label','3D-модель. Фонарик: управляйте указателем или стрелками, Home — центр.');
      this.host.classList.add('preview-effect-flashlight');
      this.aim.set(0,0);
      this.host.style.setProperty('--cml-flashlight-x','50%');this.host.style.setProperty('--cml-flashlight-y','50%');
    }else{
      this.light.visible=false;
      if(this.touches.size)this.controls.enableRotate=this.priorRotate;
      this.touches.clear();this.host.classList.remove('preview-effect-flashlight');
      this.host.style.removeProperty('--cml-flashlight-x');this.host.style.removeProperty('--cml-flashlight-y');
      if(this.priorTabindex===null)this.canvas.removeAttribute('tabindex');else this.canvas.setAttribute('tabindex',this.priorTabindex);
      if(this.priorLabel===null)this.canvas.removeAttribute('aria-label');else this.canvas.setAttribute('aria-label',this.priorLabel);
    }
    this.changed();
  }
  sync(camera:THREE.PerspectiveCamera,focus:THREE.Vector3,visible:boolean){
    this.light.visible=this.enabled&&visible;
    if(!this.light.visible)return;
    camera.updateMatrixWorld();this.ray.setFromCamera(this.aim,camera);
    const {origin,direction}=this.ray.ray;
    this.light.position.copy(origin);
    this.light.target.position.copy(origin).addScaledVector(direction,Math.max(1,origin.distanceTo(focus)));
    this.light.updateMatrixWorld(true);this.light.target.updateMatrixWorld(true);
  }
  dispose(){
    this.setActive(false);this.canvas.removeEventListener('pointermove',this.onPointerMove);
    this.canvas.removeEventListener('pointerdown',this.onPointerDown,true);this.canvas.removeEventListener('pointerup',this.onPointerEnd,true);
    this.canvas.removeEventListener('pointercancel',this.onPointerEnd,true);this.canvas.removeEventListener('lostpointercapture',this.onPointerEnd,true);
    this.canvas.removeEventListener('keydown',this.onKey);this.scene.remove(this.light,this.light.target);this.light.dispose();
  }
}
