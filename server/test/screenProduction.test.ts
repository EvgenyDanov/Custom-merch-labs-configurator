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
import {Db} from '../lib/db';
import {orderCaption} from '../lib/telegram';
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

test('mixed production snapshot exports each technique, correct source pixels, price and per-print labels',async t=>{
  const {opts,group,sources}=fixture(t);
  const piece=opts.product.pieces[0];
  Object.assign(piece,{width:200,height:200,centerlineX:100,contour:[[0,0],[200,0],[200,200],[0,200]]});
  opts.product.sizes=[{name:'M',widthCm:20,lengthCm:20,scale:1}];
  const [redLayer,greenLayer]=opts.project.layers;
  Object.assign(redLayer,{cx:30,cy:40,width:20,height:30,application:{technique:'dtf'}});
  Object.assign(greenLayer,{cx:160,cy:40,width:30,height:30,application:{technique:'screen',technology:'plastisol',effects:['foil-gold']}});
  const dtf:DtfGroupPlan={size:'M',pieceId:'front',label:'Слева',format:'A6',layerIds:['red'],layerIndices:[0],x0:20,x1:40,y0:25,y1:55};
  const screen:ScreenGroupPlan={...group,label:'Справа',format:'А4',layerIds:['green'],layerIndices:[1],
    x0:145,x1:175,y0:25,y1:55,widthMm:30,heightMm:30,technologyName:'Пластизоль',
    effects:['foil-gold'],effectNames:['Фольга · золото'],members:[{label:'Зелёный',widthMm:30,heightMm:30}],
    forms:2,setupRub:1500,printRub:7000,
    analysis:{status:'ok',inks:group.analysis!.inks.filter(ink=>ink.sourceHex!=='#ff0000')}};
  opts.price={price:{qty:55,perItem:305,total:16775,garmentTotal:4000,printTotal:12775,
    lines:[{label:'Слева',format:'A6',areaMm2:600,colors:0,perItemRub:105,setupRub:0},
      {label:'Справа',format:'А4',areaMm2:900,colors:2,perItemRub:100,setupRub:1500,screenGroup:{groupIndex:0,runQty:55,forms:2,setupRub:1500}}],
    notes:[]},problems:[],warnings:[],dtfGroups:[dtf],screenGroups:[screen]};
  const result=await buildExport({...opts,includePreview:true,order:{id:123,date:'2026-01-01',comment:''}});
  assert.equal(result.prints.length,2);
  assert.match(result.prints[0].name,/_dtf_/);
  assert.match(result.prints[1].name,/_screen_/);
  assert.deepEqual(await pngPixels(result.prints[0].png,[[.5,.5]]),[[255,0,0,255]]);
  assert.deepEqual(await pngPixels(result.prints[1].png,[[.5,.5]]),[[0,255,0,255]]);
  // Both colors appear in the Telegram preview, not just the screen layer.
  assert.ok(result.preview);
  const image=await loadImage(result.preview!);
  const c=createCanvas(image.width,image.height),ctx=c.getContext('2d');ctx.drawImage(image,0,0);
  const pixels=ctx.getImageData(0,0,image.width,image.height).data;
  let nr=0,ng=0;
  for(let i=0;i<pixels.length;i+=4){
    if(pixels[i]>200&&pixels[i+1]<65&&pixels[i+2]<65)nr++;
    if(pixels[i+1]>200&&pixels[i]<65&&pixels[i+2]<65)ng++;
  }
  assert.ok(nr>500&&ng>500,JSON.stringify({nr,ng}));
  const zip=await JSZip.loadAsync(result.zip);
  assert.equal(zip.file(/^prints\/.+\.png$/).length,2);
  const originals=JSON.parse(await zip.file('originals/manifest.json')!.async('string'));
  assert.deepEqual(originals.groups,[dtf,screen]);
  assert.deepEqual(originals.dtfGroups,[dtf]);assert.deepEqual(originals.screenGroups,[screen]);
  assert.deepEqual(originals.layers.map((l:{layer:Layer})=>l.layer.application),opts.project.layers.map(l=>l.application));
  const mixed=JSON.parse(await zip.file('applications.json')!.async('string'));
  assert.deepEqual(mixed.groups,[{technique:'dtf',file:'prints/'+result.prints[0].name,group:dtf},
    {technique:'screen',file:'prints/'+result.prints[1].name,group:screen}]);
  const screens=JSON.parse(await zip.file('screen-printing.json')!.async('string'));
  assert.deepEqual(screens.groups,[{file:'prints/'+result.prints[1].name,group:screen}]);
  for(const [file,source] of sources)
    assert.deepEqual(await zip.file('originals/uploads/'+file)!.async('nodebuffer'),source);
  const text=(await allText(result.pdf)).replace(/\s+/g,' ');
  for(const phrase of ['ДТФ-печать + Шелкография','Шелкография · Пластизоль','Фольга · золото','TEST GREEN 002','ДТФ-печать · A6','Шелкография · А4'])
    assert.ok(text.includes(phrase),phrase+' not found in PDF');
  assert.doesNotMatch(text,/TEST RED 001/);
  const doc=await PDFDocument.load(result.pdf);
  const pages=doc.getPages().map((_,i)=>pdfText(doc,i));
  const dtfPage=pages.find(page=>page.includes('Нанесение 01'));
  const screenPage=pages.find(page=>page.includes('Нанесение 02'));
  assert.ok(dtfPage?.includes('ДТФ-печать')&&!dtfPage?.includes('Шелкография · Пластизоль'));
  assert.ok(screenPage?.includes('Шелкография · Пластизоль'));
  // Production bytes stay the same as when the two applications are exported
  // separately; preview labels/effects never recolor files for manufacturing.
  const onlyDtf=await buildExport({...opts,price:{price:null,problems:[],warnings:[],dtfGroups:[dtf]}});
  const onlyScreen=await buildExport({...opts,price:{price:null,problems:[],warnings:[],screenGroups:[screen]}});
  assert.deepEqual(result.prints[0].png,onlyDtf.prints[0].png);
  assert.deepEqual(result.prints[1].png,onlyScreen.prints[0].png);
  const pureZip=await JSZip.loadAsync(onlyScreen.zip);
  assert.equal(pureZip.file('applications.json'),null);
  // A damaged snapshot may not print a layer twice across techniques.
  await assert.rejects(buildPdf({...opts,price:{...opts.price,dtfGroups:[{...dtf,layerIds:['green'],layerIndices:[1]}]}}),/состав нанесения/);
  const line:MultiOrderLine={product:opts.product,project:opts.project,price:opts.price,id:'mix'};
  const items=[line],snapshot:MultiOrderSnapshot={kind:'multi',draftId:'mix',items,totals:aggregateMultiOrder(items)};
  assert.equal(snapshot.totals.quantity,55);
  assert.equal(snapshot.totals.total,16775);
  const db=new Db(path.join(opts.uploadsDir,'test-db'));
  try {
    const customer={name:'Тест',phone:'+79000000000',email:'test@example.test',comment:''};
    const singleId=db.insertOrder(opts.project.id,customer,{product:opts.product,project:opts.project,price:opts.price},'2026-01-01');
    const order=db.getOrder(singleId)!;
    assert.equal(order.technique,'ДТФ-печать + Шелкография');
    assert.match(orderCaption(order),/Печать · ДТФ-печать \+ Шелкография/);
    assert.deepEqual(db.getOrderSnapshot(singleId)?.project.layers,opts.project.layers);
    assert.equal(db.getOrderSnapshot(singleId)?.project.technique,SCREEN_NAME);
    const cartId=db.insertOrder('mix',customer,snapshot,'2026-01-01');
    const cartOrder=db.getOrder(cartId)!;
    assert.equal(cartOrder.items?.[0].technique,'ДТФ-печать + Шелкография');
    assert.match(orderCaption(cartOrder),/Нанесение · ДТФ-печать \+ Шелкография/);
  } finally {db.close();}
  const cart=await buildMultiOrderExport({snapshot,pricing:opts.pricing,uploadsDir:opts.uploadsDir,
    includePreview:true,order:{id:123,date:'2026-01-01',comment:''}});
  assert.ok(cart.preview);
  const cartZip=await JSZip.loadAsync(cart.zip);
  const cartManifest=JSON.parse(await cartZip.file('manifest.json')!.async('string'));
  assert.equal(cartManifest.items[0].technique,'ДТФ-печать + Шелкография');
  assert.equal(cartZip.file(/\/prints\/.+\.png$/).length,2);
  assert.equal(cartZip.file(/\/applications\.json$/).length,1);
  assert.match(await allText(cart.pdf),/ДТФ-печать \+ Шелкография/);
});

test('mixed size range reuses stable DTF/screen files but retains each size plan and quantity',async t=>{
  const {opts,group}=fixture(t);
  const piece=opts.product.pieces[0];
  Object.assign(piece,{width:200,height:200,centerlineX:100,contour:[[0,0],[200,0],[200,200],[0,200]]});
  opts.product.sizes=[{name:'M',widthCm:20,lengthCm:20,scale:1},{name:'L',widthCm:30,lengthCm:30,scale:1.5}];
  opts.project.sizeQuantities={M:30,L:25};opts.project.quantity=55;
  Object.assign(opts.project.layers[0],{cx:30,cy:40,width:20,height:30,application:{technique:'dtf'}});
  Object.assign(opts.project.layers[1],{cx:160,cy:40,width:30,height:30,application:{technique:'screen',technology:'plastisol',effects:[]}});
  const dtf:DtfGroupPlan={size:'M',pieceId:'front',label:'Слева',format:'A6',layerIds:['red'],layerIndices:[0],x0:20,x1:40,y0:25,y1:55};
  const screen:ScreenGroupPlan={...group,label:'Справа',format:'А4',layerIds:['green'],layerIndices:[1],
    x0:145,x1:175,y0:25,y1:55,widthMm:30,heightMm:30,members:[{label:'Зелёный',widthMm:30,heightMm:30}],
    quantity:30,setupRub:1227.27,printRub:5345.45};
  const dtfL={...dtf,size:'L',x0:35,x1:55,y0:45,y1:75};
  const screenL={...screen,size:'L',quantity:25,x0:225,x1:255,y0:45,y1:75,setupRub:1022.73,printRub:4494.55};
  opts.price={...opts.price,dtfGroups:[dtf,dtfL],screenGroups:[screen,screenL]};
  const result=await buildExport(opts),zip=await JSZip.loadAsync(result.zip);
  assert.equal(zip.file(/^prints\/.+\.png$/).length,2);
  const mixed=JSON.parse(await zip.file('applications.json')!.async('string')).groups;
  assert.equal(mixed.length,4);
  assert.deepEqual(mixed.map((g:{technique:string;group:DtfGroupPlan})=>[g.technique,g.group.size]),[['dtf','M'],['screen','M'],['dtf','L'],['screen','L']]);
  assert.equal(mixed[0].file,mixed[2].file);
  assert.equal(mixed[1].file,mixed[3].file);
  assert.deepEqual(mixed.filter((g:{technique:string})=>g.technique==='screen').map((g:{group:ScreenGroupPlan})=>g.group.quantity),[30,25]);
  const screens=JSON.parse(await zip.file('screen-printing.json')!.async('string')).groups;
  assert.deepEqual(screens.map((g:{group:ScreenGroupPlan})=>[g.group.size,g.group.quantity]),[['M',30],['L',25]]);
});

test('scoped finish production references preserve clipped source artwork and freeze the selected color masks',async t=>{
  const {opts,group,sources}=fixture(t);
  const legacy=await buildExport(opts);
  group.colorEffects=[{effectId:'puff',mode:'modify',colors:['#ff0000']},{effectId:'foil-silver',mode:'replace',colors:['#00ff00']}];
  group.effectOperations=[
    {effectId:'puff',name:'Пафф',mode:'modify',colors:['#ff0000'],formsAdded:0,formsRemoved:0,extraForms:0,merged:false},
    {effectId:'foil-silver',name:'Фольга · Серебро',mode:'replace',colors:['#00ff00'],formsAdded:1,formsRemoved:1,extraForms:0,merged:false}
  ];
  group.formBreakdown={original:3,underbase:1,ordinary:1,replaced:1,replacement:1,overlay:0,extra:0,total:3};
  group.effectNames=['Пафф','Фольга · Серебро'];
  const result=await buildExport(opts);
  assert.deepEqual(result.prints[0].png,legacy.prints[0].png,'reference masks must not recolor the production artwork');
  const zip=await JSZip.loadAsync(result.zip);
  const manifest=JSON.parse(await zip.file('screen-printing.json')!.async('string'));
  assert.match(manifest.effectRegionsNote,/справочные маски/);
  const references=manifest.groups[0].effectRegions;
  assert.equal(references.length,2);
  assert.deepEqual(manifest.groups[0].group.effectOperations,group.effectOperations);
  assert.deepEqual(manifest.groups[0].group.formBreakdown,group.formBreakdown);
  const points=[[.9,.2],[.19,.28],[.5,.87],[.15,.85]];
  const redMask=await zip.file(references[0].file)!.async('nodebuffer');
  const greenMask=await zip.file(references[1].file)!.async('nodebuffer');
  assert.deepEqual((await pngPixels(redMask,points)).map(p=>p[3]),[255,0,0,255]);
  assert.deepEqual((await pngPixels(greenMask,points)).map(p=>p[3]),[0,255,0,0]);
  for(const [file,source] of sources)
    assert.deepEqual(await zip.file('originals/uploads/'+file)!.async('nodebuffer'),source);
  const text=(await allText(result.pdf)).replace(/\s+/g,' ');
  for(const phrase of ['Спецэффекты по областям','Пафф · Добавка к краске','Фольга · Серебро · Вместо краски','#ff0000','#00ff00','До эффектов: 3; после: 3','не фотоплёнка','заменяется эффектом'])
    assert.ok(text.includes(phrase),phrase+' not found in PDF');
  const direct=await buildPdf(opts);
  assert.match(await allText(direct.pdf),/Спецэффекты по областям/);
  const items:MultiOrderLine[]=[{id:'one-scope',product:opts.product,project:opts.project,price:opts.price}];
  const snapshot:MultiOrderSnapshot={kind:'multi',draftId:'scope',items,totals:aggregateMultiOrder(items)};
  const multi=await buildMultiOrderExport({snapshot,pricing:opts.pricing,uploadsDir:opts.uploadsDir,order:{id:5,date:'2026-01-01',comment:''}});
  const multiZip=await JSZip.loadAsync(multi.zip);
  const multiManifest=JSON.parse(await multiZip.file('manifest.json')!.async('string'));
  const folder=multiManifest.items[0].folder;
  const inner=JSON.parse(await multiZip.file(folder+'/screen-printing.json')!.async('string'));
  assert.deepEqual(inner.groups[0].group.effectOperations,group.effectOperations);
  assert.deepEqual(await multiZip.file(folder+'/'+inner.groups[0].effectRegions[0].file)!.async('nodebuffer'),redMask);
  assert.match(await allText(multi.pdf),/Спецэффекты по областям/);
});

test('shared white is one row in PDF and ZIP, original white art remains selectable in reference masks',async t=>{
  const {opts,group}=fixture(t);
  const c=createCanvas(200,200),ctx=c.getContext('2d');ctx.fillStyle='#ffffff';ctx.fillRect(0,0,200,200);
  fs.writeFileSync(path.join(opts.uploadsDir,green),c.toBuffer('image/png'));
  const proxy=await renderScreenProxy(opts.product,opts.project,group,opts.uploadsDir,undefined,256);
  const {analyzeScreenRgba}=await import('../../shared/screenAnalysis');
  group.analysis=analyzeScreenRgba(proxy.rgba,proxy.width,proxy.height,{fabricHex:'#000000',technology:'plastisol',maxForms:6,book:[{name:'Red',hex:'#ff0000'}]});
  assert.equal(group.analysis.inks.length,2,JSON.stringify(group.analysis));
  assert.equal(group.analysis.inks[0].whiteArtwork?.sourceHex,'#ffffff');
  group.forms=2;
  const result=await buildExport(opts),zip=await JSZip.loadAsync(result.zip),pdf=await allText(result.pdf);
  assert.match(pdf,/Белая подложка и белый цвет/);assert.match(pdf,/Форм: 2/);
  const manifest=JSON.parse(await zip.file('screen-printing.json')!.async('string'));
  assert.deepEqual(manifest.groups[0].group.analysis,group.analysis);
  assert.deepEqual(await pngPixels(result.prints[0].png,[[.9,.2],[.19,.28],[.5,.87]]),[[255,0,0,255],[255,255,255,255],[0,0,0,0]]);
  assert.ok(result.prints[0].palette?.includes('#ffffff'));
  const {planScopedScreenEffects}=await import('../../shared/screenPricing');
  const {defaultScreenSettings}=await import('../../shared/screenSettings');
  const s=defaultScreenSettings();s.effects.forEach(e=>{e.autoQuote=true;e.extraForms=0;});
  const scope=planScopedScreenEffects(s,'plastisol',[],[{effectId:'gel',mode:'overlay',colors:['#ffffff']}],group.analysis);
  assert.ok(scope.ok);group.effectOperations=scope.plan.effectOperations;group.formBreakdown=scope.plan.formBreakdown;group.forms=3;
  const scoped=await buildExport(opts),z=await JSZip.loadAsync(scoped.zip);
  const m=JSON.parse(await z.file('screen-printing.json')!.async('string'));
  const reference=m.groups[0].effectRegions[0];
  const pic=await z.file(reference.file)!.async('nodebuffer');
  assert.deepEqual(await pngPixels(pic,[[.9,.2],[.19,.28],[.5,.87]]),[[0,0,0,0],[0,0,0,255],[0,0,0,0]]);
});

test('photo-review tech card labels unconfirmed color references and suppresses physical plate claims',async t=>{
  const {opts,group}=fixture(t);
  group.analysis={...group.analysis!,status:'manual',reviewCodes:['photo'],reason:'Полноцветное изображение: требуется отдельное цветоделение.'};
  delete group.forms;delete group.setupRub;delete group.printRub;
  group.colorEffects=[{effectId:'foil-silver',mode:'replace',colors:['#00ff00']}];
  group.effectOperations=[{effectId:'foil-silver',name:'Фольга · Серебро',mode:'replace',colors:['#00ff00'],formsAdded:1,formsRemoved:1,extraForms:0,merged:false}];
  const result=await buildExport(opts),zip=await JSZip.loadAsync(result.zip);
  const manifest=JSON.parse(await zip.file('screen-printing.json')!.async('string')).groups[0];
  assert.deepEqual(manifest.group.analysis,group.analysis);
  assert.equal(manifest.group.forms,undefined);
  assert.equal(manifest.group.formBreakdown,undefined);
  assert.ok(manifest.effectRegions.length===1,'исходная область доступна для ручной проверки');
  const text=(await allText(result.pdf)).replace(/\s+/g,' ');
  for(const phrase of ['Полноцветное изображение: требуется отдельное цветоделение','Формы: уточнить','Цветовой ориентир / Pantone','Формы уточнит технолог','Фольга · Серебро'])
    assert.ok(text.includes(phrase),phrase+' not found in PDF');
  assert.doesNotMatch(text,/Форм: [0-9+]|Оценка форм: \d|До эффектов: \d/);
});

test('unconfirmed oversized tonal reference palette offers nonnumeric DTF guidance without tariff or physical form claim in the saved export',async t=>{
  const {opts,group}=fixture(t);
  const {calcScreenOrder}=await import('../../shared/screenPricing');
  const {defaultScreenSettings}=await import('../../shared/screenSettings');
  const {screenDtfReviewGroup}=await import('../../web/src/screenPrintingClient');
  const settings=defaultScreenSettings();settings.enabled=true;settings.book=[{name:'Red',hex:'#ff0000'},{name:'Green',hex:'#00ff00'}];
  // A diagnostic may retain many reference colors. They are not confirmed
  // physical plates, even if an earlier cached group had a numeric estimate.
  const source=group.analysis!;
  const references=Array.from({length:14},(_,i)=>{
    const sourceHex='#'+(0x304060+i*0x080503).toString(16).padStart(6,'0');
    return {...source.inks[1],sourceHex,hex:sourceHex,name:'Reference '+i,coverage:0};
  });
  group.analysis={...source,inks:[...source.inks,...references],status:'manual',mode:'tonal',reviewCodes:['complex'],formCountsUnconfirmed:true,reason:'Цветовые ориентиры, количество форм уточнит технолог.'};
  assert.equal(group.analysis.inks.length,17);
  group.hasVisibleArtwork=true;
  group.formLimit={estimatedForms:17,maxForms:6,atLeast:false}; // deliberately stale input, must be cleared
  opts.product.screenPrinting={enabled:true};
  const priced=calcScreenOrder([{id:'p',product:opts.product,project:opts.project,planning:{groups:[group],problems:[],warnings:[]},dtf:null}],DEFAULT_PRICING,settings).get('p')!;
  const frozen=priced.screenGroups![0];
  assert.equal(priced.price,null);
  for(const field of ['forms','formLimit','formBreakdown','setupRub','printRub','minimumAdjustmentRub','sharedRunQty'] as const)assert.equal(frozen[field],undefined,field);
  assert.deepEqual(frozen.analysis?.inks,group.analysis.inks);
  assert.deepEqual(screenDtfReviewGroup(priced.screenGroups,opts.project,6),{group:frozen,reason:'complex-references'});
  assert.ok(priced.problems.some(p=>p.includes('количество форм уточнит технолог')));

  const result=await buildExport({...opts,price:priced}),zip=await JSZip.loadAsync(result.zip);
  const manifest=JSON.parse(await zip.file('screen-printing.json')!.async('string'));
  assert.ok(manifest.unconfirmedFormNote);
  assert.deepEqual(manifest.groups[0].group.analysis,frozen.analysis);
  for(const field of ['forms','formLimit','formBreakdown','setupRub','printRub','minimumAdjustmentRub','sharedRunQty'])assert.equal(manifest.groups[0].group[field],undefined,field);
  const text=(await allText(result.pdf)).replace(/\s+/g,' ');
  for(const phrase of ['Требуется проверка дизайнером','Формы: уточнить','Цветовой ориентир / Pantone'])assert.ok(text.includes(phrase),phrase);
  assert.doesNotMatch(text,/Форм: [0-9+]|Оценка форм: \d|До эффектов: \d|Формы \(доля\):|Итого печать с формами:/);
});
