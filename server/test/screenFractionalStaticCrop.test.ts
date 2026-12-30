import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {loadImage} from '@napi-rs/canvas';
import {createApp} from '../app';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME,defaultScreenSettings} from '../../shared/screenSettings';
import {DTF_NAME} from '../../shared/dtf';
import {screenSourceInks} from '../../shared/screenAnalysis';
import {inspectV5VectorDocument} from '../lib/screenV5VectorDocument';
import {normalizedScreenStaticVectorCropEnvelope} from '../lib/screenEmbeddedPng';
import {trimPrint} from '../lib/trimPrint';
import {renderScreenProxy} from '../lib/export';
import {planScreenGroups} from '../../shared/screenPricing';
import type {Layer,Product,Project,PriceResponse} from '../../shared/types';
const svg=(body:string,attrs='width="300" height="240" viewBox="0 0 300 240"')=>Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`);
const neutral='<rect x="20" y="22" width="260" height="196" rx="22" fill="#383838" fill-opacity="0.59"/><rect x="36" y="38" width="100" height="163" rx="18" fill="#9e9a90" fill-opacity="0.83"/><rect x="164" y="38" width="100" height="163" rx="18" fill="#a19d93" opacity="0.92"/>';
const tabs=['#cb3c45','#2a5587','#e4ad43','#467c51','#72558c','#b185b5'];
const tabBody=tabs.map((k,i)=>`<circle cx="${38+60*i}" cy="${i%2?145:70}" r="22" fill="${k}" opacity="${i%2?1:.71}"/>`).join('');

test('static vector crop proof preserves bounded literal leaf opacity while other paint models remain unsupported',()=>{
 const o={staticSourceViewport:{width:300,height:240},fractionalPaintOpacity:true};
 const d=inspectV5VectorDocument(svg(neutral),o);assert.equal(d.fractionalPaintOpacity,true);assert.deepEqual(d.paints.map(p=>p.sourceHex).sort(),['#383838','#9e9a90','#a19d93']);
 assert.throws(()=>inspectV5VectorDocument(svg(neutral),{staticSourceViewport:o.staticSourceViewport}),/fractional-opacity/);
 for(const body of [neutral.replace('0.59','0.49'),`<g opacity="0.8">${neutral}</g>`,neutral.replace('fill-opacity="0.59"','style="fill-opacity:0.59"')])assert.throws(()=>inspectV5VectorDocument(svg(body),o),/fractional-opacity|static-viewport-style/);
 assert.throws(()=>inspectV5VectorDocument(svg(neutral),{...o,singleInkGradient:true}),/static-viewport-paint-server/);
});

test('actual upload of transparent-margin layer-opacity SVG recovers the same proven inks and quote as its tight viewBox, including white base and cap',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-static-fractional-api-')),token='static-fractional-test-token',app=createApp({dataDir:dir,adminToken:token});const server=app.app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.close();app.close();fs.rmSync(dir,{recursive:true,force:true});});
 const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function json<T>(endpoint:string,body:unknown,method='POST',admin=false):Promise<T>{const r=await fetch(url+endpoint,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':token}:{})},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;}
 const settings=defaultScreenSettings();settings.enabled=true;settings.maxForms=6;settings.book=['#383838','#9e9a90','#a19d93',...tabs,'#ffffff','#191919'].map((hex,i)=>({name:'Test '+i,hex}));await json('/api/admin/screen-printing',{settings},'PUT',true);
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
 const p:Product={id:'audit-product',name:'Тест',status:'draft',version:0,patternId:'',productMode:'apparel',sizeMode:'apparel',baseSize:'M',printPricing:'dtf',screenPrinting:{enabled:true},pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:'M',widthCm:40,lengthCm:40,scale:1}],techniques:[DTF_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,garmentRates:[100,90,80,70],createdAt:'2026-01-01',updatedAt:'2026-01-01'};app.db.insertProduct(p);const pub=app.db.publishProduct(p,p.createdAt);
 for(const [body,keys,W,H] of [[neutral,['#383838','#9e9a90','#a19d93'],300,240],[tabBody,tabs,384,240]] as const){
  const padded=svg(body,`version="1.1" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"`),normalized=await trimPrint(await loadImage(padded),padded,'svg');assert.ok(normalized.bytes);
  const env=normalizedScreenStaticVectorCropEnvelope(normalized.bytes);assert.ok(env);const c=env.crop,tight=svg(body,`width="${c.width}" height="${c.height}" viewBox="${c.left} ${c.top} ${c.width} ${c.height}"`);
  const prior=new Map<string,{price:PriceResponse['price'];rgba:Buffer;forms:unknown;limit:unknown}>();
  for(const [bytes,trimmed] of [[tight,false],[padded,true]] as const){
   const form=new FormData();form.set('file',new Blob([new Uint8Array(bytes)],{type:'image/svg+xml'}),'art.svg');const res=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await res.json();assert.equal(res.status,200,JSON.stringify(u));assert.equal(u.trimmed,trimmed);assert.deepEqual([u.widthPx,u.heightPx],[c.width,c.height]);const file=path.join(app.db.uploadsDir,u.file),stored=fs.readFileSync(file);assert.deepEqual(stored,trimmed?normalized.bytes:tight);
   for(const color of ['#ffffff','#191919']){const layer:Layer={id:'fixed-layer',pieceId:'front',type:'image',file:u.file,cx:200,cy:200,width:220,height:220*c.height/c.width,rotation:13,visible:true,srcWidthPx:c.width,srcHeightPx:c.height,application:{technique:'screen',technology:'plastisol'}};
    const project:Project={id:'audit',productId:p.id,productVersion:pub.version,color,size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:p.createdAt,updatedAt:p.updatedAt,layers:[layer]};const plan=planScreenGroups(pub,project,settings).groups[0],proxy=await renderScreenProxy(pub,project,plan,app.db.uploadsDir),q=await json<PriceResponse>('/api/price',{productId:p.id,productVersion:pub.version,size:'M',quantity:55,color,technique:SCREEN_NAME,layers:[layer]}),g=q.screenGroups?.[0];assert.ok(g?.analysis,JSON.stringify(q));assert.equal(g.analysis.formCountsUnconfirmed,undefined);assert.deepEqual(screenSourceInks(g.analysis.inks).map(x=>x.sourceHex).sort(),[...keys].sort());
    const count=keys.length+(color==='#191919'?1:0);if(count>6){assert.equal(q.price,null);assert.equal(g.formLimit?.estimatedForms,count);}else{assert.ok(q.price?.printTotal);assert.equal(g.forms,count);}
    const value={price:q.price,rgba:Buffer.from(proxy.rgba),forms:g.forms,limit:g.formLimit};if(!trimmed)prior.set(color,value);else assert.deepEqual(value,prior.get(color));
   }assert.deepEqual(fs.readFileSync(file),stored);
  }
 }
});
