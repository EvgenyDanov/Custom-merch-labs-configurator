import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCanvas} from '@napi-rs/canvas';
import {inspectScreenV5StraightGroup} from '../lib/screenV5StraightGroup';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import type {DtfGroupPlan,Layer,Product,Project} from '../../shared/types';
import {layerExtent} from '../../shared/prints';
function fixture(t:TestContext,w:number,h:number,colors:string[],draw?:(ctx:ReturnType<ReturnType<typeof createCanvas>['getContext']>)=>void){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-v5-compact-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file='12345678-4321-1234-4321-123456789abc.png',c=createCanvas(w,h),ctx=c.getContext('2d');
 for(let i=0;i<colors.length;i++){ctx.fillStyle=colors[i];ctx.fillRect(Math.floor(w*i/colors.length),0,Math.floor(w*(i+1)/colors.length)-Math.floor(w*i/colors.length),h);}
 draw?.(ctx);const bytes=c.toBuffer('image/png');fs.writeFileSync(path.join(dir,file),bytes);
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[{id:'front',name:'Перед',glbKey:'front',side:'front',width:120,height:120,centerlineX:60,necklineY:0,contour:[[0,0],[120,0],[120,120],[0,120]]}],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:12,lengthCm:12,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:60,cy:60,width:65,height:65*h/w,rotation:11,visible:true,srcWidthPx:w,srcHeightPx:h};
 const project:Project={id:'o',productId:'p',productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
 const plan:DtfGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А4'};
 return {dir,product,project,plan,file,bytes};
}
const run=(f:ReturnType<typeof fixture>)=>inspectScreenV5StraightGroup(f.product,f.project,f.plan,f.dir);
test('packed three planes per render, 4 colors, exact original and actual reconstruction, 2048²',async t=>{
 const f=fixture(t,2048,2048,['#c83232','#ffffff','#eeddba','#2355a0']),r=await run(f);
 assert.equal(r.reason,'accepted',JSON.stringify(r));assert.equal(r.renderPasses,3);assert.equal(r.witnesses.length,4);assert.ok(r.witnesses.every(p=>p.nativeOpaquePixels&&p.proxyPositivePixels));assert.equal(r.canPrice,false);assert.deepEqual(fs.readFileSync(path.join(f.dir,f.file)),f.bytes);
 t.diagnostic('elapsed '+Math.round(r.elapsedMs)+' ms; maxRSS '+process.resourceUsage().maxRSS+' KiB');
});
test('partial-only new pigment cannot become a spot merely from raw RGB',async t=>{
 const f=fixture(t,256,256,['#c83232','#2355a0'],ctx=>{ctx.clearRect(0,0,20,20);ctx.fillStyle='rgba(20,240,30,.5)';ctx.fillRect(0,0,20,20);});
 assert.equal((await run(f)).reason,'partial-only-color');
});
test('thin opaque derived chord rejected without an independent core; true off-chord accent retained',async t=>{
 const a=fixture(t,512,256,['#000000','#ffffff'],ctx=>{ctx.fillStyle='#808080';ctx.fillRect(255,10,1,230);});
 assert.equal((await run(a)).reason,'ambiguous-edge-color');
 const b=fixture(t,512,256,['#000000','#ffffff'],ctx=>{ctx.fillStyle='#c83232';ctx.fillRect(255,10,1,230);});
 const r=await run(b);assert.equal(r.reason,'accepted');assert.equal(r.palette.length,3);
});
test('physical crop is explicitly outside fast-path domain',async t=>{
 const f=fixture(t,256,256,['#c83232','#2355a0']);const p={...f.plan,x0:f.plan.x0+10};
 const r=await inspectScreenV5StraightGroup(f.product,f.project,p,f.dir);assert.equal(r.reason,'clip-or-crop');assert.equal(r.renderPasses,0);
});

test('replicated chord and multiply shades remain ambiguous even with broad native cores',async t=>{
 const gray=fixture(t,713,643,['#191919','#e1e1e1','#7d7d7d'],ctx=>{for(let y=0;y<640;y+=12)for(let x=0;x<710;x+=12){ctx.fillStyle=['#191919','#e1e1e1','#7d7d7d'][(x/12+2*y/12)%3];ctx.fillRect(x,y,12,12);}});
 assert.equal((await run(gray)).reason,'ambiguous-edge-color');
 const multiply=fixture(t,761,581,['#aacddc','#dc82ac','#936994']);
 assert.equal((await run(multiply)).reason,'ambiguous-edge-color');
});
test('distinct subpixel-size native color has independent and actual opaque witnesses',async t=>{
 const f=fixture(t,819,581,['#2b5dad','#a5cb47','#dd417b'],ctx=>{ctx.fillStyle='#401d12';ctx.fillRect(400,420,3,3);});
 const r=await inspectScreenV5StraightGroup(f.product,f.project,f.plan,f.dir,{maxColors:8,maxPixels:524288});
 assert.equal(r.reason,'accepted',JSON.stringify(r));const w=r.witnesses.find(w=>w.rgb.join(',')==='64,29,18');
 assert.ok(w?.nativeIndependent&&w.nativeOpaquePixels===9&&w.proxyPositivePixels>0&&w.proxyOpaquePositivePixels>0);
 assert.equal(r.physicalInkCountCertified,false);assert.deepEqual(fs.readFileSync(path.join(f.dir,f.file)),f.bytes);
 const isolated=fixture(t,512,256,['#000000','#ffffff'],ctx=>{ctx.fillStyle='#b91342';ctx.fillRect(230,70,1,1);});
 assert.equal((await run(isolated)).reason,'no-independent-geometry');
});
test('literal same-RGB partial alpha is not a new ink, opaque survival is separately replayed',async t=>{
 const f=fixture(t,713,643,['#ff0000','#00ffff'],ctx=>{ctx.clearRect(0,0,300,170);ctx.fillStyle='rgba(255,0,0,.4)';ctx.fillRect(0,0,300,170);});
 const r=await inspectScreenV5StraightGroup(f.product,f.project,f.plan,f.dir,{maxColors:8,maxPixels:524288});
 assert.equal(r.reason,'accepted',JSON.stringify(r));assert.equal(r.palette.length,2);assert.equal(r.renderPasses,3);assert.ok(r.witnesses.every(w=>w.nativeIndependent&&w.nativeOpaquePixels>0&&w.proxyPositivePixels>0&&w.proxyOpaquePositivePixels>0));assert.ok(r.witnesses.some(w=>w.nativeOpaquePixels<w.nativePixels));
 assert.deepEqual(fs.readFileSync(path.join(f.dir,f.file)),f.bytes);
});
test('in-memory source replay rejects mutation, never publishes stale literal witness',async t=>{
 const f=fixture(t,713,643,['#ff0000','#00ffff']);const pending=inspectScreenV5StraightGroup(f.product,f.project,f.plan,f.dir,{maxColors:8,maxPixels:524288});
 const c=createCanvas(713,643),cx=c.getContext('2d');cx.fillStyle='#ff0000';cx.fillRect(0,0,713,643);fs.writeFileSync(path.join(f.dir,f.file),c.toBuffer('image/png'));
 const r=await pending;assert.equal(r.reason,'source-changed',JSON.stringify(r));assert.equal(r.witnesses.length,0);
});
