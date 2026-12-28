/** Real WebGL regression for inconsistent normal/winding in apparel.
 * npm ci; install playwright in a separate tools folder if needed.
 * SCREEN_PREVIEW_PLAYWRIGHT=/path/to/node_modules/playwright \
 * SCREEN_PREVIEW_CHROMIUM=/path/to/chromium node --import tsx deploy/check-cloth-facing.mjs
 * Optional SCREEN_PREVIEW_CLASSIC_FIXTURE=/path/to/private/classic.glb adds
 * the independent real CLO export; the source itself is not in this repo.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { createServer } from 'vite';
import {parsePatternSvg} from '../server/lib/svgPattern.ts';
import {readGlbGeometry} from '../server/lib/glbGeometry.ts';
import {matchMeshesToPieces} from '../server/lib/shapeMatch.ts';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const {chromium}=createRequire(import.meta.url)(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const source=fs.readFileSync(path.join(root,'examples/test-tshirt-clo.glb'));
function parseGlb(b){return JSON.parse(b.subarray(20,20+b.readUInt32LE(12)));}
function reversedNormals(b){
  const out=Buffer.from(b),json=parseGlb(out),bin=28+out.readUInt32LE(12);
  const seen=new Set();
  for(const m of json.meshes)for(const prim of m.primitives){
    const i=prim.attributes.NORMAL;
    if(seen.has(i))continue;seen.add(i);
    const a=json.accessors[i],v=json.bufferViews[a.bufferView];
    assert.equal(a.componentType,5126);assert.equal(a.type,'VEC3');
    const start=bin+(v.byteOffset||0)+(a.byteOffset||0);
    for(let n=0;n<a.count;n++)for(let c=0;c<3;c++){
      const offset=start+n*(v.byteStride||12)+c*4;
      out.writeFloatLE(-out.readFloatLE(offset),offset);
    }
  }
  return out;
}
const pieces=parsePatternSvg(fs.readFileSync(path.join(root,'examples/test-tshirt-clo-300dpi.svg'),'utf8'),{mmPerUnit:25.4/300}).pieces.map((p,i)=>({...p,id:'p'+i,side:'other'}));
const bindings=matchMeshesToPieces(readGlbGeometry(source),pieces).bindings;
const base={name:'Cloth facing regression',version:1,status:'published',patternId:'p',colors:[],sizes:[{name:'L',scale:1}],fabric:'Хлопок',techniques:['ДТФ'],pieces,glbBindings:bindings,createdAt:'',updatedAt:''};
const products=[{id:'original',bytes:source,product:base},{id:'reversed',bytes:reversedNormals(source),product:base}];
if(process.env.SCREEN_PREVIEW_CLASSIC_FIXTURE){
  const bytes=fs.readFileSync(process.env.SCREEN_PREVIEW_CLASSIC_FIXTURE),json=parseGlb(bytes);
  const pieces=json.meshes.map((m,i)=>{
    const uv=json.accessors[m.primitives[0].attributes.TEXCOORD_0],w=Math.max(40,1000*(uv.max[0]-uv.min[0])),h=Math.max(40,1000*(uv.max[1]-uv.min[1]));
    return {id:'p'+i,name:m.name,width:w,height:h,side:'other'};
  });
  products.push({id:'classic',bytes,product:{...base,pieces,glbBindings:json.meshes.map((m,i)=>({mesh:m.name,role:'print',pieceId:pieces[i].id}))}});
}
const server=await createServer({configFile:path.join(root,'web/vite.config.ts'),server:{host:'localhost',port:0,strictPort:true,hmr:false,ws:false,watch:null},clearScreen:false});
let browser;
try{
  await server.listen();
  browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:520,height:520}});
  const errors=[];
  page.on('pageerror',err=>errors.push(String(err)));
  page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('404'))errors.push(m.text());});
  await page.route('**/cloth-test.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body style="margin:0"><div id="p" style="position:relative;width:520px;height:520px"></div></body>'}));
  await page.route('**/@vite/client*',r=>r.fulfill({contentType:'text/javascript',body:'export function updateStyle(){} export function removeStyle(){} export function createHotContext(){return {accept(){},dispose(){},prune(){},on(){},send(){},invalidate(){},data:{}};} export function injectQuery(u){return u;}'}));
  for(const {id,bytes} of products)await page.route('**/'+id+'.glb',r=>r.fulfill({body:bytes,contentType:'model/gltf-binary'}));
  await page.goto('http://localhost:'+server.httpServer.address().port+'/cloth-test.html');
  await page.evaluate(async()=>{const {Preview3D}=await import('/src/preview3d.ts');window.preview=new Preview3D(document.querySelector('#p'));});
  const frames=new Map();
  async function load(product,id,corrected,textile){
    const result=await page.evaluate(async({product,id,corrected,textile})=>{
      const p=window.preview;p.clearGarmentModel();p.clothFacingAvailable=corrected;p.setColor('#ffffff');
      const ready=new Promise(r=>p.onModelLoaded=r);
      p.setProduct({...product,id,glbUrl:'/'+id+'.glb',...(textile?{textile:{kind:'cotton',size:23,strength:66,crosswise:true}}:{})});
      const report=await Promise.race([ready,new Promise((_,j)=>setTimeout(()=>j(Error('GLB timeout')),18000))]);
      if(textile){const deadline=Date.now()+10000;while([...p.textileMaps.values()].some(t=>!t.source)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,40));}
      return {missing:report.missingPieces,count:p.printZones.length,hooks:p.clothFacingRestorers.size,maps:p.garmentMats.filter(m=>m.normalMap).length};
    },{product,id,corrected,textile});
    assert.deepEqual(result.missing,[]);assert.ok(result.count>0);
    assert.equal(result.hooks,corrected?result.count:0);assert.equal(result.maps,textile?result.count:0);
  }
  async function capture(mode,side,color='#ffffff'){
    const result=await page.evaluate(({mode,side,color})=>{
      const p=window.preview;p.setLighting({schemaVersion:2,mode,keyIntensity:1.35,fillIntensity:.45,rimIntensity:.8,ambientIntensity:.75,environmentIntensity:.25,exposure:.73,angle:0,elevation:0});p.setColor(color);p.face(side);p.renderFrame(false,false);
      return p.renderer.domElement.toDataURL('image/png');
    },{mode,side,color});
    const bytes=Buffer.from(result.split(',')[1],'base64'),im=await loadImage(bytes),canvas=createCanvas(im.width,im.height),ctx=canvas.getContext('2d');ctx.drawImage(im,0,0);
    const rgba=ctx.getImageData(0,0,im.width,im.height).data;
    let x0=im.width,y0=im.height,x1=0,y1=0;
    for(let y=0;y<im.height;y++)for(let x=0;x<im.width;x++)if(rgba[(y*im.width+x)*4+3]>245){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);}
    const luma=[];
    for(let y=Math.round(y0+.30*(y1-y0));y<=Math.round(y0+.8*(y1-y0));y++)for(let x=Math.round(x0+.36*(x1-x0));x<=Math.round(x0+.64*(x1-x0));x++){const i=(y*im.width+x)*4;if(rgba[i+3]>245)luma.push(.2126*rgba[i]+.7152*rgba[i+1]+.0722*rgba[i+2]);}
    assert.ok(luma.length>2000,'visible garment torso');luma.sort((a,b)=>a-b);
    return {rgba,median:luma[Math.floor(luma.length/2)]};
  }
  const key=(id,t,c,m,s,color='#ffffff')=>[id,t,c,m,s,color].join('|');
  for(const {id,product} of products)for(const textile of [false,true])for(const corrected of [false,true]){
    await load(product,id,corrected,textile);
    for(const mode of ['static','dynamic'])for(const side of ['front','back']){
      const f=await capture(mode,side);frames.set(key(id,textile,corrected,mode,side),f);
      console.log(id,textile?'cotton':'plain',corrected?'corrected':'legacy',mode,side,f.median.toFixed(1));
    }
    if(textile&&corrected)frames.set(key(id,textile,corrected,'static','front','#191919'),await capture('static','front','#191919'));
  }
  for(const textile of [false,true])for(const mode of ['static','dynamic'])for(const side of ['front','back']){
    const a=frames.get(key('original',textile,true,mode,side)),b=frames.get(key('reversed',textile,true,mode,side));
    assert.ok(Math.abs(a.median-b.median)<.8,'inverting source normals does not change corrected brightness');
    let alpha=0,large=0,opaque=0;
    for(let i=0;i<a.rgba.length;i+=4){if(a.rgba[i+3]!==b.rgba[i+3])alpha++;if(a.rgba[i+3]>245&&b.rgba[i+3]>245){opaque++;if(Math.max(...[0,1,2].map(c=>Math.abs(a.rgba[i+c]-b.rgba[i+c])))>5)large++;}}
    assert.equal(alpha,0,'unchanged silhouette');assert.ok(large/opaque<.02,'corrected images match independently inverted normals');
  }
  const old=frames.get(key('original',true,false,'static','front')),fixed=frames.get(key('original',true,true,'static','front'));
  assert.ok(Math.abs(old.median-fixed.median)<3,'existing original garment not brightened globally');
  if(products.some(p=>p.id==='classic')){
    const prior=frames.get(key('classic',true,false,'static','front')),after=frames.get(key('classic',true,true,'static','front'));
    assert.ok(after.median-prior.median>12,'mixed-winding real CLO export brightens appropriately');
    assert.ok(Math.abs(after.median-fixed.median)<12,'same color and textile, comparable brightness');
  }
  const da=frames.get(key('original',true,true,'static','front','#191919')),db=frames.get(key('reversed',true,true,'static','front','#191919'));
  assert.ok(Math.abs(da.median-db.median)<.8&&da.median<55,'dark fabric stays dark and orientation invariant');
  // Simulate a driver rejecting the optional normal hook. The viewer must keep
  // drawing the entire source garment using the old lighting, not a blank mesh.
  await load(base,'original',true,true);
  await page.evaluate(()=>{const p=window.preview;p.renderer.debug.onShaderError({getProgramInfoLog:()=> 'simulated optional cloth shader failure',getShaderInfoLog:()=>'',getShaderSource:()=> 'vec3 cmlClothFacingNormal;'}, {},{},{});});
  const fallback=await capture('static','front');
  assert.deepEqual(fallback.rgba,old.rgba);
  assert.equal(await page.evaluate(()=>window.preview.clothFacingAvailable),false);
  assert.deepEqual(errors,[]);
  console.log('Cloth facing: reversed normals, real model, textures, black fabric, silhouette and shader fallback passed.');
}finally{await browser?.close();await server.close();}
