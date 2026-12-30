import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createCanvas} from '@napi-rs/canvas';
import {createHash} from 'node:crypto';
import {makeBlindCorpus,blindOptions} from './screenV2BlindCorpus';
import {createApp} from '../app';
import {fitRasterGradient} from '../lib/screenRasterGradient';
import {defaultScreenSettings,SCREEN_NAME} from '../../shared/screenSettings';
import {FIXED_SIZE} from '../../shared/productMode';
import {DEFAULT_PRICING} from '../lib/defaultPricing';
import {DTF_NAME} from '../../shared/dtf';
import {screenSourceInks} from '../../shared/screenAnalysis';
import type {Layer,Product,PriceResponse} from '../../shared/types';

// Independent recipes frozen before implementation, deliberately asymmetric
// endpoints, dimensions, transition positions and solid roles. A numeric
// fit cannot know the recipe; it sees only the native RGB/alpha bytes.
type RGB=[number,number,number];
type Design={name:string;w:number;h:number;axis:'x'|'y';from:number;to:number;light:boolean;start:RGB;end:RGB;spot?:RGB|'middle';patch?:[number,number,number,number]};
const designs:Design[]=[
  {name:'warm-violet-horizontal',w:1193,h:991,axis:'x',from:.137,to:.822,light:false,start:[34,89,176],end:[221,115,46],spot:[96,40,130],patch:[.64,.35,.82,.59]},
  {name:'olive-coral-vertical-linear',w:831,h:977,axis:'y',from:.183,to:.716,light:true,start:[25,118,86],end:[235,190,75],spot:'middle',patch:[.21,.17,.49,.35]},
  {name:'neutral-reverse-clamped',w:1400,h:800,axis:'x',from:.22,to:.93,light:false,start:[194,180,167],end:[27,29,39],spot:[85,85,90],patch:[.68,.22,.85,.39]},
  {name:'blue-green-single-plateau',w:960,h:1200,axis:'y',from:0,to:.67,light:false,start:[18,65,191],end:[118,210,29]},
  {name:'amber-linear-clamped-start',w:1100,h:720,axis:'x',from:.31,to:1,light:true,start:[205,137,19],end:[29,55,119]},
  {name:'full-span-reference',w:1024,h:768,axis:'x',from:0,to:1,light:false,start:[74,20,115],end:[37,187,115],spot:[204,54,30],patch:[.15,.22,.36,.48]},
];
const clamp=(t:number)=>Math.max(0,Math.min(1,t));
const lin=(v:number)=>{const a=v/255;return a<=.04045?a/12.92:((a+.055)/1.055)**2.4;};
const encoded=(v:number)=>255*(v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055);
function mix(d:Design,t:number):RGB{
  return d.start.map((a,k)=>Math.round(d.light?encoded(lin(a)*(1-t)+lin(d.end[k])*t):a*(1-t)+d.end[k]*t)) as RGB;
}
const rgbHex=(rgb:readonly number[])=>'#'+Buffer.from(rgb).toString('hex');
function spot(d:Design){return d.spot==='middle'?mix(d,.5):d.spot;}
function keyset(d:Design){return [d.start,d.end,...(spot(d)?[spot(d)!]:[])].map(rgbHex).sort();}
function render(d:Design,mode:'normal'|'steps'|'row-warp'='normal'){
  const rgba=new Uint8Array(d.w*d.h*4),s=spot(d),p=d.patch;
  const axisLength=d.axis==='x'?d.w:d.h;
  const profile=Array.from({length:axisLength},(_,i)=>{
    const t=clamp((i/(axisLength-1)-d.from)/(d.to-d.from));
    return mix(d,mode==='steps'?Math.floor(t*7)/7:t);
  });
  for(let y=0;y<d.h;y++)for(let x=0;x<d.w;x++){
    let rgb=profile[d.axis==='x'?x:y];
    if(mode==='row-warp')rgb=mix(d,clamp(((d.axis==='x'?x/(d.w-1):y/(d.h-1))-d.from)/(d.to-d.from)+.05*Math.sin((d.axis==='x'?y:x)*.073)));
    if(s&&p&&x/d.w>=p[0]&&x/d.w<p[2]&&y/d.h>=p[1]&&y/d.h<p[3])rgb=s;
    const i=4*(y*d.w+x);rgba[i]=rgb[0];rgba[i+1]=rgb[1];rgba[i+2]=rgb[2];rgba[i+3]=255;
  }
  return rgba;
}
for(const d of designs)test('large clamped native gradient: '+d.name,()=>{
  const rgba=render(d),t=performance.now(),fit=fitRasterGradient(rgba,d.w,d.h,performance.now()+8000);
  assert.ok(fit,JSON.stringify({name:d.name,w:d.w,h:d.h,sha:createHash('sha256').update(rgba).digest('hex'),ms:Math.round(performance.now()-t)}));
  assert.deepEqual(fit.pigments.map(p=>rgbHex(p.rgb)).sort(),keyset(d));
  assert.equal(Buffer.compare(Buffer.from(rgba.buffer),Buffer.from(fit.replay.buffer)),0,'all native visible bytes must match');
  assert.ok(Math.abs(fit.pigments.reduce((sum,p)=>sum+p.coverage,0)-100)<1e-8);
});
const tinyDesign:Design={...designs[0],name:'tiny-independent',spot:[96,40,130],patch:[500/1193,400/991,512/1193,412/991]};
test('large clamped native gradient retains a tiny independently supported spot',()=>{
  const d=tinyDesign;
  const rgba=render(d),fit=fitRasterGradient(rgba,d.w,d.h);assert.ok(fit);
  assert.deepEqual(fit.pigments.map(p=>rgbHex(p.rgb)).sort(),keyset(d));
  const tiny=fit.pigments.find(p=>rgbHex(p.rgb)==='#602882');assert.ok(tiny&&tiny.coverage<.02);
  assert.equal(Buffer.compare(Buffer.from(rgba.buffer),Buffer.from(fit.replay.buffer)),0);
});
test('large clamped alternatives never swallow isolated or narrow roles, alpha, or nonlinear texture',()=>{
  const d=designs[0],exact=render(d);
  const tiny=exact.slice();tiny.set([10,42,19,255],4*(400*d.w+500));
  assert.equal(fitRasterGradient(tiny,d.w,d.h),undefined,'unexplained isolated opaque detail');
  for(let y=110;y<500;y++)tiny.set([10,42,19,255],4*(y*d.w+501));
  assert.equal(fitRasterGradient(tiny,d.w,d.h),undefined,'a separate one-pixel stripe is not an edge proof');
  const alpha=exact.slice();alpha[4*(300*d.w+400)+3]=127;
  assert.equal(fitRasterGradient(alpha,d.w,d.h),undefined,'partial alpha has no large-axis proof');
  for(const mode of ['steps','row-warp'] as const)assert.equal(fitRasterGradient(render(d,mode),d.w,d.h),undefined,mode);
  // A plateau copied from an endpoint into the middle of the field is not
  // used to guess why it exists: conservative existing path must abstain.
  const endpoint=render(d);for(let y=400;y<480;y++)for(let x=450;x<530;x++)endpoint.set([...d.start,255],4*(y*d.w+x));
  assert.equal(fitRasterGradient(endpoint,d.w,d.h),undefined,'endpoint-colored off-field patch');
  assert.equal(fitRasterGradient(exact,d.w,d.h,performance.now()-1),undefined,'expired deadline');
});

const product=():Product=>({id:'clamped-large-grad-test',name:'Clamped large gradient test',status:'draft',version:0,patternId:'',productMode:'flat',sizeMode:'fixed',baseSize:FIXED_SIZE,
 printPricing:'dtf',printMarginMm:5,screenPrinting:{enabled:true},pieces:[{id:'front',name:'Front',glbKey:'front',side:'front',width:400,height:400,contour:[[0,0],[400,0],[400,400],[0,400]]}],
 colors:[{name:'Dark',hex:'#191919',dark:true},{name:'White',hex:'#ffffff',dark:false}],sizes:[{name:FIXED_SIZE,scale:1}],techniques:[DTF_NAME],fabric:DEFAULT_PRICING.fabrics[0].name,garmentRates:[100,90,80,70],createdAt:'2026-01-01',updatedAt:'2026-01-01'});
test('large clamped PNG uploaded quote: two endpoint inks plus independent patch, exact cap and underbase',async t=>{
  if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-clamped-large-')),token='test-clamped-raster';
  const ctx=createApp({dataDir:dir,adminToken:token}),server=ctx.app.listen(0,'127.0.0.1');
  await once(server,'listening');t.after(()=>{server.close();ctx.close();fs.rmSync(dir,{recursive:true,force:true});});
  const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const p=product();ctx.db.insertProduct(p);
  const pub=ctx.db.publishProduct(p,p.createdAt),settings=defaultScreenSettings();settings.enabled=true;
  const expectedFailures:string[]=[];
  for(const d of [designs[0],designs[1],tinyDesign]){
    const rgba=render(d),canvas=createCanvas(d.w,d.h),cx=canvas.getContext('2d'),image=cx.createImageData(d.w,d.h);
    image.data.set(rgba);cx.putImageData(image,0,0);
    const bytes=canvas.toBuffer('image/png',d===designs[0]?{compressionLevel:0}:undefined);
    if(d===designs[0])assert.ok(bytes.length>4*1024*1024,'actual PNG exceeds old data budget');
    const form=new FormData();form.set('file',new Blob([new Uint8Array(bytes)],{type:'image/png'}),'clamp.png');
    const upload=await fetch(url+'/api/uploads',{method:'POST',body:form});assert.equal(upload.status,200);
    const {file,widthPx,heightPx}=await upload.json(),before=fs.readFileSync(path.join(ctx.db.uploadsDir,file));
    settings.book=keyset(d).map((hex,i)=>({name:'Independent '+i,hex}));
    for(const maxForms of [2,6]){
      settings.maxForms=maxForms;
      const cfg=await fetch(url+'/api/admin/screen-printing',{method:'PUT',headers:{'content-type':'application/json','x-admin-token':token},body:JSON.stringify({settings})});assert.equal(cfg.status,200);
      for(const color of ['#ffffff','#191919']){
        const width=d.axis==='x'?245:210;
        const l:Layer={id:'fixed-layer',pieceId:'front',type:'image',file,cx:200,cy:200,width,height:width*heightPx/widthPx,rotation:d.axis==='x'?13:0,visible:true,srcWidthPx:widthPx,srcHeightPx:heightPx,application:{technique:'screen',technology:'plastisol'}};
        const now=performance.now();
        const response=await fetch(url+'/api/price',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({productId:p.id,productVersion:pub.version,size:FIXED_SIZE,quantity:55,color,technique:SCREEN_NAME,layers:[l]})});assert.equal(response.status,200);
        const q:PriceResponse=await response.json(),g=q.screenGroups?.[0];assert.ok(g?.analysis);
        const count=color==='#ffffff'?3:4;
        const actual=screenSourceInks(g.analysis.inks).map(c=>c.sourceHex).sort();
        const pass=JSON.stringify(actual)===JSON.stringify(keyset(d))&&g.analysis.mode==='tonal'&&!g.analysis.formCountsUnconfirmed&&
          (maxForms<count?q.price===null&&g.formLimit?.estimatedForms===count&&g.formLimit?.maxForms===maxForms&&g.formLimit?.atLeast===false:
            g.forms===count&&!!q.price?.printTotal);
        if(!pass)expectedFailures.push(JSON.stringify({name:d.name,color,maxForms,forms:g.forms,formLimit:g.formLimit,mode:g.analysis.mode,unconfirmed:g.analysis.formCountsUnconfirmed,inks:actual,price:q.price?.printTotal,ms:Math.round(performance.now()-now),reason:g.analysis.reason}));
      }
    }
    assert.deepEqual(fs.readFileSync(path.join(ctx.db.uploadsDir,file)),before,'stored original is untouched');
  }
  assert.deepEqual(expectedFailures,[],'all frozen actual quote cases');
});

test('large photographic PNG remains manual even with two strong opaque candidate plateaus',async t=>{
  if(process.env.SCREEN_SEPARATION_V2==='0'){t.skip();return;}
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-test-clamped-photo-')),token='test-clamped-photo';
  const ctx=createApp({dataDir:dir,adminToken:token}),server=ctx.app.listen(0,'127.0.0.1');
  await once(server,'listening');t.after(()=>{server.close();ctx.close();fs.rmSync(dir,{recursive:true,force:true});});
  const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const p=product();ctx.db.insertProduct(p);
  const pub=ctx.db.publishProduct(p,p.createdAt),settings=defaultScreenSettings();settings.enabled=true;settings.maxForms=6;settings.book=[...blindOptions.book];
  const cfg=await fetch(url+'/api/admin/screen-printing',{method:'PUT',headers:{'content-type':'application/json','x-admin-token':token},body:JSON.stringify({settings})});assert.equal(cfg.status,200);
  const corpus=await makeBlindCorpus();
  for(const id of ['continuum-1','natural-16913-false']){
    const source=corpus.find(c=>c.id===id)!.source;
    const c=createCanvas(source.w,source.h),cx=c.getContext('2d'),im=cx.createImageData(source.w,source.h);im.data.set(source.d);cx.putImageData(im,0,0);
    const w=1200,h=960,large=createCanvas(w,h),lc=large.getContext('2d');
    lc.drawImage(c,0,0,w,h);
    if(id==='continuum-1'){
      lc.fillStyle='#13579b';lc.fillRect(0,0,120,120);
      lc.fillStyle='#dca741';lc.fillRect(w-120,h-120,120,120);
    }
    const bytes=large.toBuffer('image/png'),form=new FormData();
    form.set('file',new Blob([new Uint8Array(bytes)],{type:'image/png'}),'photo.png');
    const upload=await fetch(url+'/api/uploads',{method:'POST',body:form});assert.equal(upload.status,200);
    const {file,widthPx,heightPx}=await upload.json();
    for(const color of ['#ffffff','#191919']){
      const layer:Layer={id:'fixed-layer',pieceId:'front',type:'image',file,cx:200,cy:200,width:240,height:192,rotation:0,visible:true,srcWidthPx:widthPx,srcHeightPx:heightPx,application:{technique:'screen',technology:'plastisol'}};
      const response=await fetch(url+'/api/price',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({productId:p.id,productVersion:pub.version,size:FIXED_SIZE,quantity:55,color,technique:SCREEN_NAME,layers:[layer]})});assert.equal(response.status,200);
      const q:PriceResponse=await response.json(),g=q.screenGroups?.[0];assert.ok(g?.analysis);
      console.log(JSON.stringify({id,color,mode:g.analysis.mode,status:g.analysis.status,codes:g.analysis.reviewCodes,forms:g.forms,formLimit:g.formLimit,price:q.price?.printTotal}));
      assert.equal(q.price,null);assert.equal(g.analysis.formCountsUnconfirmed,true);assert.ok(g.analysis.reviewCodes?.includes('photo'));assert.equal(g.formLimit,undefined);
    }
  }
});
