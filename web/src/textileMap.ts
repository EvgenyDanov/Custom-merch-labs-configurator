import * as THREE from 'three';
import type { Textile } from '../../shared/textile';

const jersey=new URL('./textiles/cotton_jersey.jpg',import.meta.url).href;
const cottonFace=new URL('./textiles/cotton_jersey-diff.jpg',import.meta.url).href;
const presets={
  cotton:[jersey,cottonFace],
  frenchTerry:[new URL('./textiles/jersey_melange-nor_gl.jpg',import.meta.url).href,new URL('./textiles/jersey_melange-diff.jpg',import.meta.url).href],
  sweatshirt:[new URL('./textiles/knitted_fleece-nor_gl.jpg',import.meta.url).href,new URL('./textiles/knitted_fleece-diff.jpg',import.meta.url).href],
  ribana:[jersey,cottonFace],
  kashkorse:[jersey,cottonFace],
  // Оставлены для ранее опубликованных моделей.
  poplin:[new URL('./textiles/stretch_poplin.jpg',import.meta.url).href],
  denim:[new URL('./textiles/denim_fabric_04.jpg',import.meta.url).href],
};

function sample(image:HTMLImageElement,side:number) {
  const tile=document.createElement('canvas');
  tile.width=tile.height=side;
  const ctx=tile.getContext('2d')!;
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(image,0,0,side,side);
  return {tile,ctx,pixels:ctx.getImageData(0,0,side,side)};
}
function texture(image:HTMLImageElement|HTMLCanvasElement) {
  const map=new THREE.Texture(image);
  map.wrapS=map.wrapT=THREE.RepeatWrapping;
  map.flipY=false;
  map.anisotropy=4;
  map.needsUpdate=true;
  return map;
}

async function prepare(t:Textile) {
  const urls=t.kind==='custom'?[t.image!]:presets[t.kind];
  const loader=new THREE.ImageLoader();
  const [image,face]=await Promise.all(urls.map(url=>loader.loadAsync(url)));
  const normal=t.kind!=='custom'||!!t.normal;
  const side=512;
  const {tile,ctx,pixels}=sample(face??image,side);
  const d=pixels.data;
  const values=new Float32Array(side*side);
  let sum=0,squares=0;
  for(let i=0;i<values.length;i++) {
    const j=i*4;
    const value=!face&&normal?d[j]*0.55+d[j+1]*0.45:d[j]*0.3+d[j+1]*0.59+d[j+2]*0.11;
    values[i]=value;
    sum+=value;
    squares+=value*value;
  }
  const mean=sum/values.length;
  const scale=46/Math.sqrt(Math.max(9,squares/values.length-mean*mean));
  // Резинка 1×1 и более широкая парная 2×2 поверх скана петель.
  // Целое число раппортов сохраняет непрерывный шов при повторе.
  const ribs=t.kind==='ribana'?48:t.kind==='kashkorse'?32:0;
  const relief=ribs?sample(image,side):null;
  for(let i=0;i<values.length;i++) {
    const j=i*4;
    let value=128+(values[i]-mean)*scale;
    if(relief) {
      const phase=2*Math.PI*ribs*(i%side)/side;
      const pair=t.kind==='kashkorse'?0.38:0;
      const slope=Math.sin(phase)+pair*Math.sin(2*phase);
      value+=62*(Math.cos(phase)-pair*Math.cos(2*phase));
      const n=relief.pixels.data;
      const x=(n[j]-128)/128+0.65*slope,y=(n[j+1]-128)/128,z=n[j+2]/128-1;
      const k=127/Math.max(0.01,Math.hypot(x,y,z));
      n[j]=128+x*k;n[j+1]=128+y*k;n[j+2]=128+z*k;
    }
    d[j]=d[j+1]=d[j+2]=value;
  }
  ctx.putImageData(pixels,0,0);
  if(relief)relief.ctx.putImageData(relief.pixels,0,0);
  return {tile,normal,source:texture(relief?.tile??image)};
}

// На модель загружается одна пара карт на ткань, даже если рукава и корпус общие.
type Source=Awaited<ReturnType<typeof prepare>>;
const cache=new Map<string,{refs:number;ready:Promise<Source>}>();

export class TextileMap {
  private original:THREE.Texture|null;
  private key='';
  private map?:THREE.Texture;
  private cloth?:THREE.CanvasTexture;
  private source?:Source;
  private applied='';
  constructor(private mat:THREE.MeshPhysicalMaterial,private pieceId?:string) {
    this.original=mat.normalMap;
  }
  draw(ctx:CanvasRenderingContext2D,t:Textile,width:number,height:number) {
    if(!this.source)return;
    const tile=this.source.tile;
    const pattern=ctx.createPattern(tile,'repeat');
    if(!pattern)return;
    const scale=t.size*10/tile.width;
    ctx.save();
    ctx.scale(scale,scale);
    if(t.crosswise)ctx.rotate(Math.PI/2);
    ctx.fillStyle=pattern;
    ctx.globalCompositeOperation='hard-light';
    ctx.globalAlpha=t.strength/220;
    if(t.crosswise)ctx.fillRect(0,-width/scale,height/scale,width/scale);
    else ctx.fillRect(0,0,width/scale,height/scale);
    ctx.restore();
  }

  update(t:Textile|undefined,pieces:{id:string;width:number;height:number}[],redraw:()=>void,loaded:()=>void) {
    const key=t?.strength?JSON.stringify([t.kind,t.image,t.normal]):'';
    if(key!==this.key) {
      this.dispose();
      if(t&&key) {
        this.key=key;
        let item=cache.get(key);
        if(!item) {
          item={refs:0,ready:prepare(t)};
          cache.set(key,item);
        }
        item.refs++;
        item.ready.then(src=>{
          if(this.key!==key||cache.get(key)!==item)return;
          this.source=src;
          loaded();
        },()=>{if(this.key===key)this.dispose();});
      }
      redraw();
    }
    if(!this.source||!t)return;
    const piece=pieces.find(p=>p.id===this.pieceId);
    const signature=JSON.stringify([t,piece?.width,piece?.height]);
    if(this.applied===signature)return;
    this.applied=signature;
    const {source,normal,tile}=this.source;
    const mat=this.mat;
    const map=this.map??=source.clone();
    const size=t.size*10;
    map.repeat.set((piece?.width??1000)/size,(piece?.height??1000)/size);
    map.rotation=t.crosswise?Math.PI/2:0;
    if(normal?!mat.normalMap:!mat.bumpMap)mat.needsUpdate=true;
    mat.normalMap=normal?map:null;
    mat.bumpMap=normal?null:map;
    const k=t.strength/100;
    mat.normalScale.set(k,-k);
    mat.bumpScale=k*0.15;
    // Окантовки без печати не используют холст принтов. Даём им свою карту света.
    if(!piece) {
      if(!this.cloth) {
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=tile.width;
        this.cloth=new THREE.CanvasTexture(canvas);
        this.cloth.flipY=false;
        this.cloth.wrapS=this.cloth.wrapT=THREE.RepeatWrapping;
        mat.map=this.cloth;
        mat.needsUpdate=true;
      }
      const c=(this.cloth.image as HTMLCanvasElement).getContext('2d')!;
      c.globalAlpha=1;c.fillStyle='white';c.fillRect(0,0,tile.width,tile.height);
      c.globalAlpha=k*0.55;c.drawImage(tile,0,0);
      this.cloth.rotation=map.rotation;
      this.cloth.repeat.copy(map.repeat);
      this.cloth.needsUpdate=true;
    }
    redraw();
  }

  dispose() {
    if(!this.key)return;
    const item=cache.get(this.key);
    if(item&&!--item.refs) {
      cache.delete(this.key);
      void item.ready.then(src=>src.source.dispose(),()=>{});
    }
    this.key=this.applied='';
    this.source=undefined;
    this.map?.dispose();
    this.map=undefined;
    if(this.cloth){this.cloth.dispose();this.cloth=undefined;this.mat.map=null;}
    this.mat.normalMap=this.original;
    this.mat.normalScale.set(1,1);
    this.mat.bumpMap=null;
    this.mat.needsUpdate=true;
  }
}
