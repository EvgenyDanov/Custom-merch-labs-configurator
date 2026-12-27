import test,{type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCanvas,loadImage,type Image} from '@napi-rs/canvas';
import JSZip from 'jszip';
import {PDFArray,PDFDict,PDFDocument,PDFName,PDFRawStream,decodePDFRawStream} from 'pdf-lib';
import {buildExport,buildPdf,renderScreenProxy,screenGroupCrop} from '../lib/export';
import {buildMultiOrderExport} from '../lib/multiOrderExport';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {aggregateMultiOrder} from '../../shared/multiOrder';
import {SCREEN_NAME} from '../../shared/screenSettings';
import type {ScreenGroupPlan} from '../../shared/screenPricing';
import type {DtfGroupPlan,Layer,MultiOrderLine,MultiOrderSnapshot,PriceResponse,Product,Project} from '../../shared/types';

const red='12345678-4321-1234-4321-123456789abc.png',green='12345678-4321-1234-4321-123456789def.png';
function fixture(t:TestContext) {
  const uploadsDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-production-'));
  t.after(()=>fs.rmSync(uploadsDir,{recursive:true,force:true}));
  const sources=new Map<string,Buffer>();
  for(const [file,color] of [[red,'#ff0000'],[green,'#00ff00']]) {
    const canvas=createCanvas(200,200),ctx=canvas.getContext('2d');
    ctx.fillStyle=color;
    ctx.fillRect(0,0,200,200);
    const png=canvas.toBuffer('image/png');sources.set(file,png);
    fs.writeFileSync(path.join(uploadsDir,file),png);
  }
  const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:100,height:100,centerlineX:50,necklineY:0,
    contour:[[0,0],[100,0],[100,100],[60,100],[60,45],[40,45],[40,100],[0,100]] as [number,number][]};
  const product:Product={id:'p',name:'Футболка',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[piece],
    colors:[{name:'Чёрный',hex:'#000000',dark:true}],sizes:[{name:'M',widthCm:10,lengthCm:10,scale:1}],
    techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
  const image=(id:string,file:string,cx:number,cy:number,width:number,height:number):Layer=>
    ({id,pieceId:'front',type:'image',file,cx,cy,width,height,rotation:0,visible:true,srcWidthPx:200,srcHeightPx:200});
  const project:Project={id:'o',productId:'p',productVersion:1,color:'#000000',size:'M',technique:SCREEN_NAME,quantity:55,
    safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[image('red',red,50,45,80,70),image('green',green,25,30,20,20)]};
  // Центр первого прямоугольника на исходном вогнутом контуре. Нижняя центральная
  // часть файла будет прозрачной после обрезки; верхние плашки перекрываются.
  const basePlan:DtfGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0,1],layerIds:['red','green'],x0:10,y0:10,x1:90,y1:80,format:'А4'};
  const group:ScreenGroupPlan={...basePlan,quantity:55,widthMm:80,heightMm:70,technology:'plastisol',effects:[],
    members:[{label:'Красный',widthMm:80,heightMm:70},{label:'Зелёный',widthMm:20,heightMm:20}],
    formatId:'a4',forms:3,sharedRunQty:55,designKey:'abc1234567890',setupRub:2250,printRub:9840,
    analysis:{status:'ok',inks:[
      {role:'underbase',sourceHex:'#ffffff',hex:'#ffffff',name:'Белая подложка',deltaE:null,matchPercent:null,coverage:0},
      {role:'ink',sourceHex:'#ff0000',hex:'#e80022',name:'TEST RED 001',deltaE:2.5,matchPercent:90.5,coverage:70},
      {role:'ink',sourceHex:'#00ff00',hex:'#00ef10',name:'TEST GREEN 002',deltaE:1.9,matchPercent:92.7,coverage:30},
    ]}};
  const price:PriceResponse={price:null,problems:[],warnings:[],screenGroups:[group]};
  return {opts:{product,project,pricing:DEFAULT_PRICING,price,uploadsDir},sources,group};
}
const pixel=(d:Uint8Array|Uint8ClampedArray,w:number,h:number,x:number,y:number)=>{
  const at=(Math.floor(y*h)*w+Math.floor(x*w))*4;
  return Array.from(d.subarray(at,at+4));
};
async function pngPixels(png:Buffer,points:number[][]) {
  const img=await loadImage(png),c=createCanvas(img.width,img.height),ctx=c.getContext('2d');
  ctx.drawImage(img,0,0);
  const bytes=ctx.getImageData(0,0,img.width,img.height).data;
  return points.map(([x,y])=>pixel(bytes,img.width,img.height,x,y));
}
function pdfText(document:PDFDocument,pageIndex:number) {
  const page=document.getPage(pageIndex), fontMaps=new Map<string,Map<string,string>>();
  const fonts=page.node.Resources()?.lookup(PDFName.of('Font'),PDFDict);
  for(const [name,value] of fonts?.entries()??[]) {
    const font=document.context.lookup(value,PDFDict),cmap=document.context.lookup(font.get(PDFName.of('ToUnicode')));
    if(!(cmap instanceof PDFRawStream))continue;
    const source=Buffer.from(decodePDFRawStream(cmap).decode()).toString('ascii'),map=new Map<string,string>();
    for(const block of source.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for(const pair of block[1].matchAll(/<([\dA-Fa-f]+)>\s*<([\dA-Fa-f]+)>/g)) {
        const chars=pair[2].match(/.{4}/g)??[];
        map.set(pair[1].toUpperCase(),String.fromCharCode(...chars.map(ch=>parseInt(ch,16))));
      }
    }
    fontMaps.set(name.toString(),map);
  }
  const contents=page.node.Contents();
  const streams=contents instanceof PDFArray?contents.asArray().map(ref=>document.context.lookup(ref)).filter((v):v is PDFRawStream=>v instanceof PDFRawStream):
    contents instanceof PDFRawStream?[contents]:[];
  const result:string[]=[];
  for(const stream of streams) {
    const content=Buffer.from(decodePDFRawStream(stream).decode()).toString('ascii');
    let map:Map<string,string>|undefined;
    for(const match of content.matchAll(/(\/[\S]+)\s+[\d.]+\s+Tf|<([\dA-Fa-f]+)>\s*Tj/g)) {
      if(match[1])map=fontMaps.get(match[1]);
      else if(map)result.push((match[2].match(/.{4}/g)??[]).map(g=>map!.get(g.toUpperCase())??'?').join(''));
    }
  }
  return result.join('\n');
}
async function allText(bytes:Uint8Array) {
  const pdf=await PDFDocument.load(bytes);
  return pdf.getPages().map((_,i)=>pdfText(pdf,i)).join('\n');
}

test('screen proxy and production compose the same original colors, alpha, clipping and layering',async t=>{
  const {opts,group,sources}=fixture(t);
  const proxy=await renderScreenProxy(opts.product,opts.project,group,opts.uploadsDir,undefined,256);
  assert.deepEqual([proxy.width,proxy.height],[256,224]);
  const points=[[.9,.2],[.19,.28],[.5,.87],[.15,.85]];
  const expected=[[255,0,0,255],[0,255,0,255],[0,0,0,0],[255,0,0,255]];
  assert.deepEqual(points.map(([x,y])=>pixel(proxy.rgba,proxy.width,proxy.height,x,y)),expected);
  assert.equal(screenGroupCrop(opts.product,opts.project,group)?.marginMm,5);
  const result=await buildExport(opts),p=result.prints[0];
  assert.deepEqual(await pngPixels(p.png,points),expected);
  assert.ok(p.originalPng);
  assert.deepEqual(await pngPixels(p.originalPng,[[.5,.87]]),[[255,0,0,255]]);
  const zip=await JSZip.loadAsync(result.zip);
  assert.equal(zip.file(/^prints\/.+\.png$/).length,1);
  assert.equal(zip.file(/^originals\/layers\/.+\.png$/).length,2);
  assert.ok(!zip.file(/(?:mask|plate)/i).length);
  for(const [file,source] of sources)
    assert.deepEqual(await zip.file('originals/uploads/'+file)!.async('nodebuffer'),source);
  const manifest=JSON.parse(await zip.file('originals/manifest.json')!.async('string'));
  assert.deepEqual(manifest.groups,[group]);
  const colors=JSON.parse(await zip.file('screen-printing.json')!.async('string'));
  assert.deepEqual(colors.groups,[{file:'prints/'+p.name,group}]);
  assert.match(colors.note,/не цветоделённые маски/);
  const pdf=await allText(result.pdf);
  for(const phrase of ['Шелкография · Краски и формы','Белая подложка','TEST RED 001','TEST GREEN 002','#ff0000','#e80022','90,5 %','Форм: 3','Общий тираж форм: 55 шт.','маски форм не сформированы'])
    assert.ok(pdf.includes(phrase),phrase+' not found in PDF');
  const direct=await buildPdf(opts);
  assert.ok((await allText(direct.pdf)).includes('TEST RED 001'));
  // Old planned DTF uses exactly the same artwork; the screen metadata/ink list
  // must not recolor final files or add white underbase into the source artwork.
  const dtf=await buildExport({...opts,price:{price:null,problems:[],warnings:[],dtfGroups:[group]}});
  assert.deepEqual(dtf.prints[0].png,p.png);
  const dtfZip=await JSZip.loadAsync(dtf.zip);
  assert.equal(dtfZip.file('screen-printing.json'),null);
  assert.doesNotMatch(await allText(dtf.pdf),/Шелкография · Краски и формы/);
});

test('tonal form estimate preserves the exposed white base explanation in PDF and ZIP, not mask files',async t=>{
  const {opts,group}=fixture(t);
  const old=group.analysis!;
  group.analysis={...old,mode:'tonal',reason:'Светлые полутона формируются белой подложкой; число форм ориентировочное.',inks:old.inks.map(ink=>ink.role==='underbase'?{...ink,name:'Белая подложка и светлые полутона'}:{...ink,tonalRole:'main'})};
  const result=await buildExport(opts),zip=await JSZip.loadAsync(result.zip);
  const manifest=JSON.parse(await zip.file('screen-printing.json')!.async('string'));
  assert.deepEqual(manifest.groups[0].group.analysis,group.analysis);
  assert.ok(!zip.file(/(?:mask|plate)/i).length);
  const pdf=await allText(result.pdf);
  assert.match(pdf,/Белая подложка и светлые полутона/);
  assert.match(pdf,/Предварительный растровый план/);
  assert.match(pdf,/Основная краска/);
  assert.match(pdf,/Светлые полутона формируются белой подложкой/);
  assert.match(pdf,/маски форм не сформированы/);
});

test('manual screen quote, missing analysis and multi-order snapshot retain original art, never fabricate Pantone',async t=>{
  const {opts,group}=fixture(t);
  const manual={...group,forms:undefined,sharedRunQty:undefined,setupRub:undefined,printRub:undefined,
    analysis:{status:'manual' as const,inks:[],reason:'Нужен образец ткани'}};
  const first:MultiOrderLine={id:'one',product:opts.product,project:opts.project,price:{price:null,problems:['Индивидуально'],warnings:[],screenGroups:[manual]}};
  const second:MultiOrderLine={...first,id:'two',price:{...first.price,screenGroups:[group]}};
  const items=[first,second],snapshot:MultiOrderSnapshot={kind:'multi',draftId:'test',items,totals:aggregateMultiOrder(items)};
  const result=await buildMultiOrderExport({snapshot,pricing:DEFAULT_PRICING,uploadsDir:opts.uploadsDir,order:{id:123,date:'2026-01-01',comment:''}});
  const zip=await JSZip.loadAsync(result.zip);
  const files=zip.file(/\/screen-printing\.json$/);
  assert.equal(files.length,2);
  const a=JSON.parse(await files[0].async('string')),b=JSON.parse(await files[1].async('string'));
  assert.equal(a.groups[0].group.analysis.status,'manual');
  assert.equal(b.groups[0].group.analysis.inks[0].role,'underbase');
  const pdf=await allText(result.pdf);
  assert.match(pdf,/Требуется проверка дизайнером/);
  assert.match(pdf,/Нужен образец ткани/);
  assert.match(pdf,/TEST RED 001/);
});

test('screen proxy rejects missing or oversized sources and validates plan/limit',async t=>{
  const {opts,group}=fixture(t);
  const render=(plan:DtfGroupPlan=group,side:number=512)=>renderScreenProxy(opts.product,opts.project,plan,opts.uploadsDir,undefined,side);
  const defaultProxy=await renderScreenProxy(opts.product,opts.project,group,opts.uploadsDir);
  const explicitDefault=await renderScreenProxy(opts.product,opts.project,group,opts.uploadsDir,undefined,512,{imageSmoothingEnabled:true});
  assert.deepEqual(defaultProxy,explicitDefault);
  const high=await render(group,1024);
  assert.ok(high.width>defaultProxy.width&&high.height>defaultProxy.height);
  assert.ok(high.width<=1024&&high.height<=1024&&high.width*high.height<=1_048_576);
  assert.deepEqual(pixel(high.rgba,high.width,high.height,.5,.87),[0,0,0,0]);
  const maximum=await render({...group,x0:0,y0:0,x1:100,y1:100},1024);
  assert.deepEqual([maximum.width,maximum.height],[1024,1024]);
  assert.equal(maximum.rgba.length,1_048_576*4);
  for(const size of [0,512.5,1025,Infinity])await assert.rejects(render(group,size),/размер копии/);
  await assert.rejects(render({...group,layerIds:['wrong','green']}),/состав нанесения/);
  await assert.rejects(render({...group,size:'L'}),/не совпадает/);
  opts.project.layers[0].srcWidthPx=12000;opts.project.layers[0].srcHeightPx=12000;
  await assert.rejects(render(),/Слишком большое/);
  opts.project.layers[0].srcWidthPx=200;opts.project.layers[0].srcHeightPx=200;
  fs.rmSync(path.join(opts.uploadsDir,red));
  await assert.rejects(render(),/не найден/);
});

test('optional proxy sampling preserves crop and layering, but nearest retains source color detail',async t=>{
  const {opts,group}=fixture(t);
  const canvas=createCanvas(200,200),ctx=canvas.getContext('2d');
  for(let x=0;x<200;x++){
    ctx.fillStyle=x%2?'#ff0000':'#0000ff';ctx.fillRect(x,0,1,200);
  }
  fs.writeFileSync(path.join(opts.uploadsDir,red),canvas.toBuffer('image/png'));
  const render=(imageSmoothingEnabled?:boolean)=>renderScreenProxy(opts.product,opts.project,group,opts.uploadsDir,undefined,64,
    imageSmoothingEnabled===undefined?{}:{imageSmoothingEnabled});
  const ordinary=await render(),smooth=await render(true),nearest=await render(false);
  assert.deepEqual(ordinary,smooth);
  assert.deepEqual([nearest.width,nearest.height],[smooth.width,smooth.height]);
  assert.notDeepEqual(nearest.rgba,smooth.rgba);
  // Sample an interior area of the first layer, away from overlap and clipped boundaries.
  let mixed=0,exact=0;
  for(let x=40;x<58;x++)for(let y=8;y<20;y++){
    const i=(y*nearest.width+x)*4;
    const a=nearest.rgba.subarray(i,i+4),b=smooth.rgba.subarray(i,i+4);
    if(a[3]===255&&a[1]===0&&((a[0]===255&&a[2]===0)||(a[0]===0&&a[2]===255)))exact++;
    if(b[3]===255&&b[0]>0&&b[2]>0)mixed++;
  }
  assert.equal(exact,18*12);
  assert.ok(mixed>0);
  for(const r of [smooth,nearest]){
    assert.deepEqual(pixel(r.rgba,r.width,r.height,.19,.28),[0,255,0,255]);
    assert.deepEqual(pixel(r.rgba,r.width,r.height,.5,.87),[0,0,0,0]);
  }
});

test('optional per-job proxy image cache obeys the 4MP decoded budget across passes',async t=>{
  const {opts,group}=fixture(t);
  for(const [file,size,color] of [[red,1800,'#ff0000'],[green,1000,'#00ff00']] as const){
    const canvas=createCanvas(size,size),ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,size,size);
    fs.writeFileSync(path.join(opts.uploadsDir,file),canvas.toBuffer('image/png'));
    const layer=opts.project.layers.find(l=>l.file===file)!;layer.srcWidthPx=size;layer.srcHeightPx=size;
  }
  const imageCache=new Map<string,Image>();
  const render=(side:number,imageSmoothingEnabled:boolean)=>renderScreenProxy(opts.product,opts.project,group,opts.uploadsDir,undefined,side,
    {imageCache,imageSmoothingEnabled});
  await render(32,true);
  assert.equal(imageCache.size,1);
  const image=[...imageCache.values()][0];
  assert.equal(image.width*image.height,3_240_000);
  await render(64,false);
  assert.deepEqual([...imageCache.values()],[image]);
  // Reusing a decoded source never skips strict metadata and source-file checks.
  opts.project.layers[0].srcWidthPx=12000;opts.project.layers[0].srcHeightPx=12000;
  await assert.rejects(render(32,true),/Слишком большое/);
  opts.project.layers[0].srcWidthPx=1800;opts.project.layers[0].srcHeightPx=1800;
  fs.rmSync(path.join(opts.uploadsDir,red));
  await assert.rejects(render(32,true),/не найден/);
});

test('same composition across sizes keeps one grouped PNG with separate per-size quantities and allocation',async t=>{
  const {opts,group}=fixture(t);
  const piece=opts.product.pieces[0];
  Object.assign(piece,{width:200,height:200,centerlineX:100,contour:[[0,0],[200,0],[200,200],[0,200]]});
  opts.product.sizes=[{name:'M',widthCm:20,lengthCm:20,scale:1},{name:'L',widthCm:30,lengthCm:30,scale:1.5}];
  opts.project.sizeQuantities={M:30,L:25};opts.project.quantity=55;
  // One independent layer gives exactly the same physical format for both
  // sizes although its center changes. Use real typing path, not fake ink.
  opts.project.layers=[{id:'text',pieceId:'front',type:'text',text:'Принт',color:'#ff0000',
    typography:{font:'lobster',align:'center',weight:'normal',italic:false,lineHeight:1.2,letterSpacing:0},
    cx:100,cy:100,width:60,height:40,rotation:0,visible:true}];
  const m:ScreenGroupPlan={...group,layerIndices:[0],layerIds:['text'],x0:70,y0:80,x1:130,y1:120,widthMm:60,heightMm:40,
    members:[{label:'Принт',widthMm:60,heightMm:40}],quantity:30,setupRub:1227.27,printRub:5345.45};
  const l:ScreenGroupPlan={...m,size:'L',x0:120,y0:130,x1:180,y1:170,quantity:25,setupRub:1022.73,printRub:4494.55};
  opts.price={...opts.price,screenGroups:[m,l]};
  const proxy=await renderScreenProxy(opts.product,opts.project,m,opts.uploadsDir);
  const count=proxy.rgba.filter((v,i)=>i%4===3&&v>0).length;
  assert.ok(count>0&&count<proxy.width*proxy.height);
  const result=await buildExport(opts),zip=await JSZip.loadAsync(result.zip);
  assert.equal(zip.file(/^prints\/.+\.png$/).length,1);
  const manifest=JSON.parse(await zip.file('screen-printing.json')!.async('string'));
  assert.equal(manifest.groups.length,2);
  assert.deepEqual(manifest.groups.map((g:{group:ScreenGroupPlan})=>[g.group.size,g.group.quantity]),[['M',30],['L',25]]);
  assert.equal(manifest.groups[0].file,manifest.groups[1].file);
  const text=await allText(result.pdf);
  assert.match(text,/M · 30 шт\., L · 25 шт\./);
  assert.match(text,/Общий тираж форм: 55 шт\./);
  assert.match(text,/На позицию: 55 шт\./);
});
