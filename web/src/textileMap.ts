import * as THREE from 'three';
import type { Textile } from '../../shared/textile';

const presets={
  cotton:new URL('./textiles/cotton_jersey.jpg',import.meta.url).href,
  poplin:new URL('./textiles/stretch_poplin.jpg',import.meta.url).href,
  denim:new URL('./textiles/denim_fabric_04.jpg',import.meta.url).href,
};

// На общем плане нити становятся мельче пикселя. Сохраняем рисунок переплетения
// в отдельной монохромной плитке для фона под принтом.
function weave(image:HTMLImageElement,normal:boolean) {
  const tile=document.createElement('canvas');
  const side=tile.width=tile.height=160;
  const ctx=tile.getContext('2d')!;
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(image,0,0,side,side);
  const pixels=ctx.getImageData(0,0,side,side);
  const d=pixels.data;
  const values=new Float32Array(side*side);
  let sum=0,squares=0;
  for (let i=0;i<values.length;i++) {
    const j=i*4;
    const value=normal?d[j]*0.55+d[j+1]*0.45:d[j]*0.3+d[j+1]*0.59+d[j+2]*0.11;
    values[i]=value;
    sum+=value;
    squares+=value*value;
  }
  const mean=sum/values.length;
  const scale=53/Math.sqrt(Math.max(16,squares/values.length-mean*mean));
  for (let i=0;i<values.length;i++) {
    const j=i*4;
    d[j]=d[j+1]=d[j+2]=128+(values[i]-mean)*scale;
  }
  ctx.putImageData(pixels,0,0);
  return tile;
}

export class TextileMap {
  private entries=new Map<THREE.MeshPhysicalMaterial,{
    original:THREE.Texture|null; pieceId?:string; map?:THREE.Texture;
  }>();
  private source?:THREE.Texture;
  private url?:string;
  private tile?:HTMLCanvasElement;
  private isNormal=false;

  draw(ctx:CanvasRenderingContext2D,t:Textile,width:number,height:number) {
    if (!this.tile) return;
    const pattern=ctx.createPattern(this.tile,'repeat');
    if (!pattern) return;
    const scale=t.size*10/this.tile.width;
    ctx.save();
    ctx.scale(scale,scale);
    ctx.fillStyle=pattern;
    ctx.globalCompositeOperation='hard-light';
    ctx.globalAlpha=t.strength/240;
    ctx.fillRect(0,0,width/scale,height/scale);
    ctx.restore();
  }

  add(mat:THREE.MeshPhysicalMaterial,pieceId?:string) {
    this.entries.set(mat,{original:mat.normalMap,pieceId});
  }

  update(t:Textile|undefined,pieces:{id:string;width:number;height:number}[],redraw:()=>void,loaded:()=>void) {
    const url=t?.strength?(t.kind==='custom'?t.image:presets[t.kind]):undefined;
    if (url!==this.url) {
      this.release();
      if (url) {
        this.url=url;
        this.source=new THREE.TextureLoader().load(url,texture=>{
          if (texture===this.source) loaded();
        },undefined,()=>{
          if (this.url===url) { this.release();redraw(); }
        });
        this.source.wrapS=this.source.wrapT=THREE.RepeatWrapping;
        this.source.flipY=false;
        this.source.anisotropy=4;
      }
    }
    if (this.source?.image && t) {
      const normal=t.kind!=='custom'||!!t.normal;
      if (!this.tile || this.isNormal!==normal) {
        this.isNormal=normal;
        this.tile=weave(this.source.image as HTMLImageElement,normal);
      }
      for (const [mat,entry] of this.entries) {
        const piece=pieces.find(p=>p.id===entry.pieceId);
        const map=entry.map??=this.source.clone();
        const tile=t.size*10;
        // Детали без печати используют исходные UV модели.
        map.repeat.set((piece?.width??800)/tile,(piece?.height??800)/tile);
        if (normal ? !mat.normalMap : !mat.bumpMap) mat.needsUpdate=true;
        mat.normalMap=normal?map:null;
        mat.bumpMap=normal?null:map;
        const k=t.strength/100;
        mat.normalScale.set(k,-k);
        mat.bumpScale=k*0.15;
      }
    }
    redraw();
  }

  private release() {
    this.tile=undefined;
    this.source?.dispose();
    this.url=undefined;
    this.source=undefined;
    for (const [mat,entry] of this.entries) {
      if (!entry.map) continue;
      entry.map.dispose();
      entry.map=undefined;
      mat.normalMap=entry.original;
      mat.normalScale.set(1,1);
      mat.bumpMap=null;
      mat.needsUpdate=true;
    }
  }

  dispose() {
    this.release();
    this.entries.clear();
  }
}
