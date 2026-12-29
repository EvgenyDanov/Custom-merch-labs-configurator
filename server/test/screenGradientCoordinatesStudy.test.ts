import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {inspectV5VectorDocument} from '../lib/screenV5VectorDocument';

import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';import {once} from 'node:events';import type {AddressInfo} from 'node:net';
import {createApp} from '../app';import {DTF_NAME} from '../../shared/dtf';import {defaultScreenSettings,SCREEN_NAME} from '../../shared/screenSettings';import {DEFAULT_PRICING} from '../lib/defaultPricing';import {screenSourceInks} from '../../shared/screenAnalysis';import type {PriceResponse} from '../../shared/types';

const opt={fractionalPaintOpacity:true,singleInkGradient:true};
const rgb='#3c986b',accent='#c4442e';
const stops='<stop offset="0" stop-color="'+rgb+'" stop-opacity="1"/><stop offset="0.35" stop-color="'+rgb+'" stop-opacity="0.87"/><stop offset="100%" stop-color="'+rgb+'" stop-opacity="0.03"/>';
const gradient=(element:string,attrs:string)=>'<'+element+' id="paint" '+attrs+'>'+stops+'</'+element+'>';
const svg=(g:string,shape='<rect x="7" y="5" width="100" height="48" fill="url(#paint)"/><circle cx="115" cy="72" r="13" fill="'+accent+'"/>',w=128,h=96)=>'<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'"><defs>'+g+'</defs>'+shape+'</svg>';
const cases=[
 ['default-horizontal',gradient('linearGradient','')],
 ['bbox-diagonal',gradient('linearGradient','gradientUnits="objectBoundingBox" x1="0%" y1="0.15" x2="95%" y2="0.85"')],
 ['viewport-vertical',gradient('linearGradient','gradientUnits="userSpaceOnUse" x1="0%" y1="0%" x2="0%" y2="90%"')],
 ['bbox-default-radial',gradient('radialGradient','')],
 ['bbox-shifted-radial',gradient('radialGradient','gradientUnits="objectBoundingBox" cx="0.28" cy="60%" r="80%" fx="28%" fy=".6"')],
 ['viewport-radial',gradient('radialGradient','gradientUnits="userSpaceOnUse" cx="40%" cy="35%" r="48%"')],
 ['absolute-radial',gradient('radialGradient','gradientUnits="userSpaceOnUse" cx="48" cy="22" r="49" fx="48" fy="22"')],
 ['legacy-linear',gradient('linearGradient','gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="128" y2="0"')],
] as const;
async function pixels(raw:string){const img=await loadImage(Buffer.from(raw));const c=createCanvas(img.width,img.height),ctx=c.getContext('2d');ctx.drawImage(img,0,0);return ctx.getImageData(0,0,img.width,img.height).data;}
test('bounded authored single-ink default/percent/bbox/concentric radial coordinates retain geometry in actual native raster recolor',async()=>{
 for(const [name,g] of cases){
  const raw=svg(g),doc=inspectV5VectorDocument(Buffer.from(raw),opt);assert.equal(doc.singleInkGradient,true,name);assert.deepEqual(doc.paints.map(p=>p.sourceHex),[rgb,accent],name);
  assert.throws(()=>inspectV5VectorDocument(Buffer.from(raw),{fractionalPaintOpacity:true}),name);
  const original=await pixels(raw),canonical=await pixels(doc.canonical);
  assert.deepEqual(original,canonical,name+' canonical');
  const masks=await Promise.all([rgb,accent].map(hex=>pixels(doc.recolor(c=>c===hex?'#ffffff':'#000000'))));
  let maxAlpha=0,maxPremul=0,strong=[0,0],vary=new Set<number>();
  const colors=[[60,152,107],[196,68,46]];
  for(let i=0;i<original.length;i+=4){
   const a=original[i+3];maxAlpha=Math.max(maxAlpha,...masks.map(m=>Math.abs(a-m[i+3])));
   const weights=masks.map(m=>m[i]*m[i+3]/255);
   for(let j=0;j<2;j++)strong[j]=Math.max(strong[j],weights[j]);
   for(let z=0;z<3;z++)maxPremul=Math.max(maxPremul,Math.abs(original[i+z]*a/255-(colors[0][z]*weights[0]+colors[1][z]*weights[1])/255));
   if(weights[0]>0)vary.add(Math.round(weights[0]));
  }
  assert.ok(strong.every(x=>x>127.5)&&vary.size>10,name+' visibility/density: '+strong);
  assert.ok(maxAlpha<=1&&maxPremul<=7,name+' replay '+maxAlpha+'/'+maxPremul);
 }
});
test('new paint-server subset refuses invalid, mixed RGB, external, CSS, transforms, nonconcentric, ambiguous and overbudget markup',()=>{
 const g=cases[1][1],rad=cases[4][1],raw=svg(g);
 const bad=[
  raw.replace('id="paint"',''),raw.replace('id="paint"','id="paint" href="#other"'),raw.replace('linearGradient id','linearGradient gradientTransform="scale(2)" id'),
  raw.replace('linearGradient id','linearGradient spreadMethod="reflect" id'),raw.replace('linearGradient id','linearGradient style="color-interpolation:linearRGB" id'),
  raw.replace('stop-opacity="0.03"','stop-opacity="0.03" style="stop-color:red"'),raw.replace('stop-opacity="0.03"','stop-opacity="0.03"').replace('stop-color="'+rgb+'" stop-opacity="0.03"','stop-color="'+accent+'" stop-opacity="0.03"'),
  raw.replace('stop-opacity="1"','stop-opacity=".3"').replace('stop-opacity="0.87"','stop-opacity=".4"'),
  raw.replace('x2="95%"','x2="101%"'),raw.replace('x2="95%"','x2="-0.2"'),raw.replace('x2="95%"','x2="0%"').replace('y2="0.85"','y2="15%"'),
  raw.replace('fill="url(#paint)"','style="fill:url(#paint)"'),raw.replace('x="7"','x="7" transform="translate(2)"'),raw.replace('<defs>','<defs id="paint">'),
  raw.replace('fill="url(#paint)"','fill="url(https://example.invalid/x)"'),raw.replace('fill="url(#paint)"','fill="url(#missing)"'),raw.replace('fill="url(#paint)"','fill="'+rgb+'"'),
  svg(rad.replace('r="80%"','r="0"')),svg(rad.replace('r="80%"','r="0.9" fr="0.1"')),svg(rad.replace('fx="28%"','fx="0.2"')),
  svg(cases[2][1].replace('y2="90%"','y2="86"')),svg(g,undefined,1024,512),
  raw.replace('</defs>','<pattern id="other"/></defs>'),raw.replace('</defs>','<g/></defs>'),raw.replace('<defs>','<g><defs>').replace('</defs>','</defs></g>'),
  raw.replace('fill="url(#paint)"','fill="url(#paint)" id="paint"'),raw.replace('fill="url(#paint)"','fill="none" stroke="url(#paint)"'),
 ];
 for(const s of bad)assert.throws(()=>inspectV5VectorDocument(Buffer.from(s),opt),s);
});

const palette=['#a13729','#2d639a','#63823b','#bfa476','#703f93','#c74d7b','#168d90'];
function stripes(n:number){
 const defs=palette.slice(0,n).map((hex,i)=>{const t=i%2?'radialGradient':'linearGradient';return '<'+t+' id="g'+i+'"><stop offset="0" stop-color="'+hex+'" stop-opacity="1"/><stop offset="34%" stop-color="'+hex+'" stop-opacity=".91"/><stop offset="100%" stop-color="'+hex+'" stop-opacity=".22"/></'+t+'>';});
 const rects=palette.slice(0,n).map((_,i)=>'<rect x="0" y="'+i*40+'" width="280" height="40" fill="url(#g'+i+')"/>');
 return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="280" height="'+n*40+'" viewBox="0 0 280 '+n*40+'"><defs>'+defs.join('')+'</defs>'+rects.join('')+'</svg>');
}
test('actual upload and price: default radial/linear authored opacity counts, including true overcap',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-grad-proof-'));const token='strict-gradient-test',app=createApp({dataDir:dir,adminToken:token}),server=app.app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.close();app.close();fs.rmSync(dir,{recursive:true,force:true});});const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function send<T>(target:string,body:unknown,method='POST',admin=false):Promise<T>{const r=await fetch(url+target,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':token}:{})},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;}
 const settings=defaultScreenSettings();settings.enabled=true;settings.maxForms=6;settings.book=[...palette,'#ffffff','#191919'].map((hex,i)=>({name:'Ink '+i,hex}));await send('/api/admin/screen-printing',{settings},'PUT',true);
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
 const product={id:crypto.randomUUID(),name:'Тест',status:'draft' as const,version:0,patternId:'',productMode:'apparel' as const,sizeMode:'apparel' as const,printPricing:'dtf' as const,screenPrinting:{enabled:true},baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[DTF_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,garmentRates:[100,90,80,70],createdAt:'2026-01-01',updatedAt:'2026-01-01'};app.db.insertProduct(product);const pub=app.db.publishProduct(product,product.createdAt);
 for(const [n,color] of [[5,'#191919'],[7,'#ffffff']] as const){
  const svg=stripes(n),form=new FormData();form.set('file',new Blob([new Uint8Array(svg)],{type:'image/svg+xml'}),'art.svg');const res=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await res.json();assert.equal(res.status,200,JSON.stringify(u));assert.equal(u.trimmed,false);const stored=path.join(app.db.uploadsDir,u.file);assert.deepEqual(fs.readFileSync(stored),svg);
  const layer={id:crypto.randomUUID(),pieceId:'front',type:'image',file:u.file,cx:200,cy:200,width:220,height:220*u.heightPx/u.widthPx,rotation:0,visible:true,srcWidthPx:u.widthPx,srcHeightPx:u.heightPx,application:{technique:'screen',technology:'plastisol'}};
  const q=await send<PriceResponse>('/api/price',{productId:product.id,productVersion:pub.version,size:'M',quantity:55,color,technique:SCREEN_NAME,layers:[layer]});const group=q.screenGroups?.[0];assert.ok(group?.analysis);assert.equal(group.analysis.formCountsUnconfirmed,undefined);assert.deepEqual(screenSourceInks(group.analysis.inks).map(c=>c.sourceHex).sort(),palette.slice(0,n).sort());if(n===5){assert.equal(group.forms,6);assert.ok(q.price);}else{assert.deepEqual(group.formLimit,{estimatedForms:7,maxForms:6,atLeast:false});assert.ok(!q.price);}assert.deepEqual(fs.readFileSync(stored),svg);
 }
});
