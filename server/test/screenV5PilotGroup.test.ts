import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCanvas} from '@napi-rs/canvas';
import {inspectScreenV5PilotGroup} from '../lib/screenV5Pilot';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {SCREEN_NAME} from '../../shared/screenSettings';
import type {DtfGroupPlan,Layer,Product,Project} from '../../shared/types';
import {layerExtent} from '../../shared/prints';
const options={fabricHex:'#191919',technology:'plastisol' as const,maxForms:6,book:[{name:'Red',hex:'#c83232'},{name:'Cream',hex:'#eeddba'},{name:'White',hex:'#ffffff'}]};
function fixture(t:TestContext,format:'svg'|'png',bytes:Buffer){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-screen-v5-pilot-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file='12345678-4321-1234-4321-123456789abc.'+format;fs.writeFileSync(path.join(dir,file),bytes);
 const product:Product={id:'p',name:'Test',status:'published',version:1,patternId:'pat',baseSize:'M',pieces:[{id:'front',name:'Перед',glbKey:'front',side:'front',width:120,height:120,centerlineX:60,necklineY:0,contour:[[0,0],[120,0],[120,120],[0,120]]}],colors:[{name:'Dark',hex:'#191919',dark:true}],sizes:[{name:'M',widthCm:12,lengthCm:12,scale:1}],techniques:[SCREEN_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,createdAt:'2026-01-01',updatedAt:'2026-01-01'};
 const l:Layer={id:'img',pieceId:'front',type:'image',file,cx:60,cy:60,width:80,height:40,rotation:0,visible:true,srcWidthPx:320,srcHeightPx:160};
 const project:Project={id:'o',productId:'p',productVersion:1,color:'#191919',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:'2026-01-01',updatedAt:'2026-01-01',layers:[l]};
 const plan:DtfGroupPlan={size:'M',pieceId:'front',label:'Перед',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А4'};
 return {dir,product,project,plan,file};
}
const svg=(body:string)=>Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160">'+body+'</svg>');
const shapes='<rect x="10" y="10" width="140" height="140" fill="#c83232"/><rect x="160" y="10" width="140" height="140" fill="#ffffff"/><rect x="152" y="20" width="4" height="120" fill="#eeddba"/>';
test('V5 pilot selects literal SVG colors through actual group, white base is one form and no production canPrice',async t=>{
 const bytes=svg(shapes),f=fixture(t,'svg',bytes),before=JSON.stringify(f);
 const a=await inspectScreenV5PilotGroup(f.product,f.project,f.plan,f.dir,options);
 assert.ok(a.source.vector?.completeVisibilityWitness,JSON.stringify(a));assert.equal(a.decision.decision,'source-supported');assert.deepEqual(a.decision.sourcePalette,['#c83232','#eeddba','#ffffff']);assert.equal(a.decision.physicalFormEstimate,3);assert.equal(a.decision.candidate.inks[0].whiteArtwork?.sourceHex,'#ffffff');assert.equal(a.canPrice,false);assert.equal(a.decision.canPrice,false);assert.equal(a.sourceUnchanged,true);assert.equal(JSON.stringify(f),before);assert.deepEqual(fs.readFileSync(path.join(f.dir,f.file)),bytes);
});
test('V5 pilot selects native PNG with exact source incl alpha via actual group and separate colors',async t=>{
 const c=createCanvas(320,160),ctx=c.getContext('2d');ctx.fillStyle='#c83232';ctx.fillRect(10,10,140,140);ctx.fillStyle='#eeddba';ctx.fillRect(160,10,140,140);ctx.fillStyle='#ffffff';ctx.fillRect(152,20,4,120);
 const f=fixture(t,'png',c.toBuffer('image/png'));
 const r=await inspectScreenV5PilotGroup(f.product,f.project,f.plan,f.dir,options);
 assert.equal(r.source.native?.reason,'accepted',JSON.stringify(r.source.native));assert.ok(r.proofs.length);assert.equal(r.decision.decision,'source-supported');assert.equal(r.decision.physicalFormEstimate,3);assert.equal(r.canPrice,false);
});
test('unsupported SVG known before renderer, not an accepted proof or quote',async t=>{
 const f=fixture(t,'svg',svg('<image href="https://invalid.example/no.png" width="320" height="160"/>'));
 const r=await inspectScreenV5PilotGroup(f.product,f.project,f.plan,f.dir,options);assert.equal(r.decision.wouldAutoQuote,false);assert.equal(r.decision.physicalFormEstimate,null);assert.deepEqual(r.dimensions,[0,0]);assert.equal(r.proofs.length,0);
});
