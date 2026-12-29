import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import JSZip from 'jszip';
import {garmentViews} from '../lib/garmentViews';
import {buildExport} from '../lib/export';
import {calcPrice} from '../../shared/pricing';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import type {Product,ProductOption,Project} from '../../shared/types';
import {mugGlb} from './universalFixtures';

const aqua='#afdedb',gold='#d3a640';
const model='12345678-4321-1234-4321-123456789bbb.glb',art='12345678-4321-1234-4321-123456789ccc.png';
const color=(hex:string)=>({name:hex,hex,dark:false});
const plain=(id:string,hex:string):ProductOption=>({id,name:id,properties:[],colors:[color(hex)],rates:[660,660,660,660],visual:{
  fixedColor:hex,meshColors:[{meshKey:'mug_body',color:hex}],
}});
const sparkling=(id:string,hex:string):ProductOption=>({...plain(id,hex),visual:{...plain(id,hex).visual!,glitter:{meshKeys:['mug_body','mug_print'],color:hex}}});
const product:Product={id:'volume-glitter',name:'Кружка',status:'published',version:1,patternId:'',createdAt:'',updatedAt:'',
  productMode:'volume',sizeMode:'fixed',baseSize:'Единый',printPricing:'quote',printTechnique:'Сублимация',fabric:'',techniques:[],
  sizes:[{name:'Единый',scale:1}],colors:[color(aqua)],options:[plain('aqua',aqua),sparkling('glitter',aqua),sparkling('gold',gold)],glbUrl:'/uploads/'+model,
  pieces:[{id:'wrap',name:'Зона нанесения',glbKey:'wrap',side:'other',width:200,height:85,contour:[[0,0],[200,0],[200,85],[0,85]]}],
  glbBindings:[{mesh:'mug_print',role:'print',pieceId:'wrap'},...['mug_body','mug_handle','mug_inner','mug_rim','mug_bottom'].map(mesh=>({mesh,role:'static' as const}))]};
function project(optionId:string):Project {return {id:'design',productId:product.id,productVersion:1,optionId,color:aqua,size:'Единый',quantity:1,
  technique:'Сублимация',createdAt:'',updatedAt:'',layers:[{id:'design-art',type:'image',pieceId:'wrap',file:art,
    srcWidthPx:400,srcHeightPx:200,cx:100,cy:42.5,width:150,height:65,rotation:0,visible:true}]};}
async function pixels(png:Buffer){const image=await loadImage(png),canvas=createCanvas(image.width,image.height),ctx=canvas.getContext('2d');
  ctx.drawImage(image,0,0);return {rgba:ctx.getImageData(0,0,canvas.width,canvas.height).data,w:canvas.width,h:canvas.height};}

test('Блёстки на выбранном покрытии: повторяемая золотая миниатюра, тёмно-синий рисунок читается, незатронутые детали неизменны',async()=>{
  const glb=mugGlb();
  const texture=createCanvas(400,170),ctx=texture.getContext('2d');
  ctx.fillStyle=aqua;ctx.fillRect(0,0,400,170);
  ctx.fillStyle='#153675';ctx.fillRect(70,35,260,100);
  const textures=new Map([['wrap',texture]]),before=texture.toBuffer('image/png');
  const [ordinary]=garmentViews(glb,product,aqua,textures,false,'aqua');
  assert.deepEqual(ordinary,garmentViews(glb,{...product,options:[plain('aqua',aqua)]},aqua,textures,false,'aqua')[0]);
  const [glittered]=garmentViews(glb,product,aqua,textures,false,'glitter');
  assert.notDeepEqual(ordinary,glittered);assert.deepEqual(texture.toBuffer('image/png'),before);
  const [goldThumb]=garmentViews(glb,{...product,options:[sparkling('gold',gold)]},gold,new Map(),true);
  assert.deepEqual(goldThumb,garmentViews(glb,{...product,options:[sparkling('gold',gold)]},gold,new Map(),true)[0]);
  const thumbnail=await pixels(goldThumb);
  let goldPixels=0;
  for(let i=0;i<thumbnail.rgba.length;i+=4){const [r,g,b,a]=thumbnail.rgba.subarray(i,i+4);
    if(a&&r>g*1.10&&g>b*1.35&&r>120)goldPixels++;
  }
  assert.ok(goldPixels>thumbnail.w*thumbnail.h*.20,'golden base visibly retained');
  const base=await pixels(ordinary),result=await pixels(glittered);
  assert.deepEqual([result.w,result.h],[base.w,base.h]);
  let navy=0,navyRetained=0,navyChanged=0,bright=0,changedBright=0,white=0,unchangedWhite=0;
  for(let i=0;i<base.rgba.length;i+=4){const a=base.rgba,b=result.rgba;
    assert.equal(a[i+3],b[i+3]);
    if(!a[i+3])continue;
    const diff=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]);
    if(a[i+2]>a[i+1]*1.3&&a[i+1]>a[i]*1.3&&a[i]<85){
      navy++;if(diff>3)navyChanged++;
      if(b[i+2]>b[i+1]*1.16&&b[i+1]>b[i]*1.2&&b[i]<100)navyRetained++;
    }
    if(a[i+1]>a[i]*1.08&&a[i+2]>a[i]*1.08&&a[i+1]>165){bright++;if(diff>6)changedBright++;}
    if(Math.min(a[i],a[i+1],a[i+2])>165&&Math.max(a[i],a[i+1],a[i+2])-Math.min(a[i],a[i+1],a[i+2])<4){white++;if(diff===0)unchangedWhite++;}
  }
  assert.ok(navy>10000&&navyRetained/navy>.88&&navyChanged/navy>.25,'dark navy print is retained but has shimmer');
  assert.ok(bright>10000&&changedBright/bright>.25,'fine glitter visible across turquoise stock');
  assert.ok(white>1000&&unchangedWhite/white>.90,'unselected white handle/rim remain ordinary ceramic');
});

test('Блёстки в 3D ТЗ не запекаются в файл для печати: ZIP и оригиналы неизменны',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-volume-glitter-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.writeFileSync(path.join(dir,model),mugGlb());
  const image=createCanvas(400,200),ctx=image.getContext('2d');ctx.fillStyle='#153675';ctx.fillRect(0,0,400,200);
  const bytes=image.toBuffer('image/png');fs.writeFileSync(path.join(dir,art),bytes);
  const opts={product,pricing:DEFAULT_PRICING,uploadsDir:dir,includePreview:true,order:{id:123,date:'2026-01-01',comment:''}};
  const build=(id:string)=>{const pr=project(id),price=calcPrice({product,project:pr,pricing:DEFAULT_PRICING});return buildExport({...opts,project:pr,price});};
  const ordinary=await build('aqua'),sparkling=await build('glitter');
  assert.deepEqual(sparkling.prints[0].png,ordinary.prints[0].png);
  assert.ok(sparkling.preview&&ordinary.preview);assert.notDeepEqual(sparkling.preview,ordinary.preview);
  assert.ok(!sparkling.warnings.some(w=>w.includes('3D-превью недоступно')));
  const zip=await JSZip.loadAsync(sparkling.zip);
  assert.deepEqual(await zip.file('originals/uploads/'+art)!.async('nodebuffer'),bytes);
  const manifest=JSON.parse(await zip.file('originals/manifest.json')!.async('string'));
  assert.deepEqual(manifest.productOption.visual.glitter,{meshKeys:['mug_body','mug_print'],color:aqua});
});
