import {test,type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {once} from 'node:events';
import {Worker} from 'node:worker_threads';
import type {AddressInfo} from 'node:net';
import {createCanvas,loadImage,type Image} from '@napi-rs/canvas';
import {Db} from '../lib/db';
import {createApp} from '../app';
import {UPLOAD_OPACITY_REVISION,makeUploadOpacityProof,matchingUploadOpacityProof,type UploadOpacityProof} from '../lib/uploadOpacityProof';
import {webpPrintDimensions} from '../lib/printUpload';
import {renderScreenProxy} from '../lib/export';
import {verifiedOpaqueMatteFrame} from '../lib/screenOpaqueMatteFrame';
import {layerExtent} from '../../shared/prints';
import {defaultScreenSettings,SCREEN_NAME} from '../../shared/screenSettings';
import {DTF_NAME} from '../../shared/dtf';
import type {Layer,Product,Project,PriceResponse} from '../../shared/types';
import type {ScreenGroupPlan} from '../../shared/screenPricing';
import type {ScreenJob} from '../lib/screenQuote';
import {DEFAULT_PRICING} from '../lib/defaultPricing';

// Synthetic independent 2001×2000 lossless WebP: opaque black background,
// two distinct gray fields. A variant differs only by last native alpha254;
// a second variant has transparent margins. Encoded losslessly offline.
const opaque=Buffer.from('UklGRrIBAABXRUJQVlA4TKUBAAAv0MfzARcgEEhxgpMsFkzxBENJLJji+YXS/AdWfkDcSEqAHmmSVlGfTkT/JyD4n//5n//5n//5n//5n//5n//5n//5n//5n//5n//5n//5n//5n//5n//5n//5n//5n//5n/8/3PtRc8E8avEf//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef//Ef/7kM//M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M///M//78sAA==','base64');
const partial=Buffer.from('UklGRrwBAABXRUJQVlA4TLABAAAv0MfzER8gEEhxgpMsFkzxBENJLJji+YWSgCSx/58jMKr8wCCSpEYgMnjEJALyx47o/wSkSz7yH//xH//xH//xH//xH//xH//xH//xH//xH//xH//xH//xH//xH//xH//xH//xH//xH//xH//9fKmLmjtoi1r4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j//4j/9c5grmP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/7jP/5TrQA=','base64');
const cropped=Buffer.from('UklGRuYAAABXRUJQVlA4TNoAAAAv0MfzEQ8wMtM3UPMf8DDTtk3HH/QY7Fsd0f8JCP/zP//zP//zP//zP//zP//zP//zP//zP//z/ze51x7+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+4z/+60j4n//5n//5n//5n//5n//5n//5n//5n//5n//5n//5n//5n//5n//5n//5n/9bVA==','base64');
const W=2001,H=2000,adminToken='upload-opacity-test-token',sha=(b:Buffer)=>crypto.createHash('sha256').update(b).digest('hex');
const book=['#000000','#4d4d4b','#bab8b6','#ffffff'].map((hex,i)=>({name:'Test '+i,hex}));
function genericProduct():Product{
 const t=new Date().toISOString();return {id:crypto.randomUUID(),name:'Opacity test',status:'draft',version:0,patternId:'',createdAt:t,updatedAt:t,productMode:'apparel',sizeMode:'apparel',baseSize:'M',printPricing:'dtf',screenPrinting:{enabled:true},
  pieces:[{id:'front',name:'Front',side:'front',glbKey:'front',width:600,height:600,contour:[[0,0],[600,0],[600,600],[0,600]]}],sizes:[{name:'M',scale:1,widthCm:60,lengthCm:60}],colors:[{name:'White',hex:'#ffffff',dark:false}],fabric:DEFAULT_PRICING.fabrics[0].name,techniques:[DTF_NAME],garmentRates:[100,90,80,70]};
}
function pad(bytes:Buffer,size:number){assert.ok(size>=bytes.length+8&&size%2===0);const b=Buffer.alloc(size);b.set(bytes);b.writeUInt32LE(size-8,4);b.write('JUNK',bytes.length,4,'ascii');b.writeUInt32LE(size-bytes.length-8,bytes.length+4);return b;}

// Additive v4→5 migration, exact server record validation and FK cleanup.
test('upload opacity provenance migration preserves old unknown uploads and transaction/cascade authority',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'opacity-db-'));let db=new Db(dir);t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
 const old={file:crypto.randomUUID()+'.webp',widthPx:W,heightPx:H,palette:[],createdAt:new Date().toISOString()};db.insertUpload(old);
 db.db.exec('DROP TABLE eskiz_intake_deliveries; DROP TABLE order_download_links; ALTER TABLE orders DROP COLUMN telegram_progress; DROP TABLE upload_opacity_proofs; PRAGMA user_version=4;');db.close();db=new Db(dir);
 assert.equal(db.db.pragma('user_version',{simple:true}),7);assert.deepEqual(db.getUpload(old.file),old);assert.equal(db.getUploadOpacityProof(old.file),undefined);
 const fresh={...old,file:crypto.randomUUID()+'.webp'},proof=makeUploadOpacityProof(fresh.file,opaque,W,H)!;assert.ok(proof);assert.match(proof.revision,/napi-canvas-\d+\.\d+\.\d+/);
 assert.throws(()=>db.insertUpload(fresh,{...proof,widthPx:W+1}));assert.equal(db.getUpload(fresh.file),null);
 db.db.exec("CREATE TRIGGER reject_opacity BEFORE INSERT ON upload_opacity_proofs BEGIN SELECT RAISE(ABORT,'test failure'); END;");
 assert.throws(()=>db.insertUpload(fresh,proof));assert.equal(db.getUpload(fresh.file),null,'proof insert rolls back upload row too');
 db.db.exec('DROP TRIGGER reject_opacity;');db.insertUpload(fresh,proof);assert.deepEqual(db.getUploadOpacityProof(fresh.file),proof);assert.deepEqual(db.getUpload(fresh.file),fresh);assert.deepEqual(db.allUploads().find(u=>u.file===fresh.file),fresh);
 db.db.prepare('UPDATE upload_opacity_proofs SET revision=? WHERE file=?').run('old-decoder',fresh.file);assert.equal(db.getUploadOpacityProof(fresh.file),undefined);
 db.deleteUpload(fresh.file);assert.equal((db.db.prepare('SELECT count(*) AS n FROM upload_opacity_proofs').get() as {n:number}).n,0);
});

async function instance(t:TestContext){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'opacity-upload-'));const app=createApp({dataDir:dir,adminToken});const server=app.app.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.close();app.close();fs.rmSync(dir,{recursive:true,force:true});});
 const url='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function json<T=any>(r:Response,status=200):Promise<T>{const x=await r.json();assert.equal(r.status,status,JSON.stringify(x));return x;}
 async function upload(bytes:Buffer,name='sample.webp',status=200){const f=new FormData();f.set('file',new Blob([new Uint8Array(bytes)],{type:'image/webp'}),name);return json(await fetch(url+'/api/uploads',{method:'POST',body:f}),status);}
 const settings=defaultScreenSettings();settings.enabled=true;settings.book=book;settings.maxForms=6;
 await json(await fetch(url+'/api/admin/screen-printing',{method:'PUT',headers:{'content-type':'application/json','x-admin-token':adminToken},body:JSON.stringify({settings})}));
 const p=genericProduct();app.db.insertProduct(p);const product=app.db.publishProduct(p,p.createdAt);
 const layer=(file:string)=>({id:crypto.randomUUID(),type:'image',file,pieceId:'front',cx:300,cy:300,width:200,height:200*H/W,rotation:27,visible:true,application:{technique:'screen',technology:'plastisol'}});
 const design=(l:ReturnType<typeof layer>)=>({productId:p.id,productVersion:product.version,size:'M',quantity:55,color:'#ffffff',technique:SCREEN_NAME,layers:[l]});
 const send=async(path:string,d:unknown,status=200)=>json(await fetch(url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(d)}),status);
 return {...app,upload,layer,design,send,product};
}

test('actual upload stores server-only exact opaque8 proof; hidden native alpha, false hint, crop, small and animation do not',async t=>{
 const a=await instance(t),source=pad(opaque,partial.length);assert.deepEqual(webpPrintDimensions(source),{width:W,height:H});
 const native=await a.upload(source,'not-actually-png.png');assert.equal(native.kind,'webp');assert.equal(native.trimmed,false);assert.equal(native.opaqueWebp,undefined);assert.equal(native.opaqueUploadProof,undefined);
 assert.deepEqual(fs.readFileSync(path.join(a.db.uploadsDir,native.file)),source);
 const proof=a.db.getUploadOpacityProof(native.file)!;assert.equal(proof.sha256,sha(source));assert.equal(proof.byteLength,source.length);assert.equal(proof.widthPx,W);assert.equal(proof.heightPx,H);assert.equal(proof.revision,UPLOAD_OPACITY_REVISION);
 const hidden=await a.upload(partial);assert.equal(hidden.trimmed,false);assert.equal(a.db.getUploadOpacityProof(hidden.file),undefined);
 // The bitstream hint is not authoritative. Native last alpha254 remains.
 const hinted=Buffer.from(partial);assert.equal(hinted.toString('ascii',12,16),'VP8L');hinted[24]&=~0x10;
 const hi=await a.upload(hinted);assert.equal(a.db.getUploadOpacityProof(hi.file),undefined);
 const c=await a.upload(cropped);assert.equal(c.trimmed,true);assert.equal(c.kind,'png');assert.equal(a.db.getUploadOpacityProof(c.file),undefined);
 const cv=createCanvas(8,8),g=cv.getContext('2d');g.fillStyle='black';g.fillRect(0,0,8,8);const small=await a.upload(cv.toBuffer('image/webp',100));assert.equal(a.db.getUploadOpacityProof(small.file),undefined);
 // ANIM chunk even on a formerly static RIFF is rejected by upload preflight.
 const anim=pad(opaque,opaque.length+8);anim.write('ANIM',opaque.length,4);assert.match((await a.upload(anim,'animated.webp',400)).error,/Анимированные/);
 const oldPost=Worker.prototype.postMessage,posts:(UploadOpacityProof|undefined)[]=[];
 Worker.prototype.postMessage=function(v:any,...args:any[]){if(v?.geometryKey&&v?.project?.layers?.[0]?.file===native.file)posts.push(v.opaqueUploadProof);return (oldPost as any).call(this,v,...args);};t.after(()=>{Worker.prototype.postMessage=oldPost;});
 const l=a.layer(native.file),design=a.design(l);
 const first=await a.send('/api/price',design);assert.ok(first.screenGroups?.[0]?.hasVisibleArtwork);assert.ok(posts.some(p=>p?.sha256===proof.sha256));
 const count=posts.length;await a.send('/api/price',design);assert.equal(posts.length,count,'same trusted proof cache hit');
 a.db.db.prepare('DELETE FROM upload_opacity_proofs WHERE file=?').run(native.file);
 const claimed={...l,opaqueWebp:true,opaqueUploadProof:proof};const opened=await a.send('/api/projects',a.design(claimed),201);
 assert.equal(opened.project.layers[0].opaqueUploadProof,undefined);assert.equal(opened.project.layers[0].opaqueWebp,undefined);
 assert.ok(posts.length>count,'proof removal changes cache identity');assert.equal(posts.at(-1),undefined,'client proof claim is ignored');
});

test('trusted large VP8L witness needs exact worker source digest, length, dimensions and existing matte geometry',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'opacity-source-proof-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=crypto.randomUUID()+'.webp',full=path.join(dir,file),bytes=pad(opaque,partial.length);fs.writeFileSync(full,bytes);
 const proof=makeUploadOpacityProof(file,bytes,W,H)!;assert.ok(proof);
 const product=genericProduct(),l:Layer={id:'img',type:'image',file,pieceId:'front',cx:300,cy:300,width:200,height:200*H/W,rotation:27,visible:true,srcWidthPx:W,srcHeightPx:H};
 const project:Project={id:'p',productId:product.id,productVersion:product.version,color:'#ffffff',size:'M',technique:SCREEN_NAME,quantity:55,safeMarginMm:5,createdAt:product.createdAt,updatedAt:product.updatedAt,layers:[l]};
 const plan:ScreenGroupPlan={size:'M',pieceId:'front',label:'Front',layerIndices:[0],layerIds:['img'],...layerExtent(l),format:'А3',widthMm:l.width,heightMm:l.height,quantity:55,technology:'plastisol',effects:[],members:[]};
 const job:ScreenJob={dataDir:dir,uploadsDir:dir,fontManifest:null,product,project,plan,geometryKey:'test',options:{fabricHex:'#ffffff',technology:'plastisol',maxForms:6,book},opaqueUploadProof:proof};
 const cache=new Map<string,Image>(),decodedSources=new Map<string,{width:number;height:number}>();
 const render=()=>renderScreenProxy(product,project,plan,dir,undefined,512,{imageCache:cache,decodedSources});
 const actual=await render();assert.equal(cache.size,0);assert.deepEqual(decodedSources.get(full),{width:W,height:H});
 assert.ok(await verifiedOpaqueMatteFrame(job,actual,cache,decodedSources,Infinity,sha(bytes)));
 assert.equal(await verifiedOpaqueMatteFrame({...job,opaqueUploadProof:undefined},actual,cache,decodedSources,Infinity,sha(bytes)),undefined);
 for(const bad of [{...proof,sha256:'0'.repeat(64)},{...proof,revision:'old'}, {...proof,widthPx:W+1},{...proof,byteLength:bytes.length+1}])
  assert.equal(await verifiedOpaqueMatteFrame({...job,opaqueUploadProof:bad},actual,cache,decodedSources,Infinity,sha(bytes)),undefined);
 assert.equal(await verifiedOpaqueMatteFrame(job,actual,cache,decodedSources),undefined,'proof alone without worker source digest is insufficient');
 const clipped={...job,plan:{...plan,x0:plan.x0+1}};assert.equal(await verifiedOpaqueMatteFrame(clipped,actual,cache,decodedSources,Infinity,sha(bytes)),undefined);
 const effects={...job,plan:{...plan,effects:['foil']}};assert.equal(await verifiedOpaqueMatteFrame(effects,actual,cache,decodedSources,Infinity,sha(bytes)),undefined);
 assert.equal(partial.length,bytes.length);fs.writeFileSync(full,partial);const changed=await render();
 assert.equal(await verifiedOpaqueMatteFrame(job,changed,cache,decodedSources,Infinity,sha(partial)),undefined,'same-size source replacement with different digest cannot borrow proof');
 assert.equal(matchingUploadOpacityProof(proof,file,W,H,partial.length,sha(partial)),undefined);
});
