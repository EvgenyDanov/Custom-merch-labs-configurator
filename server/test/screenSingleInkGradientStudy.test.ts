import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';import {once} from 'node:events';import type {AddressInfo} from 'node:net';
import {createApp} from '../app';import {DTF_NAME} from '../../shared/dtf';import {defaultScreenSettings,SCREEN_NAME} from '../../shared/screenSettings';import {DEFAULT_PRICING} from '../lib/defaultPricing';import {screenSourceInks} from '../../shared/screenAnalysis';import type {PriceResponse} from '../../shared/types';
import {inspectV5VectorDocument} from '../lib/screenV5VectorDocument';
const src=`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="192" viewBox="0 0 256 192"><defs><linearGradient id="g0" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="256" y2="0"><stop offset="0%" stop-color="#b13322" stop-opacity="1"/><stop offset="100%" stop-color="#b13322" stop-opacity="0"/></linearGradient></defs><rect x="0" y="0" width="256" height="96" fill="url(#g0)"/><rect x="0" y="96" width="256" height="96" fill="#245690"/></svg>`;
const opt={fractionalPaintOpacity:true,singleInkGradient:true};
test('one authored RGB with changing alpha is a single gradient paint, recolor preserves stop geometry and opacity',()=>{
 const doc=inspectV5VectorDocument(Buffer.from(src),opt);assert.deepEqual(doc.paints.map(p=>p.sourceHex),['#b13322','#245690']);assert.equal(doc.fractionalPaintOpacity,true);
 const mask=doc.recolor(c=>c==='#b13322'?'#ffffff':'#000000');assert.match(mask,/fill="url\(#g0\)"/);assert.match(mask,/stop-color="#ffffff" stop-opacity="0"/);assert.match(mask,/fill="#000000"/);
 assert.throws(()=>inspectV5VectorDocument(Buffer.from(src),{fractionalPaintOpacity:true}),'opt-in mandatory');
});
test('different gradient stop paints, weak opacity, arbitrary defs, links, duplicate id and transforms all fail closed',()=>{
 for(const raw of [src.replace('stop-color="#b13322" stop-opacity="0"','stop-color="#443322" stop-opacity="0"'),src.replace('stop-opacity="1"','stop-opacity="0.5"'),src.replace('id="g0"','id="g0" href="#g0"'),src.replace('gradientUnits=','gradientTransform="scale(1)" gradientUnits='),src.replace('fill="#245690"','fill="#245690" id="g0"'),src.replace('offset="100%"','offset="0%"'),src.replace('fill="url(#g0)"','fill="#b13322"'),src.replace('offset="100%"','offset="110%"'),src.replace('</defs>','<linearGradient id="bad"/></defs>')])assert.throws(()=>inspectV5VectorDocument(Buffer.from(raw),opt));
});

const palette=['#ab3427','#245d91','#638f38','#d2b88a','#704c92','#c75485','#16a6a0'];
function stripes(n:number){const w=256,h=192,defs:string[]=[],rects:string[]=[];for(let i=0;i<n;i++){
 const c=palette[i],y=i*h/n,end=(i+1)*h/n;
 if(i%2===0){defs.push(`<linearGradient id="g${i}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="256" y2="0"><stop offset="0" stop-color="${c}" stop-opacity="1"/><stop offset="0.4" stop-color="${c}" stop-opacity="0.58"/><stop offset="1" stop-color="${c}" stop-opacity="0.15"/></linearGradient>`);}
 rects.push(`<rect x="0" y="${y}" width="${w}" height="${end-y}" fill="${i%2===0?'url(#g'+i+')':c}"/>`);
}return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="192" viewBox="0 0 256 192"><defs>${defs.join('')}</defs>${rects.join('')}</svg>`);}
test('actual upload and price: one literal ink per varying opacity gradient, cap remains independent',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-grad-proof-'));const token='strict-gradient-test',app=createApp({dataDir:dir,adminToken:token}),server=app.app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.close();app.close();fs.rmSync(dir,{recursive:true,force:true});});const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function send<T>(target:string,body:unknown,method='POST',admin=false):Promise<T>{const r=await fetch(url+target,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':token}:{})},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;}
 const settings=defaultScreenSettings();settings.enabled=true;settings.maxForms=6;settings.book=[...palette,'#ffffff','#191919'].map((hex,i)=>({name:'Ink '+i,hex}));await send('/api/admin/screen-printing',{settings},'PUT',true);
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
 const product={id:crypto.randomUUID(),name:'Тест',status:'draft' as const,version:0,patternId:'',productMode:'apparel' as const,sizeMode:'apparel' as const,printPricing:'dtf' as const,screenPrinting:{enabled:true},baseSize:'M',pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[DTF_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,garmentRates:[100,90,80,70],createdAt:'2026-01-01',updatedAt:'2026-01-01'};app.db.insertProduct(product);const pub=app.db.publishProduct(product,product.createdAt);
 for(const [n,color] of [[5,'#ffffff'],[7,'#191919']] as const){
  const svg=stripes(n),form=new FormData();form.set('file',new Blob([new Uint8Array(svg)],{type:'image/svg+xml'}),'art.svg');const res=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await res.json();assert.equal(res.status,200,JSON.stringify(u));assert.equal(u.trimmed,false);const stored=path.join(app.db.uploadsDir,u.file);assert.deepEqual(fs.readFileSync(stored),svg);
  const layer={id:crypto.randomUUID(),pieceId:'front',type:'image',file:u.file,cx:200,cy:200,width:220,height:165,rotation:0,visible:true,srcWidthPx:256,srcHeightPx:192,application:{technique:'screen',technology:'plastisol'}};
  const q=await send<PriceResponse>('/api/price',{productId:product.id,productVersion:pub.version,size:'M',quantity:55,color,technique:SCREEN_NAME,layers:[layer]});const group=q.screenGroups?.[0];assert.ok(group?.analysis);assert.equal(group.analysis.formCountsUnconfirmed,undefined);assert.deepEqual(screenSourceInks(group.analysis.inks).map(c=>c.sourceHex).sort(),palette.slice(0,n).sort());if(n===5){assert.equal(group.forms,5);assert.ok(q.price);}else{assert.deepEqual(group.formLimit,{estimatedForms:8,maxForms:6,atLeast:false});assert.ok(!q.price);}assert.deepEqual(fs.readFileSync(stored),svg);
 }
 // White remains an actual artwork color on white, and shares the existing
 // white underbase on dark: an opacity gradient does not create extra forms.
 const white=Buffer.from(stripes(2).toString().replaceAll(palette[0],'#ffffff'));
 const wf=new FormData();wf.set('file',new Blob([new Uint8Array(white)],{type:'image/svg+xml'}),'white.svg');const wr=await fetch(url+'/api/uploads',{method:'POST',body:wf}),wu=await wr.json();assert.equal(wr.status,200,JSON.stringify(wu));assert.equal(wu.trimmed,false);
 for(const color of ['#ffffff','#191919']){const layer={id:crypto.randomUUID(),pieceId:'front',type:'image',file:wu.file,cx:200,cy:200,width:220,height:165,rotation:0,visible:true,srcWidthPx:256,srcHeightPx:192,application:{technique:'screen',technology:'plastisol'}};const q=await send<PriceResponse>('/api/price',{productId:product.id,productVersion:pub.version,size:'M',quantity:55,color,technique:SCREEN_NAME,layers:[layer]});const g=q.screenGroups?.[0];assert.ok(g?.analysis);assert.equal(g.forms,2);assert.ok(q.price);assert.deepEqual(screenSourceInks(g.analysis.inks).map(c=>c.sourceHex).sort(),[palette[1],'#ffffff'].sort());if(color==='#191919')assert.ok(g.analysis.inks.some(ink=>ink.role==='underbase'&&!!ink.whiteArtwork));}
 assert.deepEqual(fs.readFileSync(path.join(app.db.uploadsDir,wu.file)),white);
});
