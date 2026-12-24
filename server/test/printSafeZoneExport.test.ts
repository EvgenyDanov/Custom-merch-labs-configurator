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
import type { Product, Project } from '../../shared/types';

const dpi = 300 / 25.4;
const file = '12345678-1234-1234-1234-123456789abc.png';
function fixture(t: TestContext) {
  const uploadsDir=fs.mkdtempSync(path.join(os.tmpdir(),'safe-print-'));
  t.after(()=>fs.rmSync(uploadsDir,{recursive:true,force:true}));
  const src=createCanvas(500,500);
  src.getContext('2d').fillStyle='#ff0000';
  src.getContext('2d').fillRect(0,0,500,500);
  const original=src.toBuffer('image/png');
  fs.writeFileSync(path.join(uploadsDir,file),original);
  const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[
    {id:'front',name:'Front',glbKey:'front',side:'front',width:100,height:100,contour:[[0,0],[100,0],[100,100],[0,100]]}
  ],colors:[{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',widthCm:10,lengthCm:10,scale:1},{name:'L',widthCm:15,lengthCm:15,scale:1.5}],techniques:[DEFAULT_PRICING.techniques[0].name],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
  const project:Project={id:'o',productId:'p',productVersion:1,color:'#ffffff',size:'M',technique:product.techniques[0],quantity:100,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[{id:'one',pieceId:'front',type:'image',file,cx:15,cy:50,width:40,height:40,rotation:0,visible:true,srcWidthPx:500,srcHeightPx:500}]};
  return {opts:{product,project,pricing:DEFAULT_PRICING,uploadsDir},original};
}
async function rgba(png:Buffer, xRatio:number, yRatio=.5) {
  const img=await loadImage(png), c=createCanvas(img.width,img.height), ctx=c.getContext('2d');
  ctx.drawImage(img,0,0);
  return [...ctx.getImageData(Math.floor(img.width*xRatio), Math.floor(img.height*yRatio),1,1).data];
}
function pngDpi(png:Buffer) {
  const phys=png.indexOf(Buffer.from('pHYs'));
  assert.ok(phys>0);
  assert.equal(png.readUInt32BE(phys+4),11811);
  assert.equal(png.readUInt32BE(phys+8),11811);
  assert.equal(png[phys+12],1);
}

test('safe zone ZIP: production crop, uncut render and exact upload; same scale and PDF',async t=>{
  const {opts,original}=fixture(t);
  opts.project.safeMarginMm=10;
  const result=await buildExport(opts), p=result.prints[0];
  assert.equal(result.prints.length,1);
  assert.equal(p.safeCropMm,10);
  assert.equal(p.emptyAfterCrop,false);
  assert.deepEqual([p.x,p.y,p.w,p.h],[-5,30,40,40]);
  // Mask begins 15 mm into original 40 mm-wide PNG. Trim transparency but retain original dimensions.
  const img=await loadImage(p.png);
  assert.equal(img.width,Math.round(40*dpi));
  assert.equal(img.height,Math.round(40*dpi));
  assert.equal((await rgba(p.png,.25))[3],0);
  assert.deepEqual(await rgba(p.png,.5),[255,0,0,255]);
  pngDpi(p.png);
  assert.ok(p.originalPng);
  pngDpi(p.originalPng);
  assert.deepEqual(await rgba(p.originalPng,.25),[255,0,0,255]);
  const zip=await JSZip.loadAsync(result.zip);
  assert.deepEqual(await zip.file(`prints/${p.name}`)!.async('nodebuffer'),p.png);
  assert.deepEqual(await zip.file(`originals/prints/${p.name}`)!.async('nodebuffer'),p.originalPng);
  assert.deepEqual(await zip.file(`originals/uploads/${file}`)!.async('nodebuffer'),original);
  assert.ok((await zip.file('warnings.txt')!.async('string')).includes(p.name));
  const pdf=await buildPdf(opts);
  assert.equal((await rgba(pdf.prints[0].thumbnail,.25))[3],0);
  assert.deepEqual(await rgba(pdf.prints[0].thumbnail,.5),[255,0,0,255]);
  assert.ok((await PDFDocument.load(pdf.pdf)).getPageCount()>0);
});

test('legacy and disabled margin keep original file and no originals folder',async t=>{
  const {opts}=fixture(t);
  const legacy=await buildExport(opts);
  opts.project.safeMarginMm=0;
  const disabled=await buildExport(opts);
  for(const result of [legacy,disabled]){
    const p=result.prints[0];
    assert.equal(p.safeCropMm,undefined);
    assert.deepEqual(await rgba(p.png,.25),[255,0,0,255]);
    assert.equal(p.png.equals(legacy.prints[0].png),true);
    assert.equal(p.name,legacy.prints[0].name);
    const zip=await JSZip.loadAsync(result.zip);
    assert.equal(Object.keys(zip.files).some(n=>n.startsWith('originals/')),false);
  }
});

test('fully clipped print retains original and is explicitly warned',async t=>{
  const {opts}=fixture(t);
  opts.project.safeMarginMm=10;
  Object.assign(opts.project.layers[0],{cx:3,width:4,height:4});
  const r=await buildExport(opts), p=r.prints[0];
  assert.equal(p.emptyAfterCrop,true);
  const image=await loadImage(p.png), c=createCanvas(image.width,image.height), ctx=c.getContext('2d');
  ctx.drawImage(image,0,0);
  assert.ok(ctx.getImageData(0,0,c.width,c.height).data.every((v,i)=>i%4!==3 || v===0));
  assert.ok(p.originalPng);
  assert.equal((await rgba(p.originalPng,.5))[3],255);
  assert.ok(r.warnings.some(w=>w.includes(p.name) && w.includes('полностью')));
});

test('mixed sizes separate crop files but still deduplicate unchanged prints',async t=>{
  const {opts}=fixture(t);
  opts.project.safeMarginMm=10;
  opts.project.sizeQuantities={M:50,L:50};
  Object.assign(opts.project.layers[0],{cx:10,width:20,height:20});
  const r=await buildExport(opts);
  assert.equal(r.prints.length,2);
  assert.notEqual(r.prints[0].name,r.prints[1].name);
  assert.equal((await rgba(r.prints[0].png,.4))[3],0);
  assert.equal((await rgba(r.prints[1].png,.4))[3],255);
  const zip=await JSZip.loadAsync(r.zip);
  assert.equal(Object.keys(zip.files).filter(n=>n.startsWith('originals/uploads/') && !zip.files[n].dir).length,1);
  opts.project.layers[0].cx=50;
  const inside=await buildExport(opts);
  assert.equal(inside.prints.length,1);
  assert.equal(inside.prints[0].safeCropMm,undefined);
});

test('legacy size scaling keeps the margin physically 10 mm',async t=>{
  const {opts}=fixture(t);
  opts.project.safeMarginMm=10;
  opts.project.size='L';
  const r=await buildExport(opts), p=r.prints[0];
  assert.deepEqual([p.x,p.w],[-7.5,60]);
  // Left edge is 7.5 mm outside. Mask begins 17.5 mm into 60 mm print.
  assert.equal((await rgba(p.png,.25))[3],0);
  assert.equal((await rgba(p.png,.33))[3],255);
  pngDpi(p.png);
});
