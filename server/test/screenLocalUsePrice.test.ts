import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createApp} from '../app';
import {renderScreenProxy} from '../lib/export';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {defaultScreenSettings,SCREEN_NAME} from '../../shared/screenSettings';
import {DTF_NAME} from '../../shared/dtf';
import {FIXED_SIZE} from '../../shared/productMode';
import {screenSourceInks} from '../../shared/screenAnalysis';
import {planScreenGroups} from '../../shared/screenPricing';
import type {Layer,Product,Project,PriceResponse} from '../../shared/types';

// A frozen earlier authored source has two independently drawn close browns.
// A local reference is representation only, not a third interpolation or a
// reason to drop the small stripe. The actual upload may crop transparencies.
test('local SVG leaf references preserve authored form count and actual HTTP price without modifying print source',async t=>{
 if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-local-use-price-')),token='local-use-test',ctx=createApp({dataDir:dir,adminToken:token});
 const server=ctx.app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.close();ctx.close();fs.rmSync(dir,{recursive:true,force:true});});
 const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function json<T>(endpoint:string,body:unknown,method='POST',admin=false):Promise<T>{const r=await fetch(url+endpoint,{method,headers:{'content-type':'application/json',...(admin?{'x-admin-token':token}:{})},body:JSON.stringify(body)});const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;}
 const keys=['#7f4617','#804718','#ffffff'];const settings=defaultScreenSettings();settings.enabled=true;settings.maxForms=6;settings.book=keys.map((hex,i)=>({name:'Test '+i,hex}));await json('/api/admin/screen-printing',{settings},'PUT',true);
 const piece={id:'front',name:'Перед',glbKey:'front',side:'front' as const,width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]] as [number,number][]};
 const p:Product={id:'audit-product',name:'Тест',status:'draft',version:0,patternId:'',productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},pieces:[piece],colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:FIXED_SIZE,scale:1}],techniques:[DTF_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,garmentRates:[100,90,80,70],createdAt:'2026-01-01',updatedAt:'2026-01-01'};ctx.db.insertProduct(p);const pub=ctx.db.publishProduct(p,p.createdAt);
 const shapes=['<rect x="8" y="10" width="145" height="140" fill="#7f4617"/>','<rect x="162" y="10" width="145" height="140" fill="#ffffff"/>','<path d="M 153 25 L 160 25 L 160 145 L 153 145 Z" fill="#804718"/>'];
 const wrap=(s:string)=>Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160">'+s+'</svg>');
 const literal=wrap(shapes.join('')),reused=wrap('<defs>'+shapes.map((s,i)=>s.replace('/>',` id="leaf-${i}"/>`)).join('')+'</defs>'+shapes.map((_,i)=>`<use href="#leaf-${i}"/>`).join(''));
 const previous=new Map<string,unknown>();
 for(const source of [literal,reused]){
  const form=new FormData();form.set('file',new Blob([new Uint8Array(source)],{type:'image/svg+xml'}),'art.svg');const res=await fetch(url+'/api/uploads',{method:'POST',body:form}),u=await res.json();assert.equal(res.status,200,JSON.stringify(u));const file=path.join(ctx.db.uploadsDir,u.file),stored=fs.readFileSync(file);
  for(const color of ['#ffffff','#191919']){
   const layer:Layer={id:'fixed-layer',pieceId:'front',type:'image',file:u.file,cx:200,cy:200,width:80,height:80*u.heightPx/u.widthPx,rotation:17,visible:true,srcWidthPx:u.widthPx,srcHeightPx:u.heightPx,application:{technique:'screen',technology:'plastisol'}};
   const project:Project={id:'audit',productId:p.id,productVersion:pub.version,color,size:FIXED_SIZE,technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:p.createdAt,updatedAt:p.updatedAt,layers:[layer]};const plan=planScreenGroups(pub,project,settings).groups[0];
   const q=await json<PriceResponse>('/api/price',{productId:p.id,productVersion:pub.version,size:FIXED_SIZE,quantity:55,color,technique:SCREEN_NAME,layers:[layer]}),g=q.screenGroups?.[0];assert.ok(g?.analysis,JSON.stringify(q));assert.equal(g.analysis.formCountsUnconfirmed,undefined);assert.deepEqual(screenSourceInks(g.analysis.inks).map(x=>x.sourceHex).sort(),[...keys].sort());assert.equal(g.forms,3);assert.ok(q.price?.printTotal);
   const proxies=[];for(const side of [512,1024]){const proxy=await renderScreenProxy(pub,project,plan,ctx.db.uploadsDir,undefined,side);proxies.push([proxy.width,proxy.height,Buffer.from(proxy.rgba)]);}
   const signature={price:q.price,analysis:g.analysis,forms:g.forms,limit:g.formLimit,proxies,upload:[u.widthPx,u.heightPx,u.trimmed,u.kind,u.palette]};
   if(source===literal)previous.set(color,signature);else assert.deepEqual(signature,previous.get(color));
   assert.deepEqual(fs.readFileSync(file),stored);
  }
 }
});
