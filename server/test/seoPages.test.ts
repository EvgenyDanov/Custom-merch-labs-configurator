import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createApp} from '../app';
import {defaultSeo} from '../../shared/seo';
import type {SeoPage} from '../../shared/seoPages';
import type {Product} from '../../shared/types';
import {DTF_NAME} from '../../shared/dtf';
import {FIXED_SIZE} from '../../shared/productMode';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {insertSeoNavigation} from '../lib/seoPages';

const fixture=():Product=>({id:'mug-special',name:'Кружка',status:'draft',version:0,patternId:'',productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,
 printPricing:'dtf',pieces:[{id:'front',name:'Перед',glbKey:'front',side:'front',width:200,height:100,contour:[[0,0],[200,0],[200,100],[0,100]]}],
 colors:[{name:'Белый',hex:'#ffffff',dark:false}],sizes:[{name:FIXED_SIZE,scale:1}],techniques:[DTF_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,garmentRates:[100,90,80,70],createdAt:'2026-01-01',updatedAt:'2026-01-01'});
const makePage=(overrides:Partial<SeoPage>={}):SeoPage=>({slug:'mug-print',title:'Кружки с печатью',h1:'Кружки с вашим рисунком',description:'Нанесение на керамику',body:'Подготовьте изображение.\n\nПодберите вариант и тираж.',productId:'mug-special',published:true,...overrides});
async function instance(t:import('node:test').TestContext,domain:string){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'seo-pages-')),token='test-seo-pages';
 const ctx=createApp({dataDir:dir,adminToken:token,publicUrl:domain}),server=ctx.app.listen(0,'127.0.0.1');
 await once(server,'listening');
 t.after(()=>{server.close();ctx.close();fs.rmSync(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 const call=(url:string,init?:RequestInit)=>fetch(base+url,init);
 const put=(url:string,value:unknown)=>call(url,{method:'PUT',headers:{'x-admin-token':token,'content-type':'application/json'},body:JSON.stringify(value)});
 return {ctx,call,put};
}
test('Публичные SEO-страницы используют собственный canonical и явную публикацию; черновики закрыты',async t=>{
 const a=await instance(t,'https://maker.example'),b=await instance(t,'https://labs.example');
 const p=fixture();a.ctx.db.insertProduct(p);a.ctx.db.publishProduct(p,p.createdAt);
 assert.equal((await a.call('/api/admin/seo/pages')).status,401);
 assert.equal((await a.call('/info/mug-print')).status,404);
 assert.equal((await a.put('/api/admin/seo/pages',[makePage({productId:'unknown'})])).status,400);
 const service=makePage({slug:'printing',title:'Печать на изделиях',h1:'Печать & мерч',productId:'',body:'<script>alert(1)</script>\n\nПодготовка файлов.'});
 const draft=makePage({slug:'draft',title:'Черновик',published:false,productId:''});
 assert.equal((await a.put('/api/admin/seo/pages',[makePage(),service,draft])).status,200);
 const disabled=await a.call('/info/mug-print');
 assert.equal(disabled.status,200);assert.match(disabled.headers.get('x-robots-tag')!,/noindex/);
 assert.equal((await a.call('/sitemap.xml')).status,404);
 assert.equal((await a.put('/api/admin/seo',{...defaultSeo,indexing:true,homeHeading:'Наш конструктор',homeIntro:'<b>Настройте изделие</b>'})).status,200);
 const r=await a.call('/info/mug-print');assert.equal(r.status,200);assert.equal(r.headers.get('x-robots-tag'),null);
 const html=await r.text();
 assert.match(html,/<h1>Кружки с вашим рисунком<\/h1>/);
 assert.match(html,/<link rel="canonical" href="https:\/\/maker\.example\/info\/mug-print">/);
 assert.match(html,/<meta name="robots" content="index,follow">/);
 assert.match(html,/href="\/\?product=mug-special"/);
 assert.match(html,/href="\/info\/printing"/);
 const s=await (await a.call('/info/printing')).text();
 assert.match(s,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);assert.doesNotMatch(s,/<script>/);
 assert.equal((await a.call('/info/draft')).status,404);
 assert.match((await a.call('/info/draft')).headers.get('x-robots-tag')!,/noindex/);
 const trailing=await a.call('/info/mug-print/',{redirect:'manual'});
 assert.equal(trailing.status,301);assert.equal(trailing.headers.get('location'),'/info/mug-print');
 const xml=await (await a.call('/sitemap.xml')).text();
 assert.match(xml,/<loc>https:\/\/maker\.example\/info\/mug-print<\/loc>/);
 assert.match(xml,/<loc>https:\/\/maker\.example\/info\/printing<\/loc>/);assert.doesNotMatch(xml,/draft|labs\.example/);
 assert.equal((await b.call('/info/mug-print')).status,404);
 assert.equal((await b.call('/sitemap.xml')).status,404);
 const root=await a.call('/');
 if(root.ok){
   const h=await root.text();assert.match(h,/<h1>Наш конструктор<\/h1>/);assert.match(h,/&lt;b&gt;Настройте изделие&lt;\/b&gt;/);
   assert.match(h,/href="\/info\/mug-print"/);assert.doesNotMatch(h,/href="\/info\/draft"/);
   const ct=await a.call('/?product=mug-special');assert.match(ct.headers.get('x-robots-tag')!,/noindex/);
 }
 assert.match((await a.call('/api/products')).headers.get('x-robots-tag')!,/noindex/);
 assert.equal((await a.put('/api/admin/seo/pages',[makePage({slug:'a/b'})])).status,400);
 assert.equal((await a.put('/api/admin/seo/pages',[makePage(),makePage()])).status,400);
 assert.equal((await a.put('/api/admin/seo/pages',[makePage(),makePage({slug:'duplicate-title'})])).status,400);
 assert.equal((await a.put('/api/admin/seo/pages',[makePage({body:''})])).status,400);
 a.ctx.db.saveProduct({...p,status:'draft',version:1});
 assert.equal((await a.call('/info/mug-print')).status,404);
 assert.doesNotMatch(await (await a.call('/sitemap.xml')).text(),/mug-print/);
 assert.equal((await a.put('/api/admin/seo/pages',[service])).status,200);
 assert.equal((await a.put('/api/admin/seo/pages',[])).status,200);
 assert.equal((await a.call('/info/printing')).status,404);
});
test('Главная страница не меняется без настроек; текст и ссылки не скрыты',()=>{
 const source='<aside class="side" id="side" aria-label="Заказ"></aside>';
 assert.equal(insertSeoNavigation(source,[],defaultSeo),source);
 const result=insertSeoNavigation(source,[makePage()],{homeHeading:'<h1>',homeIntro:'Описание'});
 assert.match(result,/<h1>&lt;h1&gt;<\/h1>/);
 assert.match(result,/<a href="\/info\/mug-print">/);
 assert.doesNotMatch(result,/hidden|display:none/);
});