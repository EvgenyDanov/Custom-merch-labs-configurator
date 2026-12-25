import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { buildExport, buildPdf } from '../lib/export';
import { DEFAULT_PRICING } from '../lib/defaultPricing';
import { DTF_NAME } from '../../shared/dtf';
import { calcPrice } from '../../shared/pricing';
import type { Layer, Product, Project, PriceResponse, DtfGroupPlan } from '../../shared/types';

const dpi=300/25.4;
const red='12345678-1234-1234-1234-123456789abc.png', green='12345678-1234-1234-1234-123456789def.png';
function fixture(t:TestContext) {
  const uploadsDir=fs.mkdtempSync(path.join(os.tmpdir(),'dtf-groups-'));
  t.after(()=>fs.rmSync(uploadsDir,{recursive:true,force:true}));
  const sources=new Map<string,Buffer>();
  for (const [file,color] of [[red,'#ff0000'],[green,'#00ff00']]) {
    const canvas=createCanvas(300,300),ctx=canvas.getContext('2d');
    ctx.fillStyle=color;
    ctx.fillRect(0,0,canvas.width,canvas.height);
    const data=canvas.toBuffer('image/png'); sources.set(file,data);
    fs.writeFileSync(path.join(uploadsDir,file),data);
  }
  const product:Product={id:'p',name:'DTF Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[
    {id:'front',name:'Front',glbKey:'front',side:'front',width:650,height:650,centerlineX:325,necklineY:20,contour:[[0,0],[650,0],[650,650],[0,650]]},
  ],colors:[{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',widthCm:65,lengthCm:65,scale:1},{name:'L',widthCm:97.5,lengthCm:65,scale:1.5}],techniques:[DTF_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
  const project:Project={id:'o',productId:'p',productVersion:1,color:'#ffffff',size:'M',technique:DTF_NAME,quantity:1,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[]};
  const image=(id:string,file:string,cx:number,cy:number,width:number,height:number):Layer=>
    ({id,pieceId:'front',type:'image',file,cx,cy,width,height,rotation:0,visible:true,srcWidthPx:3000,srcHeightPx:3000});
  return {opts:{product,project,pricing:DEFAULT_PRICING,uploadsDir},sources,image};
}
async function pixels(png:Buffer,points:number[][]) {
  const img=await loadImage(png),c=createCanvas(img.width,img.height),ctx=c.getContext('2d');
  ctx.drawImage(img,0,0);
  return points.map(([x,y])=>[...ctx.getImageData(Math.floor(x*img.width),Math.floor(y*img.height),1,1).data]);
}
function pngDpi(png:Buffer) {
  const phys=png.indexOf(Buffer.from('pHYs'));
  assert.ok(phys>0);
  assert.equal(png.readUInt32BE(phys+4),11811);
  assert.equal(png.readUInt32BE(phys+8),11811);
  assert.equal(png[phys+12],1);
}
function plan(project:Project,indices:number[],bounds:number[],label='Front',size=project.size,format='A3'):DtfGroupPlan {
  return {size,pieceId:'front',layerIndices:indices,layerIds:indices.map(i=>project.layers[i].id),
    label,x0:bounds[0],y0:bounds[1],x1:bounds[2],y1:bounds[3],format};
}
const frozen=(dtfGroups:DtfGroupPlan[]):PriceResponse=>({price:null,problems:[],warnings:[],dtfGroups});

test('two A4 prints and overlaid text: exact A3 layout, one 300 DPI production PNG, separate originals and one TЗ sheet',async t=>{
  const {opts,image,sources}=fixture(t);
  opts.project.layers=[image('same',red,150,230,200,300),image('same',green,360,230,200,300),
    {id:'text',pieceId:'front',type:'text',text:'TEXT',color:'#ffffff',cx:150,cy:230,width:60,height:40,rotation:0,visible:true}];
  // Snapshot is authoritative. Duplicate user layer IDs do not affect identity: indices distinguish them.
  const quote=calcPrice(opts);
  assert.ok(quote.price);
  assert.equal(quote.price.lines.length,1);
  assert.equal(quote.price.lines[0].format,'A3');
  assert.equal(quote.price.printTotal,540);
  assert.equal(quote.dtfGroups?.length,1);
  const result=await buildExport({...opts,price:quote}),p=result.prints[0];
  assert.equal(result.prints.length,1);
  assert.deepEqual([p.x,p.y,p.w,p.h],[50,80,410,300]);
  assert.equal(p.format,'A3');
  assert.equal(p.memberCount,3);
  assert.deepEqual(await pixels(p.png,[[.15,.5],[.5,.5],[.75,.5]]),[[255,0,0,255],[0,0,0,0],[0,255,0,255]]);
  const imagePng=await loadImage(p.png);
  assert.deepEqual([imagePng.width,imagePng.height],[Math.round(410*dpi),Math.round(300*dpi)]);
  pngDpi(p.png);
  const zip=await JSZip.loadAsync(result.zip);
  assert.equal(zip.file(/^prints\/.+\.png$/).length,1);
  assert.equal(zip.file(/^originals\/layers\/.+\.png$/).length,3);
  for (const [file,source] of sources)
    assert.deepEqual(await zip.file('originals/uploads/'+file)!.async('nodebuffer'),source);
  const manifest=JSON.parse(await zip.file('originals/manifest.json')!.async('string'));
  assert.deepEqual(manifest.groups,quote.dtfGroups);
  assert.equal(manifest.layers[2].layer.text,'TEXT');
  const text=await zip.file(/^originals\/layers\/03_.+\.png$/)[0].async('nodebuffer');
  pngDpi(text);
  const textRaster=await loadImage(text),canvas=createCanvas(textRaster.width,textRaster.height),ctx=canvas.getContext('2d');
  ctx.drawImage(textRaster,0,0);
  assert.ok(ctx.getImageData(0,0,canvas.width,canvas.height).data.some((v,i)=>i%4===3 && v>0));
  const pdf=await PDFDocument.load(result.pdf);
  assert.equal(pdf.getPageCount(),3);
  const pdfOnly=await buildPdf({...opts,price:quote});
  assert.equal(pdfOnly.prints.length,1);
  assert.deepEqual(await pixels(pdfOnly.prints[0].thumbnail,[[.15,.5],[.5,.5],[.75,.5]]),[[255,0,0,255],[0,0,0,0],[0,255,0,255]]);
});

test('snapshot composition preserves stacking and is not recalculated; historical snapshots still use previous files',async t=>{
  const {opts,image}=fixture(t);
  opts.project.layers=[image('red',red,140,110,100,100),image('green',green,180,110,100,100),
    image('far',red,300,110,40,40)];
  const p=plan(opts.project,[0,1,2],[90,60,320,160],'Front','M','A4');
  const quote=frozen([p]);
  const result=await buildExport({...opts,price:quote});
  const raster=result.prints[0];
  assert.deepEqual([raster.x,raster.w,raster.h],[90,230,100]);
  assert.deepEqual(await pixels(raster.png,[[.1,.5],[.35,.5],[.72,.5],[.9,.5]]),
    [[255,0,0,255],[0,255,0,255],[0,0,0,0],[255,0,0,255]]);
  const legacy=await buildExport({...opts,price:{price:null,problems:[],warnings:[]}});
  assert.equal(legacy.prints.length,2);
  assert.equal(legacy.prints[0].planned,undefined);
  const oldZip=await JSZip.loadAsync(legacy.zip);
  assert.equal(Object.keys(oldZip.files).some(n=>n.startsWith('originals/')),false);
  // Corrupt new snapshot must not silently switch to a different grouping.
  await assert.rejects(buildExport({...opts,price:frozen([{...p,layerIds:['wrong','green','far']}])}),/снимке заявки/);
});

test('group bounds use safe clipping; uncut individual and combined originals retain the full design',async t=>{
  const {opts,image}=fixture(t);
  const piece=opts.product.pieces[0];
  Object.assign(piece,{width:100,height:100,centerlineX:50,contour:[[0,0],[100,0],[100,100],[0,100]]});
  opts.project.safeMarginMm=10;
  opts.project.layers=[image('r',red,15,50,40,40),image('g',green,65,50,20,20),image('fully-clipped',green,3,50,4,4)];
  const planOne=plan(opts.project,[0,1],[10,30,75,70],'Front','M','A6');
  const quote=frozen([planOne]);
  const result=await buildExport({...opts,price:quote}),p=result.prints[0];
  assert.equal(result.prints.length,1);
  assert.equal(p.safeCropMm,10);
  assert.equal(p.emptyAfterCrop,false);
  assert.deepEqual([p.x,p.y,p.w,p.h],[10,30,65,40]);
  assert.deepEqual(await pixels(p.png,[[.15,.5],[.55,.5],[.85,.5]]),[[255,0,0,255],[0,0,0,0],[0,255,0,255]]);
  assert.ok(p.originalPng);
  const uncut=await loadImage(p.originalPng);
  assert.equal(uncut.width,Math.round(80*dpi)); // -5..75 before clipping
  assert.deepEqual(await pixels(p.originalPng,[[.05,.5]]),[[255,0,0,255]]);
  const zip=await JSZip.loadAsync(result.zip);
  assert.equal(zip.file(/^prints\/.+\.png$/).length,1);
  assert.equal(zip.file(/^originals\/layers\/.+\.png$/).length,3);
  assert.ok(zip.file(/^originals\/prints\/.+_80x40mm_uncut\.png$/).length===1);
  const hidden=await zip.file(/^originals\/layers\/03_.+\.png$/)[0].async('nodebuffer');
  assert.deepEqual(await pixels(hidden,[[.5,.5]]),[[0,255,0,255]]);
});

test('mixed sizes with different paid partitions: distinct production files and a sheet per group',async t=>{
  const {opts,image}=fixture(t);
  opts.project.quantity=2;
  opts.project.sizeQuantities={M:1,L:1};
  opts.project.layers=[image('r',red,80,80,40,40),image('g',green,170,80,40,40)];
  const plans=[
    plan(opts.project,[0,1],[60,60,190,100],'Front','M','A6'),
    plan(opts.project,[0],[100,60,140,100],'Front, Print 1','L','A6'),
    plan(opts.project,[1],[235,60,275,100],'Front, Print 2','L','A6'),
  ];
  const result=await buildExport({...opts,price:frozen(plans)});
  assert.equal(result.prints.length,3);
  assert.deepEqual(result.prints.map(p=>[p.x,p.w,p.memberCount]),[[60,130,2],[100,40,1],[235,40,1]]);
  assert.equal(new Set(result.prints.map(p=>p.name)).size,3);
  const pdf=await PDFDocument.load(result.pdf);
  assert.equal(pdf.getPageCount(),5);
  const zip=await JSZip.loadAsync(result.zip);
  assert.equal(zip.file(/^originals\/layers\/.+\.png$/).length,2);
});
test('максимальный формат 38 × 48 см: общая цена и PNG 300 dpi точно по границе прайса',async t=>{
  const {opts,image}=fixture(t);
  opts.project.layers=[image('left',red,150,300,200,380),image('right',green,430,300,200,380)];
  const quote=calcPrice(opts);
  assert.equal(quote.price?.printTotal,650);
  assert.equal(quote.price?.lines[0].format,'Макс.');
  assert.equal(quote.dtfGroups?.length,1);
  const result=await buildExport({...opts,price:quote});
  const p=result.prints[0];
  assert.equal(result.prints.length,1);
  assert.deepEqual([p.x,p.y,p.w,p.h],[50,110,480,380]);
  assert.equal(p.png.readUInt32BE(16),Math.round(480*dpi));
  assert.equal(p.png.readUInt32BE(20),Math.round(380*dpi));
  pngDpi(p.png);
  const zip=await JSZip.loadAsync(result.zip);
  assert.equal(zip.file(/^prints\/.+\.png$/).length,1);
  assert.equal(zip.file(/^originals\/layers\/.+\.png$/).length,2);
  assert.equal((await PDFDocument.load(result.pdf)).getPageCount(),3);
});
