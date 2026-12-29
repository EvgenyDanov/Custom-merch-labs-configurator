import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCanvas} from '@napi-rs/canvas';
import {inspectScreenV51Diagnostics} from '../lib/screenV5Diagnostics';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import type {DtfGroupPlan,Layer,Product,Project} from '../../shared/types';
import {layerExtent} from '../../shared/prints';
const options={fabricHex:'#191919',technology:'plastisol' as const,maxForms:6,book:[{name:'Red',hex:'#c83232'},{name:'White',hex:'#ffffff'}]};
function fixture(t:TestContext,layers:Layer[]){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-v51-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[{id:'front',name:'Перед',glbKey:'front',side:'front',width:120,height:120,centerlineX:60,necklineY:0,contour:[[0,0],[120,0],[120,120],[0,120]]}],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:12,lengthCm:12,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const project:Project={id:'o',productId:'p',productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers};
 const bounds=layers.map(layerExtent);
 const plan:DtfGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:layers.map((_,i)=>i),layerIds:layers.map(l=>l.id),x0:Math.min(...bounds.map(b=>b.x0)),x1:Math.max(...bounds.map(b=>b.x1)),y0:Math.min(...bounds.map(b=>b.y0)),y1:Math.max(...bounds.map(b=>b.y1)),format:'А4'};
 return {dir,product,project,plan};
}
const base={pieceId:'front',cx:60,cy:60,width:65,height:30,rotation:0,visible:true};
test('literal authored text route is quick, preserves shared white, gives preliminary forms but no actual price',async t=>{
 const f=fixture(t,[{...base,id:'a',type:'text',text:'TEXT',color:'#ffffff',cy:38},{...base,id:'b',type:'text',text:'COLOR',color:'#c83232',cy:82}]);
 const r=await inspectScreenV51Diagnostics(f.product,f.project,f.plan,f.dir,options);
 assert.equal(r.routeResults.text?.reason,'accepted',JSON.stringify(r));assert.equal(r.authoredPreliminaryForms,2);assert.equal(r.authoredReference?.inks[0].whiteArtwork?.sourceHex,'#ffffff');assert.equal(r.routeResults.pilot,undefined);assert.equal(r.canPrice,false);
});
test('literal exact raster is digital-only, quick route avoids expensive native reconstruction',async t=>{
 const file='12345678-4321-1234-4321-123456789abc.png',c=createCanvas(256,128),ctx=c.getContext('2d');ctx.fillStyle='#c83232';ctx.fillRect(0,0,128,128);ctx.fillStyle='#ffffff';ctx.fillRect(128,0,128,128);
 const f=fixture(t,[{...base,id:'a',type:'image',file,srcWidthPx:256,srcHeightPx:128}]);fs.writeFileSync(path.join(f.dir,file),c.toBuffer('image/png'));
 const r=await inspectScreenV51Diagnostics(f.product,f.project,f.plan,f.dir,options);
 assert.equal(r.routeResults.compact?.reason,'accepted');assert.equal(r.proposals[0].meaning,'digital-raster-hypothesis');assert.equal(r.authoredPreliminaryForms,null);assert.equal(r.proposals[0].reference.formCountsUnconfirmed,true);assert.equal(r.routeResults.pilot,undefined);assert.equal(r.canPrice,false);
});
import {ScreenV5ProofCache} from '../lib/screenV5ProofCache';
test('exact source proof cache reused across fabric/cap/quantity, invalidated by bytes and actual geometry, never mutable shared output',async t=>{
 const file='12345678-4321-1234-4321-123456789abc.png',c=createCanvas(256,128),ctx=c.getContext('2d');ctx.fillStyle='#c83232';ctx.fillRect(0,0,128,128);ctx.fillStyle='#ffffff';ctx.fillRect(128,0,128,128);
 const f=fixture(t,[{...base,id:'a',type:'image',file,srcWidthPx:256,srcHeightPx:128}]);fs.writeFileSync(path.join(f.dir,file),c.toBuffer('image/png'));
 const cache=new ScreenV5ProofCache(2),r=await inspectScreenV51Diagnostics(f.product,f.project,f.plan,f.dir,options,{cache});
 assert.equal(r.cacheHit,false);assert.equal(r.routeResults.compact?.reason,'accepted');
 r.routeResults.compact!.palette.length=0;
 const r2=await inspectScreenV51Diagnostics(f.product,{...f.project,color:'#ffffff',quantity:100},f.plan,f.dir,{...options,fabricHex:'#ffffff',maxForms:2},{cache});
 assert.equal(r2.cacheHit,true);assert.equal(r2.routeResults.compact?.palette.length,2);
 const layer={...f.project.layers[0],cx:63},p={...f.project,layers:[layer]},g={...f.plan,...layerExtent(layer)};
 const changed=await inspectScreenV51Diagnostics(f.product,p,g,f.dir,options,{cache});assert.equal(changed.cacheHit,false);
 ctx.fillStyle='#000000';ctx.fillRect(128,0,128,128);fs.writeFileSync(path.join(f.dir,file),c.toBuffer('image/png'));
 const newBytes=await inspectScreenV51Diagnostics(f.product,f.project,f.plan,f.dir,options,{cache});assert.equal(newBytes.cacheHit,false);assert.ok(newBytes.routeResults.compact?.palette.some(a=>a.join(',')==='0,0,0'));
 assert.deepEqual(cache.stats(),{entries:2,hits:1,misses:3});
});
