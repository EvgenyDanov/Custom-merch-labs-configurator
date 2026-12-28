/** Real WebGL regression over a complete turn, including oblique angles.
 * SCREEN_PREVIEW_PLAYWRIGHT=/path/to/node_modules/playwright \
 * SCREEN_PREVIEW_CHROMIUM=/path/to/chromium node --import tsx deploy/check-cloth-winding.mjs
 * Optional SCREEN_PREVIEW_CLASSIC_FIXTURE=/path/to/private/classic.glb
 * compares the real problematic CLO export with an independent, explicitly
 * rewound reference. No customer assets are committed.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {loadImage,createCanvas} from '@napi-rs/canvas';
import {createServer} from 'vite';
import {parsePatternSvg} from '../server/lib/svgPattern.ts';
import {readGlbGeometry} from '../server/lib/glbGeometry.ts';
import {matchMeshesToPieces} from '../server/lib/shapeMatch.ts';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const {chromium}=createRequire(import.meta.url)(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const source=fs.readFileSync(path.join(root,'examples/test-tshirt-clo.glb'));
function parseGlb(b){return JSON.parse(b.subarray(20,20+b.readUInt32LE(12)));}
function indices(b,a,j){
  assert.ok([5123,5125].includes(a.componentType)&&a.type==='SCALAR');
  const v=j.bufferViews[a.bufferView],width=a.componentType===5123?2:4,start=28+b.readUInt32LE(12)+(v.byteOffset||0)+(a.byteOffset||0),stride=v.byteStride||width;
  return {start,stride,width,read:i=>width===2?b.readUInt16LE(i):b.readUInt32LE(i),write:(i,n)=>width===2?b.writeUInt16LE(n,i):b.writeUInt32LE(n,i)};
}
function rewind(b){
  const out=Buffer.from(b),j=parseGlb(out),seen=new Set();
  for(const m of j.meshes)for(const p of m.primitives){
    if(seen.has(p.indices))continue;seen.add(p.indices);
    const a=j.accessors[p.indices],v=indices(out,a,j);
    for(let i=0;i<a.count;i+=3){const k=v.start+(i+1)*v.stride,l=k+v.stride,x=v.read(k),y=v.read(l);v.write(k,y);v.write(l,x);}
  }
  return out;
}
function indexHashes(b){
  const j=parseGlb(b);
  return Object.fromEntries(j.meshes.map(m=>[m.name,m.primitives.map(p=>{
    const a=j.accessors[p.indices],v=indices(b,a,j);let h=2166136261;
    for(let i=0;i<a.count;i++)h=Math.imul(h^v.read(v.start+i*v.stride),16777619);
    return h>>>0;
  }).sort((a,b)=>a-b)]));
}
const pieces=parsePatternSvg(fs.readFileSync(path.join(root,'examples/test-tshirt-clo-300dpi.svg'),'utf8'),{mmPerUnit:25.4/300}).pieces.map((p,i)=>({...p,id:'p'+i,side:'other'}));
const bindings=matchMeshesToPieces(readGlbGeometry(source),pieces).bindings;
const base={name:'Cloth winding regression',version:1,status:'published',patternId:'p',colors:[],sizes:[{name:'L',scale:1}],fabric:'Хлопок',techniques:['ДТФ'],pieces,glbBindings:bindings,createdAt:'',updatedAt:'',textile:{kind:'cotton',size:23,strength:66,crosswise:true}};
const products=[{id:'original',bytes:source,product:base,reference:source},{id:'reversed',bytes:rewind(source),product:base,reference:source}];
if(process.env.SCREEN_PREVIEW_CLASSIC_FIXTURE){
  const bytes=fs.readFileSync(process.env.SCREEN_PREVIEW_CLASSIC_FIXTURE),json=parseGlb(bytes),correct=rewind(bytes);
  const pieces=json.meshes.map((m,i)=>{
    const uv=json.accessors[m.primitives[0].attributes.TEXCOORD_0],w=Math.max(40,1000*(uv.max[0]-uv.min[0])),h=Math.max(40,1000*(uv.max[1]-uv.min[1]));
    return {id:'p'+i,name:m.name,width:w,height:h,glbKey:'p'+i,side:'other',contour:[[0,0],[w,0],[w,h],[0,h]]};
  });
  const product={...base,pieces,glbBindings:json.meshes.map((m,i)=>({mesh:m.name,role:'print',pieceId:pieces[i].id}))};
  products.push({id:'classic',bytes,product,reference:correct},{id:'classic-reference',bytes:correct,product,reference:correct});
}
const server=await createServer({configFile:path.join(root,'web/vite.config.ts'),server:{host:'localhost',port:0,strictPort:true,hmr:false,ws:false,watch:null},clearScreen:false});
let browser;
try{
  await server.listen();
  browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:440,height:440}}),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));
  page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('404'))errors.push(m.text());});
  await page.route('**/cloth-winding.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body style="margin:0"><div id="p" style="position:relative;width:440px;height:440px"></div></body>'}));
  await page.route('**/@vite/client*',r=>r.fulfill({contentType:'text/javascript',body:'export function updateStyle(){} export function removeStyle(){} export function createHotContext(){return {accept(){},dispose(){},prune(){},on(){},send(){},invalidate(){},data:{}};} export function injectQuery(u){return u;}'}));
  for(const {id,bytes} of products)await page.route('**/'+id+'.glb',r=>r.fulfill({body:bytes,contentType:'model/gltf-binary'}));
  await page.goto('http://localhost:'+server.httpServer.address().port+'/cloth-winding.html');
  await page.evaluate(async()=>{const {Preview3D}=await import('/src/preview3d.ts');window.preview=new Preview3D(document.querySelector('#p'));});
  const frames=new Map();
  async function load(product,id){
    const result=await page.evaluate(async({product,id})=>{
      const p=window.preview;p.setColor('#ffffff');
      const ready=new Promise(r=>p.onModelLoaded=r);
      p.setProduct({...product,id,glbUrl:'/'+id+'.glb'});
      const report=await Promise.race([ready,new Promise((_,j)=>setTimeout(()=>j(Error('GLB timeout')),18000))]);
      const deadline=Date.now()+10000;while([...p.textileMaps.values()].some(t=>!t.source)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,40));
      const hashes=Object.fromEntries([...p.unitMeshes].map(([key,parts])=>[key,parts.map(m=>{const ix=m.geometry.index;let h=2166136261;for(let i=0;i<ix.count;i++)h=Math.imul(h^ix.getX(i),16777619);return h>>>0;}).sort((a,b)=>a-b)]));
      return {missing:report.missingPieces,count:p.printZones.length,maps:p.garmentMats.filter(m=>m.normalMap).length,hashes};
    },{product,id});
    assert.deepEqual(result.missing,[]);assert.ok(result.count>0);
    assert.equal(result.maps,result.count);
    return result.hashes;
  }
  async function capture(mode,yaw,pitch,color){
    const result=await page.evaluate(({mode,yaw,pitch,color})=>{
      const p=window.preview;p.setLighting({schemaVersion:2,mode,keyIntensity:1.35,fillIntensity:.45,rimIntensity:.8,ambientIntensity:.75,environmentIntensity:.25,exposure:.73,angle:0,elevation:0});
      p.setColor(color);const t=p.controls.target,dist=p.camera.position.distanceTo(t),a=yaw*Math.PI/180,b=pitch*Math.PI/180;
      p.camera.position.set(t.x-dist*Math.sin(a)*Math.cos(b),t.y+dist*Math.sin(b),t.z+dist*Math.cos(a)*Math.cos(b));p.controls.update();p.renderFrame(false,false);
      return p.renderer.domElement.toDataURL('image/png');
    },{mode,yaw,pitch,color});
    return Buffer.from(result.split(',')[1],'base64');
  }
  async function luma500(buf){
    const im=await loadImage(buf),canvas=createCanvas(im.width,im.height),ctx=canvas.getContext('2d');ctx.drawImage(im,0,0);
    const rgba=ctx.getImageData(0,0,im.width,im.height).data;
    let x0=im.width,y0=im.height,x1=0,y1=0;
    for(let y=0;y<im.height;y++)for(let x=0;x<im.width;x++)if(rgba[(y*im.width+x)*4+3]>245){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);}
    const luma=[];
    for(let y=Math.round(y0+.30*(y1-y0));y<=Math.round(y0+.8*(y1-y0));y++)for(let x=Math.round(x0+.36*(x1-x0));x<=Math.round(x0+.64*(x1-x0));x++){const i=(y*im.width+x)*4;if(rgba[i+3]>245)luma.push(.2126*rgba[i]+.7152*rgba[i+1]+.0722*rgba[i+2]);}
    assert.ok(luma.length>1500,'complete visible garment');luma.sort((a,b)=>a-b);return luma[Math.floor(luma.length/2)];
  }
  const cases=[
    ...[0,30,45,65,90,120,135,150,180,210,240,270,300,330].map(yaw=>['static',yaw,0,'#ffffff']),
    ['static',45,20,'#ffffff'],['static',135,-15,'#ffffff'],
    ['static',45,0,'#191919'],['static',135,0,'#804020'],
    ['dynamic',0,0,'#ffffff'],['dynamic',45,0,'#ffffff'],['dynamic',180,0,'#ffffff'],['off',65,0,'#ffffff']
  ];
  for(const {id,product,reference} of products){
    assert.deepEqual(await load(product,id),indexHashes(reference),'render indices correspond to consistently oriented reference '+id);
    for(const c of cases){
      const buf=await capture(...c);const key=[id,...c].join('|');
      frames.set(key,createHash('sha256').update(buf).digest('hex'));
      if(process.env.SCREEN_PREVIEW_CAPTURE_DIR){const dir=process.env.SCREEN_PREVIEW_CAPTURE_DIR;fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,[id,...c].join('-')+'.png'),buf);}
      if(c[0]==='static'&&c[2]===0&&c[3]==='#ffffff') console.log(id,c[1],(await luma500(buf)).toFixed(1));
    }
  }
  for(const [a,b] of [['original','reversed'],...(products.length>2?[['classic','classic-reference']]:[])])for(const c of cases){
    assert.equal(frames.get([a,...c].join('|')),frames.get([b,...c].join('|')),a+' matches explicit consistent reference at '+c.join('/'));
  }
  // Recover the exact old Classic index for the front comparison in this
  // disposable viewer only. The new normal decision must improve brightness.
  if(products.length>2){
    const classic=products[2];await load(classic.product,'classic');
    const corrected=await luma500(await capture('static',0,0,'#ffffff'));
    await page.evaluate(async()=>{const {reverseClothIndex}=await import('/src/clothWinding.ts');for(const parts of window.preview.unitMeshes.values())for(const mesh of parts)reverseClothIndex(mesh.geometry);});
    const old=await luma500(await capture('static',0,0,'#ffffff'));
    console.log('Classic front old -> corrected',old.toFixed(1),corrected.toFixed(1));
    assert.ok(corrected-old>12);
  }
  assert.deepEqual(errors,[]);
  console.log('Cloth winding: exact reference image at',cases.length,'views per pair, including full turn, oblique, pitch, colors and all light modes.');
}finally{await browser?.close();await server.close();}
