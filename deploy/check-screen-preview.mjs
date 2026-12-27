/** Optional real-WebGL regression (no production DB/server or additional dependency).
 * npm ci; install playwright in a separate tools folder if needed; then:
 * SCREEN_PREVIEW_PLAYWRIGHT=/path/to/node_modules/playwright \
 * SCREEN_PREVIEW_CHROMIUM=/path/to/chromium node --import tsx deploy/check-screen-preview.mjs
 * With locally available playwright, both environment variables may be omitted.
 * For selective effects, use separate small WebGL checks in a fresh browser:
 * SCREEN_PREVIEW_SCOPED_ONLY=1 (materials, 2D/3D highlight, snapshot isolation);
 * SCREEN_PREVIEW_SCOPED_DRAG_ONLY=1 (low/high rendering); or
 * SCREEN_PREVIEW_SCOPED_RESTORE_ONLY=1 (source/geometry/resource restoration).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createServer } from 'vite';
import { parsePatternSvg } from '../server/lib/svgPattern.ts';
import { readGlbGeometry } from '../server/lib/glbGeometry.ts';
import { matchMeshesToPieces } from '../server/lib/shapeMatch.ts';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require=createRequire(import.meta.url);
const { chromium }=require(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const scopedDrag=process.env.SCREEN_PREVIEW_SCOPED_DRAG_ONLY==='1';
const scopedRestore=process.env.SCREEN_PREVIEW_SCOPED_RESTORE_ONLY==='1';
const scopedOnly=process.env.SCREEN_PREVIEW_SCOPED_ONLY==='1'||scopedDrag||scopedRestore;
const glbPath=path.join(root,'examples','test-tshirt-clo.glb');
const pieces=parsePatternSvg(fs.readFileSync(path.join(root,'examples','test-tshirt-clo-300dpi.svg'),'utf8'),{mmPerUnit:25.4/300}).pieces.map((p,i)=>({...p,id:`p${i+1}`,side:'other',glbKey:`k${i}`}));
const bindings=matchMeshesToPieces(readGlbGeometry(fs.readFileSync(glbPath)),pieces).bindings;
const product={id:'preview-fixture',name:'Preview regression',version:1,status:'published',patternId:'p',colors:[],sizes:[{name:'M',scale:1}],fabric:'Хлопок',techniques:['ДТФ'],pieces,glbUrl:'/test-model.glb',glbBindings:bindings,createdAt:'',updatedAt:'',textile:{kind:'cotton',size:15,strength:48}};
const transparent='<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><path d="M0 0 H240 V180 H0Z M38 38H202V142H38Z" fill="#d5d5d5" fill-rule="evenodd"/><circle cx="120" cy="90" r="24" fill="#dd251b"/><path d="M0 0H44V36H0Z" fill="#1d9b21"/><path d="M196 144h44v36h-44Z" fill="#151b26"/></svg>';
const phosphor='<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><path d="M0 0H60V180H0Z" fill="#ffffff"/><path d="M60 0H120V180H60Z" fill="#808080"/><path d="M120 0H180V180H120Z" fill="#000000"/><path d="M180 0H240V180H180Z" fill="#ff0000"/></svg>';
const reflectiveCity='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="260" viewBox="0 0 320 260"><rect width="320" height="260" fill="#030303"/><circle cx="245" cy="61" r="24" fill="#d44c38"/><path fill="#565656" d="M16 154l16-62 13 40 14-50 13 68 18-88 15 71 17-44 13 50 14-62 13 65 34-28v40z"/><path fill="#fff" d="M158 148V69h36v79zm42 0V94h27v54zm33 0V83h38v65z"/><g fill="#242424">'+Array.from({length:5},(_,i)=>Array.from({length:3},(_,j)=>`<rect x="${163+j*8}" y="${76+i*12}" width="3" height="7"/>`).join('')).join('')+'<rect x="245" y="91" width="4" height="11"/></g><path fill="#aaa" d="M12 160q148-22 292 0v5q-144-12-292 1z"/><g fill="#fff">'+Array.from({length:12},(_,i)=>`<rect x="${36+(i%3)*16}" y="${174+i*5}" width="${250-i*11}" height="${i%2?1.6:2.4}"/>`).join('')+'</g><g stroke="#8c8c8c" stroke-width="1" opacity=".8">'+Array.from({length:12},(_,i)=>`<path d="M${25+i*6} 167l18 35"/>`).join('')+'</g><text x="160" y="36" font-size="21" font-family="sans-serif" font-weight="bold" text-anchor="middle" fill="#e9e9e9">NORTH CITY</text><text x="160" y="249" font-size="14" font-family="sans-serif" font-weight="bold" text-anchor="middle" fill="#fff">STUDIO SAMPLE</text></svg>';
// Generated generic colors used to exercise hue families; not Pantone values.
const neonColors=['#eeeeee','#808080','#000000','#a63386','#48963c','#b96725','#2696aa','#385bb2'];
const neon='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180">'+neonColors.map((c,i)=>`<rect x="${i*40}" width="40" height="180" fill="${c}"/>`).join('')+'</svg>';
// Synthetic multitone artwork: dark forest, slate, muted sage, plum, warm
// earth and olive gradients with linework/transparency. Independent from
// customer uploads and intentionally unlike the simple stripe fixture.
const complexRanges=[['#12372a','#406958'],['#192e53','#60758f'],['#4d5f50','#a1b29a'],['#392439','#80617b'],['#503121','#9a8175'],['#55583c','#9e9a7a']];
const neonComplex='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180"><defs>'+complexRanges.map((range,i)=>`<linearGradient id="t${i}" x1="0" x2="1" y1="0" y2="1"><stop stop-color="${range[0]}"/><stop offset="1" stop-color="${range[1]}"/></linearGradient>`).join('')+'</defs>'+
  complexRanges.map((_,i)=>{const x=(i%3)*106.6,y=Math.floor(i/3)*90;return `<g transform="translate(${x} ${y})"><path d="M4 5H100V84H4Z M8 8H17V17H8Z" fill="url(#t${i})" fill-rule="evenodd"/><path d="M10 69L32 32 49 53 73 18 98 62V82H10Z" fill="url(#t${i})" opacity=".82" stroke="#131313" stroke-width="2"/><path d="M15 72L33 48 39 61 48 45 63 68 79 32 90 75" stroke="#090909" stroke-width="2" fill="none"/><path d="M13 25H27M13 28H23" stroke="#adadad" stroke-width="2" fill="none"/></g>`;}).join('')+'</svg>';

const scopedColors=['#ff0000','#ffff00','#00ff00','#ffffff','#0000ff','#808080','#000000'];
const scopedArt='<svg xmlns="http://www.w3.org/2000/svg" width="350" height="180">'+scopedColors.map((c,i)=>i===0?`<path fill="${c}" fill-rule="evenodd" d="M0 0H50V180H0Z M15 72H35V108H15Z"/>`:`<rect x="${i*50}" width="50" height="180" fill="${c}"/>`).join('')+'</svg>';
const opaque='<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><path d="M0 0 H240 V180 H0Z" fill="#050505"/><path d="M20 20 H220 V160 H20Z M38 38H202V142H38Z" fill="#e33125" fill-rule="evenodd"/><circle cx="120" cy="90" r="30" fill="#b9c9dd"/></svg>';
const server=await createServer({configFile:path.join(root,'web','vite.config.ts'),server:{host:'localhost',port:0,strictPort:true,hmr:false,ws:false,watch:null},clearScreen:false});
let browser;
try{
  await server.listen();const port=server.httpServer.address().port;console.log('Preview test server',port,(await fetch(`http://localhost:${port}/src/preview3d.ts`)).status);
  browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage',...(process.env.SCREEN_PREVIEW_HARDWARE==='1'?[]:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])]});
  const page=await browser.newPage({viewport:scopedOnly?{width:500,height:500}:{width:720,height:700}});
  let errors=[],warnings=[];page.on('pageerror',err=>errors.push(String(err)));page.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.log('Browser error:',m.text().slice(0,2000));}if(m.type()==='warning')warnings.push(m.text());});
  await page.route('**/effect-test.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body style="background:#20242a;margin:0"><div id="p" style="position:relative;width:'+ (scopedOnly?500:720) +'px;height:'+ (scopedOnly?500:700) +'px"></div></body>'}));
  // Dev CSS transforms import the HMR client. This isolated browser test does
  // not use a WebSocket; implement only the CSS/hot-context hooks, no app code.
  await page.route('**/@vite/client*',r=>r.fulfill({contentType:'text/javascript',body:`export function updateStyle(id,css){let s=document.querySelector('style[data-test-vite-id="'+CSS.escape(id)+'"]');if(!s){s=document.createElement('style');s.dataset.testViteId=id;document.head.append(s);}s.textContent=css;} export function removeStyle(){} export function createHotContext(){return {accept(){},dispose(){},prune(){},on(){},send(){},invalidate(){},data:{}};} export function injectQuery(u){return u;}`}));
  await page.route('**/test-model.glb',r=>r.fulfill({path:glbPath,contentType:'model/gltf-binary'}));
  await page.route('**/uploads/transparent.svg',r=>r.fulfill({contentType:'image/svg+xml',body:transparent}));
  await page.route('**/uploads/phosphor.svg',r=>r.fulfill({contentType:'image/svg+xml',body:phosphor}));
  await page.route('**/uploads/reflective-city.svg',r=>r.fulfill({contentType:'image/svg+xml',body:reflectiveCity}));
  await page.route('**/uploads/neon.svg',r=>r.fulfill({contentType:'image/svg+xml',body:neon}));
  await page.route('**/uploads/neon-complex.svg',r=>r.fulfill({contentType:'image/svg+xml',body:neonComplex}));
  await page.route('**/uploads/scoped.svg',r=>r.fulfill({contentType:'image/svg+xml',body:scopedArt}));
  await page.route('**/uploads/opaque.svg',r=>r.fulfill({contentType:'image/svg+xml',body:opaque}));
  page.on('requestfailed',r=>console.log('Failed request',r.url(),r.failure()));page.on('response',r=>{if(r.status()>=400)console.log('Failed response',r.status(),r.url());});
  await page.goto(`http://localhost:${port}/effect-test.html`);
  // Use browser src import and repo's shared source (Vite serves both).
  const result=await page.evaluate(async({product,sharedUrl})=>{
    const {Preview3D}=await import('/src/preview3d.ts');const settings=await import(sharedUrl+'/screenSettings.ts');
    const api=await import('/src/api.ts');const lighting=await import(sharedUrl+'/lighting3d.ts');
    const p=window.previewHarness=new Preview3D(document.querySelector('#p'));
    p.setColor('#191919');p.setSafeMargin(10);p.setLighting(lighting.DEFAULT_LIGHTING_3D);
    const ready=new Promise(r=>p.onModelLoaded=r);p.setProduct(product);const loaded=await Promise.race([ready,new Promise((_,reject)=>setTimeout(()=>reject(new Error('GLB fixture load timed out: '+document.querySelector('.preview-error')?.textContent)),14000))]);
    const s=settings.defaultScreenSettings();p.setPrintEffects(settings.screenEffectChoices?.(s)??s.effects,{technique:'ДТФ'});
    window.fixtureLighting=lighting.DEFAULT_LIGHTING_3D;
    window.fixtureLayers=[2,0,1,4].map((index,i)=>{const piece=product.pieces[index];return {id:String(i),pieceId:piece.id,...(i===2?{type:'text',text:'FOAM',color:'#ffffff'}:{type:'image',file:i===1?'opaque.svg':'transparent.svg'}),width:Math.min(280,piece.width*.7),height:Math.min(210,piece.height*.6),cx:piece.width*.5,cy:piece.height*.49,rotation:0,visible:true,application:{technique:'dtf'}};});
    window.assignFixtureEffects=effects=>{window.fixtureLayers=window.fixtureLayers.map((l,i)=>({...l,application:effects?.[i]?{technique:'screen',technology:'plastisol',effects:[effects[i]]}:{technique:'dtf'}}));p.setLayers(window.fixtureLayers);};
    p.setLayers(window.fixtureLayers);
    // Wait on actual image and textile readiness to avoid false screenshot differences.
    const deadline=performance.now()+8000;
    while((!api.getImage('transparent.svg')||!api.getImage('opaque.svg')||[...p.textileMaps.values()].some(t=>!t.source))&&performance.now()<deadline)await new Promise(r=>setTimeout(r,40));
    p.renderFrame(false);
    return {missing:loaded.missingPieces,images:!!api.getImage('transparent.svg')&&!!api.getImage('opaque.svg'),textile:[...p.textileMaps.values()].every(t=>!!t.source)};
  },{product,sharedUrl:'/@fs/'+path.join(root,'shared').split(path.sep).join('/').replace(/^\//,'')});
  console.log('Fixture result',result);assert.deepEqual(result.missing,[]);assert.ok(result.images&&result.textile,'fixtures loaded');
  async function capture(side,dark=false){
    const {png,mem,modelGeometries,bloom,puffMeshes,puffTriangles}=await page.evaluate(({side,dark})=>{const p=window.previewHarness;p.face(side);p.renderFrame(dark);const geoms=new Set();p.garmentModel?.traverse(o=>{if(o.isMesh)geoms.add(o.geometry);});let puffMeshes=0,puffTriangles=0;for(const z of p.printZones)for(const [mesh,source] of z.puffMeshes??[]){puffMeshes++;puffTriangles+=(mesh.geometry.index?.count??mesh.geometry.getAttribute('position').count)/3-(source.index?.count??source.getAttribute('position').count)/3;}return {puffMeshes,puffTriangles,png:p.renderer.domElement.toDataURL('image/png'),mem:{...p.renderer.info.memory},modelGeometries:geoms.size,bloom:!!p.reflectiveBloom};},{side,dark});
    const bytes=Buffer.from(png.split(',')[1],'base64'),im=await loadImage(bytes),canvas=createCanvas(im.width,im.height),ctx=canvas.getContext('2d');ctx.drawImage(im,0,0);
    return {bytes,pixels:ctx.getImageData(0,0,im.width,im.height).data,mem,modelGeometries,bloom,puffMeshes,puffTriangles};
  }
  function sameSilhouette(a,b,label){
    assert.equal(a.pixels.length,b.pixels.length,label);
    let diff=0;for(let i=3;i<a.pixels.length;i+=4)if(a.pixels[i]!==b.pixels[i])diff++;
    assert.ok(diff<=(a.puffMeshes||b.puffMeshes?1500:2),`${label}: silhouette changed at ${diff} pixels`);
    assert.ok(b.puffTriangles<=220000,'puff triangle budget');
    assert.equal(b.modelGeometries,a.modelGeometries,`${label}: model geometry changed`);
    const expected=a.mem.geometries-(a.bloom?1:0)-(a.puffMeshes||0);
    const actual=b.mem.geometries-(b.bloom?1:0);
    assert.ok(actual>=expected&&actual<=expected+(b.puffMeshes||0),`${label}: unbounded geometry resources (${actual}, expected ${expected}.. ${expected+(b.puffMeshes||0)})`);
  }
  function visualDifference(a,b,label){let n=0;for(let i=0;i<a.pixels.length;i+=4)if(a.pixels[i+3]>0&&b.pixels[i+3]>0&&Math.max(...[0,1,2].map(j=>Math.abs(a.pixels[i+j]-b.pixels[i+j])))>12)n++;assert.ok(n>30,`${label}: effect absent (${n} pixels)`);return n;}
  const baseline=scopedOnly?null:{front:await capture('front'),back:await capture('back')};
  const darkBaseline=scopedOnly?null:{front:await capture('front',true),back:await capture('back',true)};
  const assign=effects=>page.evaluate(effects=>window.assignFixtureEffects(effects),effects);
  const mix=['reflective','glow','puff','foil'];
  if(scopedOnly){
    const choices=[{effectId:'puff',mode:'modify',colors:[scopedColors[0]]},{effectId:'foil',mode:'replace',colors:[scopedColors[1]]},{effectId:'foil-silver',mode:'replace',colors:[scopedColors[2]]},{effectId:'glow',mode:'overlay',colors:[scopedColors[3]]},{effectId:'fluorescent',mode:'replace',colors:[scopedColors[4]]},{effectId:'reflective',mode:'overlay',colors:[scopedColors[5]]}];
    const palette={layerId:'0',layerIndex:0,analysis:{status:'ok',inks:scopedColors.map(sourceHex=>({role:'ink',sourceHex,hex:'#9f9faf',name:'Shared displayed swatch',coverage:100/scopedColors.length,matchPercent:null,deltaE:null}))}};
    await page.evaluate(async()=>{const p=window.previewHarness,{getImage}=await import('/src/api.ts');window.fixtureLayers=window.fixtureLayers.map((l,i)=>i===0?{...l,file:'scoped.svg',rotation:0,application:{technique:'dtf'}}:{...l,visible:false,application:{technique:'dtf'}});p.setLayers(window.fixtureLayers);const until=performance.now()+8000;while(!getImage('scoped.svg')&&performance.now()<until)await new Promise(r=>setTimeout(r,40));if(!getImage('scoped.svg'))throw new Error('Scoped fixture not loaded');});
    const source=await capture('front');
    const readTextures=()=>page.evaluate(()=>{const p=window.previewHarness,l=window.fixtureLayers[0],piece=p.product.pieces.find(x=>x.id===l.pieceId),z=p.printZones.find(x=>x.pieceId===l.pieceId),maps=z.fullEffects;
      const sample=(band,vertical=.25)=>({x:l.cx-l.width/2+(band+.5)*l.width/7,y:l.cy-l.height/2+vertical*l.height});
      const copy=document.createElement('canvas');copy.width=z.canvas.width;copy.height=z.canvas.height;const read=copy.getContext('2d',{willReadFrequently:true});read.drawImage(z.canvas,0,0);
      const cpu=(x,y)=>[...read.getImageData(Math.round(x/piece.width*(copy.width-1)),Math.round(y/piece.height*(copy.height-1)),1,1).data];
      const material=(x,y)=>{if(!maps)return undefined;const i=(Math.round(y/piece.height*(maps.height-1))*maps.width+Math.round(x/piece.width*(maps.width-1)))*4;return {surface:[...maps.surface.image.data.subarray(i,i+4)],accent:[...maps.accent.image.data.subarray(i,i+4)],fluor:maps.fluorescent?.image.data[i/4],height:maps.puffHeight?.data[i/4]};};
      const bytes=read.getImageData(0,0,copy.width,copy.height).data;let hash=2166136261;for(let i=0;i<bytes.length;i++)hash=Math.imul(hash^bytes[i],16777619);
      return {hash:hash>>>0,patches:Array.from({length:7},(_,i)=>{const s=sample(i);return {rgb:cpu(s.x,s.y),...material(s.x,s.y)};}),hole:material(sample(0,.5).x,sample(0,.5).y),puffMeshes:p.printZones.reduce((n,z)=>n+(z.puffMeshes?.size??0),0)};});
    const sourceTextures=await readTextures();
    // Selective assignments cannot appear until the authoritative color palette
    // is available. The previously loaded unrelated artwork must stay intact.
    await page.evaluate(choices=>{const p=window.previewHarness;window.fixtureLayers[0].application={technique:'screen',technology:'plastisol',colorEffects:choices};p.setLayers(window.fixtureLayers);},choices);
    assert.ok((await capture('front')).bytes.equals(source.bytes),'missing palette does not apply whole-print effect');
    await page.evaluate(palette=>window.previewHarness.setScreenPalettes([palette]),palette);
    const bound=await page.evaluate(palette=>{const p=window.previewHarness,old=p.layers,next=old.map((l,i)=>i===0?{...l,file:'new-upload-same-inks.svg'}:l);const oldCount=p.layerInks(old[0]).length;
      p.layers=next;const stale=p.layerInks(next[0]).length;p.layers=old;
      p.setScreenPalettes([palette],next);const beforeSetLayers=p.layerInks(old[0]).length;p.layers=next;const afterFresh=p.layerInks(next[0]).length;
      p.layers=old;p.setScreenPalettes([palette],old);const restored=p.layerInks(old[0]).length;return {oldCount,stale,beforeSetLayers,afterFresh,restored};},palette);
    assert.deepEqual(bound,{oldCount:7,stale:0,beforeSetLayers:0,afterFresh:7,restored:7},'fresh palette for replaced source with identical ink keys');
    const selected=await capture('front'),texture=await readTextures();
    console.log('Scoped rendered material samples:',JSON.stringify(texture));
    assert.ok(selected.puffMeshes>0&&selected.puffTriangles>0,'selected puff builds actual raised geometry');
    assert.ok(texture.patches[0].surface[3]>80&&texture.patches[0].surface[1]===0&&texture.patches[0].height>0);
    assert.ok(texture.patches[1].surface[1]>200&&texture.patches[1].surface[3]===0&&texture.patches[1].rgb[0]>texture.patches[1].rgb[2]);
    assert.ok(texture.patches[2].surface[1]>200&&texture.patches[2].surface[3]===0&&texture.patches[2].rgb[2]>texture.patches[2].rgb[1]);
    assert.ok(texture.patches[3].accent[1]>100&&texture.patches[3].surface[3]===0);
    assert.ok(texture.patches[4].fluor>50&&texture.patches[4].surface[3]===0);
    assert.ok(texture.patches[5].accent[3]>25&&texture.patches[5].surface[3]===0);
    assert.deepEqual(texture.patches[6].surface,[0,0,0,0]);assert.deepEqual(texture.patches[6].accent,[0,0,0,0]);
    assert.deepEqual(texture.patches[6].rgb,sourceTextures.patches[6].rgb,'ordinary black region exact');
    assert.deepEqual(texture.hole.surface,[0,0,0,0]);assert.deepEqual(texture.hole.accent,[0,0,0,0]);assert.equal(texture.hole.height,0);
    assert.ok(selected.mem.textures<=source.mem.textures+3,'one packed map pair and optional fluorescence map');
    sameSilhouette(source,selected,'scoped effects');visualDifference(source,selected,'scoped effects');
    if(!scopedDrag&&!scopedRestore){
    console.log('Scoped materials and silhouette verified; capturing snapshot.');
    const identities=()=>page.evaluate(()=>{const p=window.previewHarness;return p.printZones.map(z=>({effect:z.fullEffects?.surface.uuid,accent:z.fullEffects?.accent.uuid,geometry:z.meshes.map(m=>m.geometry.uuid)}));});
    const beforeHighlight=await identities();
    const cleanSnapshot=await page.evaluate(()=>window.previewHarness.snapshot());
    console.log('Clean scoped snapshot captured.');
    await page.evaluate(()=>window.previewHarness.setScreenColorHighlight('0','#000000'));
    console.log('Color highlight set.');
    const highlighted=await capture('front'),highlightTex=await readTextures();assert.notDeepEqual(highlighted.bytes,selected.bytes);
    assert.notDeepEqual(highlightTex.patches[6].rgb,texture.patches[6].rgb);
    assert.deepEqual(highlightTex.patches.slice(0,6),texture.patches.slice(0,6),'3D selection tint touches only matching color');
    assert.deepEqual(await identities(),beforeHighlight,'selection reuses packed maps and puff geometry');
    console.log('3D highlight patch verified, checking snapshot isolation.');
    assert.ok(await page.evaluate(()=>window.previewHarness.snapshot())===cleanSnapshot,'selection never leaks into saved snapshot');
    assert.ok((await capture('front')).bytes.equals(highlighted.bytes),'selection restored after snapshot');
    await page.evaluate(()=>window.previewHarness.setScreenColorHighlight(null));
    assert.ok((await capture('front')).bytes.equals(selected.bytes),'selection clears exactly');
    console.log('3D highlight and snapshot isolation verified.');
    // Real Konva node source with the same color selection and no changed hitbox.
    const twoD=await page.evaluate(async palette=>{const {Editor2D}=await import('/src/editor2d.ts');const p=window.previewHarness,el=document.createElement('div');Object.assign(el.style,{position:'absolute',left:'0',top:'0',width:'500px',height:'500px'});document.body.append(el);const e=new Editor2D(el);try{const layers=window.fixtureLayers;e.setProduct(p.product);e.setLayers(layers);const node=()=>e.nodes.get('0');const pixels=()=>{const c=document.createElement('canvas');c.width=350;c.height=180;const ctx=c.getContext('2d');ctx.drawImage(node().image(),0,0,350,180);return Array.from({length:7},(_,i)=>[...ctx.getImageData(i*50+25,45,1,1).data]);};const initial=pixels(),shape=[node().width(),node().height(),node().x(),node().y()];e.setScreenColorHighlight('0','#ffff00',palette.analysis.inks);const changed=pixels(),newShape=[node().width(),node().height(),node().x(),node().y()];e.setScreenColorHighlight(null);return {initial,changed,restored:pixels(),shape,newShape};}finally{e.dispose();el.remove();}},palette);
    assert.deepEqual(twoD.initial.slice(2),twoD.changed.slice(2));assert.deepEqual(twoD.initial[0],twoD.changed[0]);assert.notDeepEqual(twoD.initial[1],twoD.changed[1]);assert.deepEqual(twoD.initial,twoD.restored);assert.deepEqual(twoD.shape,twoD.newShape);
    console.log('2D highlight verified.');
    }else if(scopedDrag){
    console.log('Scoped materials verified; checking low/high re-render.');
    await page.evaluate(()=>{const p=window.previewHarness;p.setInteracting(true);p.setLayers(window.fixtureLayers);});const low=await capture('front');assert.equal(low.puffMeshes,0,'drag uses optical relief');
    await page.evaluate(()=>window.previewHarness.setInteracting(false));assert.ok((await capture('front')).bytes.equals(selected.bytes),'scoped drag restores full geometry and maps');
    console.log('Scoped low/high-resolution transition verified.');
    }
    if(scopedRestore){
      await page.evaluate(()=>{const p=window.previewHarness;window.fixtureLayers[0].application={technique:'dtf'};p.setLayers(window.fixtureLayers);p.setScreenPalettes([]);});const restored=await capture('front');let changed=0,maxDelta=0;for(let i=0;i<source.pixels.length;i++){const d=Math.abs(source.pixels[i]-restored.pixels[i]);if(d){changed++;maxDelta=Math.max(maxDelta,d);}}const restoredTextures=await readTextures();console.log('Scoped DTF restore diff:',{changed,maxDelta,mem:restored.mem,sourceMem:source.mem,puffMeshes:restored.puffMeshes,sourceTexture:sourceTextures.hash,restoredTexture:restoredTextures.hash});assert.equal(restoredTextures.hash,sourceTextures.hash,'original full color texture restored');assert.ok(restored.bytes.equals(source.bytes),'all scoped render operations restore ordinary source');assert.equal(restored.mem.textures,source.mem.textures);assert.equal(restored.puffMeshes,0);
      console.log('Scoped DTF restore, original source, geometry and texture release verified.');
    }
    assert.equal(errors.length,0,errors.join('\n'));assert.equal(warnings.filter(w=>w.includes('Спецэффекты 3D недоступны')).length,0);
    console.log(scopedRestore?'Scoped source and GPU restoration passed.':scopedDrag?'Scoped effects, selective geometry and low/high transition passed.':'Scoped effects, true raised selective geometry, original alpha, separate foil colors, 2D/3D highlight and snapshot isolation passed.');
  }
  if(scopedOnly){await page.evaluate(()=>window.previewHarness.dispose());}else{

  // Flashlight must expose the actual textile under the beam, even on black
  // garments. This is measured outside the print; the optical halo is not
  // counted as cloth illumination. Track both dark and light fabrics.
  if(process.env.SCREEN_PREVIEW_TORCH_CLOTH_ONLY==='1'||![process.env.SCREEN_PREVIEW_NEON_ONLY,process.env.SCREEN_PREVIEW_GLOW_ONLY,process.env.SCREEN_PREVIEW_FAILURE_ONLY,process.env.SCREEN_PREVIEW_PUFF_ONLY].includes('1')){
    const prior=await page.evaluate(()=>structuredClone(window.fixtureLayers));
    await page.evaluate(()=>{const p=window.previewHarness;window.fixtureLayers=window.fixtureLayers.map((l,i)=>({...l,visible:i===0,application:{technique:'screen',technology:'plastisol',effects:['reflective']}}));p.setLayers(window.fixtureLayers);});
    const luma=(pixels,i)=>.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];
    const sample=(snap,x,y)=>{const a=[];for(let dy=-9;dy<=9;dy++)for(let dx=-9;dx<=9;dx++){const i=((y+dy)*720+x+dx)*4;if(snap.pixels[i+3]>245)a.push(luma(snap.pixels,i));}const mean=a.reduce((s,n)=>s+n,0)/a.length;return {mean:Math.round(mean*10)/10,sd:Math.round(Math.sqrt(a.reduce((s,n)=>s+(n-mean)**2,0)/a.length)*10)/10};};
    const coords=[];for(let y=0;y<700;y++)if(baseline.front.pixels[(y*720+360)*4+3]>245)coords.push(y);
    const x=360,y=Math.round(coords[0]+(coords.at(-1)-coords[0])*.79),upper=Math.round(coords[0]+(coords.at(-1)-coords[0])*.17);
    const stats={};
    for(const color of ['#191919','#080808','#000000','#a99d88','#f0f0f0']){
      await page.evaluate(color=>{const p=window.previewHarness;p.setEffectFlashlightPreview(false);p.setColor(color);},color);
      const ordinary=await capture('front');
      await page.evaluate(()=>window.previewHarness.setEffectFlashlightPreview(true));
      await page.mouse.move(x,upper);const away=await capture('front');
      await page.mouse.move(x,y);const near=await capture('front');
      const day=sample(ordinary,x,y),off=sample(away,x,y),on=sample(near,x,y);
      stats[color]={day,off,on,delta:Math.round((on.mean-off.mean)*10)/10};
      if(process.env.SCREEN_PREVIEW_CAPTURE_DIR){const dir=process.env.SCREEN_PREVIEW_CAPTURE_DIR;fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'cloth-'+color.slice(1)+'-beam.png'),near.bytes);fs.writeFileSync(path.join(dir,'cloth-'+color.slice(1)+'-away.png'),away.bytes);}
      sameSilhouette(ordinary,near,'cloth '+color);
      await page.evaluate(()=>window.previewHarness.setEffectFlashlightPreview(false));assert.deepEqual((await capture('front')).bytes,ordinary.bytes,'ordinary cloth '+color+' restored');
    }
    console.log('Flashlight textile brightness:',stats);
    if(process.env.SCREEN_PREVIEW_TORCH_BASELINE!=='1'){
      assert.ok(stats['#191919'].on.mean>=32&&stats['#191919'].delta>=22,'black cloth has a visible local beam');
      assert.ok(stats['#080808'].on.mean>=15&&stats['#080808'].delta>=10,'very dark cloth still responds to light');
      assert.ok(stats['#000000'].on.mean>=11&&stats['#000000'].delta>=9,'pure black textile has a visible reflected surface');
      for(const color of ['#191919','#080808','#000000'])assert.ok(stats[color].off.mean<10&&stats[color].on.sd>stats[color].off.sd,'local texture, no gray wash '+color);
      assert.ok(stats['#f0f0f0'].delta>=30&&stats['#f0f0f0'].off.mean<100,'light fabric brightens locally, no whole-garment wash');
    }
    await page.evaluate(({layers})=>{const p=window.previewHarness;p.setEffectFlashlightPreview(false);p.setColor('#191919');window.fixtureLayers=layers;p.setLayers(layers);},{layers:prior});
    await assign(null);assert.deepEqual((await capture('front')).bytes,baseline.front.bytes,'original garment after torch cloth matrix');
  }
  if(process.env.SCREEN_PREVIEW_TORCH_CLOTH_ONLY==='1'){assert.equal(errors.length,0,errors.join('\n'));await page.evaluate(()=>window.previewHarness.dispose());console.log('Flashlight cloth regression passed.');}else{
  if(process.env.SCREEN_PREVIEW_PUFF_ONLY==='1'||![process.env.SCREEN_PREVIEW_NEON_ONLY,process.env.SCREEN_PREVIEW_GLOW_ONLY,process.env.SCREEN_PREVIEW_FAILURE_ONLY,process.env.SCREEN_PREVIEW_REFLECTIVE_ONLY].includes('1')){
  // Raised print on real CLO surfaces: verify nonzero physical displacement
  // (not merely a shader color change) and original geometry restored.
  const puffSetup=await page.evaluate(()=>{const p=window.previewHarness;return p.printZones.flatMap(z=>z.meshes.map(m=>m.geometry.uuid));});
  await assign(['puff','puff','puff','puff']);
  const puff=await capture('front');assert.ok(puff.puffMeshes>0&&puff.puffTriangles>0,'real geometry relief allocated');
  const relief=await page.evaluate(()=>{const p=window.previewHarness;return p.printZones.flatMap(z=>[...(z.puffMeshes??[])].map(([m,source])=>{const a=m.geometry.getAttribute('position'),b=source.getAttribute('position');let moved=0;for(let i=b.count;i<a.count;i++){if(Number.isFinite(a.getZ(i)))moved++;}return {addedVertices:moved,source:source.uuid,raised:m.geometry.uuid,...m.geometry.userData.puffRelief};}));});
  assert.ok(relief.some(x=>x.addedVertices>0&&x.source!==x.raised&&x.raisedVertices>0&&x.maxHeightMm>2&&x.maxHeightMm<=5.5));
  console.log('Puff actual relief',puff.puffMeshes,'meshes,',puff.puffTriangles,'additional triangles; max raised height',Math.max(...relief.map(x=>x.maxHeightMm)),'mm (preview only)');
  async function angledPuff(){return Buffer.from((await page.evaluate(()=>{const p=window.previewHarness,old=p.camera.position.clone();p.face('front');const t=p.controls.target,d=p.camera.position.distanceTo(t)*.48;p.camera.position.set(t.x+d*.71,t.y+d*.16,t.z+d*.71);p.controls.update();p.renderFrame(false);const png=p.renderer.domElement.toDataURL('image/png');p.camera.position.copy(old);p.controls.update();return png;})).split(',')[1],'base64');}
  const raisedView=await angledPuff();
  await assign(['metallic','metallic','metallic','metallic']);const afterMetal=await capture('front');
  assert.deepEqual(await page.evaluate(()=>window.previewHarness.printZones.flatMap(z=>z.meshes.map(m=>m.geometry.uuid))),puffSetup,'source restored on metallic');
  sameSilhouette(baseline.front,afterMetal,'puff to metallic');
  await assign(null);const ordinaryView=await angledPuff();
  assert.notDeepEqual(raisedView,ordinaryView,'raised angled image differs');
  if(process.env.SCREEN_PREVIEW_CAPTURE_DIR){const dir=process.env.SCREEN_PREVIEW_CAPTURE_DIR;fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'puff-raised-angle.png'),raisedView);fs.writeFileSync(path.join(dir,'puff-flat-angle.png'),ordinaryView);}
  assert.deepEqual(await page.evaluate(()=>window.previewHarness.printZones.flatMap(z=>z.meshes.map(m=>m.geometry.uuid))),puffSetup,'original mesh objects restored');
  assert.deepEqual((await capture('front')).bytes,baseline.front.bytes,'exact flat rendering restored');

  }
  if(process.env.SCREEN_PREVIEW_PUFF_ONLY==='1'){assert.equal(errors.length,0,errors.join('\n'));await page.evaluate(()=>window.previewHarness.dispose());console.log('Puff geometry, angled rendering, switching and original restoration passed.');}else{
  if(process.env.SCREEN_PREVIEW_NEON_ONLY!=='1'&&process.env.SCREEN_PREVIEW_GLOW_ONLY!=='1'&&process.env.SCREEN_PREVIEW_FAILURE_ONLY!=='1'&&process.env.SCREEN_PREVIEW_REFLECTIVE_ONLY!=='1'){
  await assign(mix);const mixed={front:await capture('front'),back:await capture('back')};
  for(const side of ['front','back']){sameSilhouette(baseline[side],mixed[side],side+' first mixed');if(side==='front')visualDifference(baseline[side],mixed[side],side+' first mixed');}
  await assign(['glow','reflective','high-density','gel']);for(const side of ['front','back'])sameSilhouette(baseline[side],await capture(side),side+' switched');
  await assign(null);for(const side of ['front','back']){const snap=await capture(side);sameSilhouette(baseline[side],snap,side+' restored');assert.deepEqual(snap.bytes,baseline[side].bytes,side+' ordinary image restored');assert.equal(snap.mem.textures,baseline[side].mem.textures,'maps released');}
  await assign(mix);for(const side of ['front','back']){const snap=await capture(side);sameSilhouette(baseline[side],snap,side+' re-enabled');assert.deepEqual(snap.bytes,mixed[side].bytes,side+' previous effect image restored');}
  await assign(['foil-silver','puff','glitter','metallic']);for(const side of ['front','back'])sameSilhouette(baseline[side],await capture(side),side+' silver/puff');
  await assign(null);await capture('front');await assign(['glow','glow','glow','glow']);for(const side of ['front','back']){const snap=await capture(side);sameSilhouette(baseline[side],snap,side+' glow re-enabled');visualDifference(darkBaseline[side],await capture(side,true),side+' glow re-enabled (dark)');}
  await page.evaluate(()=>{const p=window.previewHarness;p.setInteracting(true);window.assignFixtureEffects(['foil','glow','reflective','puff']);window.assignFixtureEffects(null);window.assignFixtureEffects(['reflective','glow','puff','foil']);window.fixtureLayers[0].cx+=2;p.setLayers(window.fixtureLayers);});
  const low=await capture('front');sameSilhouette(baseline.front,low,'during rapid low-res drag');
  await page.evaluate(()=>{const p=window.previewHarness;window.fixtureLayers[0].cx-=2;p.setLayers(window.fixtureLayers);p.setInteracting(false);});
  await assign(mix);for(const side of ['front','back'])assert.deepEqual((await capture(side)).bytes,mixed[side].bytes,side+' restored after drag');
  await page.evaluate(()=>window.previewHarness.setLighting({...window.fixtureLighting,mode:'dynamic'}));sameSilhouette(baseline.front,await capture('front'),'dynamic lighting');
  await page.evaluate(()=>window.previewHarness.setLighting(window.fixtureLighting));assert.deepEqual((await capture('front')).bytes,mixed.front.bytes,'static shader variant restored');
  for(const effect of ['foil','foil-silver','puff','metallic','glitter','glow','gel','high-density','reflective','fluorescent']){
    await assign([effect,effect,effect,effect]);const counts=[];
    for(const side of ['front','back']){const snap=await capture(side);sameSilhouette(baseline[side],snap,side+' '+effect);counts.push(effect==='glow'?visualDifference(darkBaseline[side],await capture(side,true),side+' '+effect+' dark'):visualDifference(baseline[side],snap,side+' '+effect));}
    console.log('Visible effect',effect,'front/back pixels changed >12 levels:',counts.join('/'));
  }
  await assign(null);assert.deepEqual((await capture('front')).bytes,baseline.front.bytes,'ordinary image restored after lighting variants');

  }
  if(process.env.SCREEN_PREVIEW_FAILURE_ONLY!=='1'&&process.env.SCREEN_PREVIEW_NEON_ONLY!=='1'&&process.env.SCREEN_PREVIEW_REFLECTIVE_ONLY!=='1'){
  // Dedicated opaque four-tone artwork: use daylight pixel colors to locate
  // the stripe interiors in the actual curved CLO projection, then compare
  // dark-mode fluorescence at exactly the same screen locations.
  const previousLayers=await page.evaluate(()=>structuredClone(window.fixtureLayers));
  await page.evaluate(async()=>{const p=window.previewHarness,{getImage}=await import('/src/api.ts');window.fixtureLayers=window.fixtureLayers.map((l,i)=>i===0?{...l,file:'phosphor.svg'}:{...l,visible:false});p.setLayers(window.fixtureLayers);const deadline=performance.now()+8000;while(!getImage('phosphor.svg')&&performance.now()<deadline)await new Promise(r=>setTimeout(r,40));if(!getImage('phosphor.svg'))throw new Error('Phosphor fixture not loaded');});
  const stripeDay=await capture('front');await assign(['glow',null,null,null]);const glowDay=await capture('front'),glowDark=await capture('front',true);
  sameSilhouette(stripeDay,glowDay,'phosphor daylight');
  if(process.env.SCREEN_PREVIEW_CAPTURE_DIR){const dir=process.env.SCREEN_PREVIEW_CAPTURE_DIR;fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'glow-day.png'),glowDay.bytes);fs.writeFileSync(path.join(dir,'glow-dark.png'),glowDark.bytes);}
  const width=720,height=700,category=(r,g,b)=>{const max=Math.max(r,g,b),min=Math.min(r,g,b);if(min>175&&max-min<35)return 'white';if(min>60&&max<170&&max-min<25)return 'gray';if(r>125&&r-g>60&&r-b>60)return 'red';return '';};
  // Use only scan lines containing all three visible stripes. The black stripe
  // lies between gray and red (either UV orientation). Erode to stripe centers.
  const samples={white:[],gray:[],red:[],black:[]};
  for(let y=height*.25|0;y<height*.75;y++){
    const row={white:[],gray:[],red:[]};
    for(let x=width*.25|0;x<width*.75;x++){const i=(y*width+x)*4,k=category(...stripeDay.pixels.subarray(i,i+3));if(k)row[k].push(x);}
    if(Object.values(row).some(a=>a.length<8))continue;
    const g=row.gray,r=row.red;const left=g[0]<r[0]?g:r,right=left===g?r:g;
    const x0=left.at(-1),x1=right[0];if(x1-x0<8)continue;
    for(const k of ['white','gray','red']){const a=row[k];for(const x of a.slice(Math.round(a.length*.35),Math.round(a.length*.65)))samples[k].push((y*width+x)*4);}
    for(let x=Math.round(x0+(x1-x0)*.35);x<x0+(x1-x0)*.65;x++)samples.black.push((y*width+x)*4);
  }
  const levels=Object.fromEntries(Object.entries(samples).map(([k,indices])=>{assert.ok(indices.length>50,'interior '+k+' patch');return [k,[0,1,2].map(j=>Math.round(indices.reduce((sum,i)=>sum+glowDark.pixels[i+j],0)/indices.length))];}));
  console.log('Dark phosphor striped artwork RGB:',levels);
  assert.ok(levels.white[1]>levels.gray[1]+25&&levels.gray[1]>levels.black[1]+20&&levels.black[1]<40,'white > gray > almost black glow');
  assert.ok(levels.white[1]>levels.white[2]&&levels.white[2]>levels.white[0]+30,'turquoise emission');
  assert.ok(levels.red[1]<levels.gray[1]&&levels.red[1]>levels.red[0]+20,'chromatic source emits dimmer turquoise');
  await page.evaluate(layers=>{window.fixtureLayers=layers;window.previewHarness.setLayers(layers);},previousLayers);await assign(null);assert.deepEqual((await capture('front')).bytes,baseline.front.bytes,'stripe test restored ordinary front');
  }
  // --- Daylight fluorescent regression ---
  if(process.env.SCREEN_PREVIEW_FAILURE_ONLY!=='1'&&process.env.SCREEN_PREVIEW_GLOW_ONLY!=='1'&&process.env.SCREEN_PREVIEW_REFLECTIVE_ONLY!=='1'){
    const prior=await page.evaluate(()=>structuredClone(window.fixtureLayers));
    const priorCatalog=await page.evaluate(()=>structuredClone(window.previewHarness.effectCatalog));
    await page.evaluate(async()=>{const p=window.previewHarness,{getImage}=await import('/src/api.ts');
      window.fixtureLayers=window.fixtureLayers.map((l,i)=>i===0?{...l,file:'neon.svg',application:{technique:'dtf'}}:{...l,visible:false,application:{technique:'dtf'}});
      p.setLayers(window.fixtureLayers);
      // Older DBs already contain the previous .70 default. They must get a
      // convincing preview without resetting their saved parameters.
      const catalog=structuredClone(p.effectCatalog);catalog.find(e=>e.id==='fluorescent').visual.intensity=.70;
      p.setPrintEffects(catalog,{technique:'ДТФ'});
      const deadline=performance.now()+8000;while(!getImage('neon.svg')&&performance.now()<deadline)await new Promise(r=>setTimeout(r,40));
      if(!getImage('neon.svg'))throw new Error('Neon color fixture not loaded');
    });
    const width=720,height=700,category=(r,g,b)=>{
      const high=Math.max(r,g,b),low=Math.min(r,g,b);
      if(low>170&&high-low<34)return 'white';
      if(low>55&&high<165&&high-low<25)return 'gray';
      if(r>g+25&&b>g+18&&r>b)return 'pink';
      if(g>r+22&&g>b+28)return 'green';
      if(r>g+35&&g>b+18)return 'orange';
      if(g>r+25&&b>r+25&&Math.abs(g-b)<40)return 'cyan';
      if(b>r+25&&b>g+20)return 'blue';
      return '';
    };
    const average=(image,indices)=>[0,1,2].map(j=>Math.round(indices.reduce((sum,i)=>sum+image.pixels[i+j],0)/indices.length));
    for(const [fabric,color] of [['black','#191919'],['white','#f5f5f5']]){
      await assign(null);await page.evaluate(color=>window.previewHarness.setColor(color),color);const ordinary=await capture('front');
      await assign(['fluorescent',null,null,null]);const fluorescentDay=await capture('front'),fluorescentDark=await capture('front',true);
      sameSilhouette(ordinary,fluorescentDay,'fluorescent daylight '+fabric);
      const buckets={white:[],gray:[],black:[],pink:[],green:[],orange:[],cyan:[],blue:[]};
      // Sample stripe interiors only, no interpolated edges or GLB silhouette.
      for(let y=height*.36|0;y<height*.60;y++){
        const row={gray:[],pink:[]};
        for(let x=width*.38|0;x<width*.62;x++){
          const i=(y*width+x)*4,k=category(...ordinary.pixels.subarray(i,i+3));if(!k||ordinary.pixels[i+3]!==255)continue;
          if(k==='gray'||k==='pink')row[k].push(x);
          if([i-4*3,i+4*3,i-width*4*3,i+width*4*3].every(j=>category(...ordinary.pixels.subarray(j,j+3))===k))buckets[k].push(i);
        }
        // The black stripe lies between gray and pink; sample its center.
        if(row.gray.length>8&&row.pink.length>8){
          const left=row.gray[0]<row.pink[0]?row.gray:row.pink,right=left===row.gray?row.pink:row.gray;
          const x0=left.at(-1),x1=right[0];if(x1-x0>7){
            for(let x=Math.round(x0+(x1-x0)*.35);x<x0+(x1-x0)*.65;x++){
              const i=(y*width+x)*4,rgb=ordinary.pixels.subarray(i,i+3);
              if(Math.max(...rgb)<40&&ordinary.pixels[i+3]===255)buckets.black.push(i);
            }
          }
        }
      }
      const stats=Object.fromEntries(Object.entries(buckets).map(([k,indices])=>{
        assert.ok(indices.length>40,'neon stripe interior '+fabric+' '+k+': '+indices.length);
        return [k,{count:indices.length,base:average(ordinary,indices),day:average(fluorescentDay,indices),dark:average(fluorescentDark,indices)}];
      }));
      console.log('Daylight fluorescent .70 hue families RGB:',fabric,stats);
      for(const k of ['white','gray','black']){
        assert.ok(Math.max(...stats[k].day)-Math.min(...stats[k].day)<45,`neutral ${fabric} ${k} not tinted`);
        assert.ok(Math.max(...stats[k].day.map((v,j)=>Math.abs(v-stats[k].base[j])))<12,`neutral ${fabric} ${k} preserves daytime material`);
      }
      for(const k of ['pink','green','orange','cyan','blue']){
        const {base,day,dark}=stats[k];
        assert.ok(Math.max(...day)>Math.max(...base)+12,k+' neon visibly brighter on '+fabric);
        assert.ok(Math.max(...dark)<95,k+' no self-glow in dark '+fabric);
      }
      assert.ok(stats.pink.day[0]>stats.pink.day[1]+35&&stats.pink.day[2]>stats.pink.day[1]+25,'pink family');
      assert.ok(stats.green.day[1]>stats.green.day[0]+25&&stats.green.day[1]>stats.green.day[2]+30,'green family');
      assert.ok(stats.orange.day[0]>stats.orange.day[2]+55&&stats.orange.day[1]>stats.orange.day[2]+20,'orange family');
      assert.ok(stats.cyan.day[1]>stats.cyan.day[0]+25&&stats.cyan.day[2]>stats.cyan.day[0]+25,'cyan family');
      assert.ok(stats.blue.day[2]>stats.blue.day[0]+20&&stats.blue.day[2]>stats.blue.day[1]+10,'blue family');
      if(process.env.SCREEN_PREVIEW_CAPTURE_DIR){
        const dir=process.env.SCREEN_PREVIEW_CAPTURE_DIR;fs.mkdirSync(dir,{recursive:true});
        fs.writeFileSync(path.join(dir,'neon-'+fabric+'-ordinary.png'),ordinary.bytes);
        fs.writeFileSync(path.join(dir,'neon-'+fabric+'-daylight.png'),fluorescentDay.bytes);
        fs.writeFileSync(path.join(dir,'neon-'+fabric+'-dark.png'),fluorescentDark.bytes);
      }
      await assign(null);const restored=await capture('front');assert.deepEqual(restored.bytes,ordinary.bytes,'ordinary source restored exactly after neon '+fabric);
      assert.equal(restored.mem.textures,ordinary.mem.textures,'optional fluorescent mask released');
    }
    await page.evaluate(({layers,catalog})=>{window.fixtureLayers=layers;const p=window.previewHarness;p.setPrintEffects(catalog,{technique:'ДТФ'});p.setColor('#191919');p.setLayers(layers);},{layers:prior,catalog:priorCatalog});
    await assign(null);assert.deepEqual((await capture('front')).bytes,baseline.front.bytes,'neon fixture restored baseline');
  }
  // --- Complex dark/muted fluorescent regression ---
  if(process.env.SCREEN_PREVIEW_FAILURE_ONLY!=='1'&&process.env.SCREEN_PREVIEW_GLOW_ONLY!=='1'&&process.env.SCREEN_PREVIEW_REFLECTIVE_ONLY!=='1'){
    const prior=await page.evaluate(()=>structuredClone(window.fixtureLayers)),catalog=await page.evaluate(()=>structuredClone(window.previewHarness.effectCatalog));
    await page.evaluate(async()=>{const p=window.previewHarness,{getImage}=await import('/src/api.ts');
      window.fixtureLayers=window.fixtureLayers.map((l,i)=>i===0?{...l,file:'neon-complex.svg',application:{technique:'dtf'}}:{...l,visible:false,application:{technique:'dtf'}});
      p.setLayers(window.fixtureLayers);
      const old=structuredClone(p.effectCatalog);old.find(e=>e.id==='fluorescent').visual.intensity=.7;p.setPrintEffects(old,{technique:'ДТФ'});
      const deadline=performance.now()+8000;while(!getImage('neon-complex.svg')&&performance.now()<deadline)await new Promise(r=>setTimeout(r,40));
      if(!getImage('neon-complex.svg'))throw new Error('Complex neon fixture not loaded');
    });
    const ordinary=await capture('front');
    await assign(['fluorescent',null,null,null]);const daylight=await capture('front'),dark=await capture('front',true);
    sameSilhouette(ordinary,daylight,'complex fluorescent artwork');
    const width=720,height=700;
    const sourceInfo=(r,g,b)=>{
      const peak=Math.max(r,g,b),floor=Math.min(r,g,b),c=peak-floor;
      const saturation=peak?c/peak:0;
      const hue=c?(((peak===r?(g-b)/c:peak===g?(b-r)/c+2:(r-g)/c+4)*60+360)%360):0;
      return {peak,c,saturation,hue};
    };
    const sourceGroups=(r,g,b)=>{
      const {peak,c,saturation,hue}=sourceInfo(r,g,b);
      const names=[];
      if(c>=12&&peak>=24&&peak<=145&&saturation>=.12){
        if(hue>=65&&hue<165)names.push('green');
        else if(hue>=165&&hue<265)names.push('blue');
        else if(hue>=265&&hue<345)names.push('purple');
        else names.push('warm');
        if(peak<=68&&saturation>=.3)names.push('dark');
        if(saturation<=.42&&peak>=52&&c<=37)names.push('muted');
      }else if(c<=5&&peak>=25&&peak<=165)names.push('neutral');
      return names;
    };
    const buckets={green:[],blue:[],purple:[],warm:[],dark:[],muted:[],neutral:[]};
    for(let y=height*.36|0;y<height*.60;y++)for(let x=width*.38|0;x<width*.62;x++){
      const i=(y*width+x)*4;if(ordinary.pixels[i+3]!==255)continue;
      for(const family of sourceGroups(...ordinary.pixels.subarray(i,i+3))){
        if([i-4*2,i+4*2,i-width*4*2,i+width*4*2].every(j=>sourceGroups(...ordinary.pixels.subarray(j,j+3)).includes(family)))buckets[family].push(i);
      }
    }
    const peak=(im,i)=>Math.max(...im.pixels.subarray(i,i+3));
    const quantile=(a,q)=>a.slice().sort((x,y)=>x-y)[Math.floor((a.length-1)*q)];
    const stats=Object.fromEntries(Object.entries(buckets).map(([family,indices])=>{
      assert.ok(indices.length>65,'complex fixture interior '+family+': '+indices.length);
      const source=indices.map(i=>peak(ordinary,i)),day=indices.map(i=>peak(daylight,i)),night=indices.map(i=>peak(dark,i)),gain=day.map((v,j)=>v-source[j]);
      return [family,{count:indices.length,base:quantile(source,.5),day:quantile(day,.5),gain:quantile(gain,.5),boosted:gain.filter(x=>x>=12).length/gain.length,dark:quantile(night,.9),range:quantile(day,.9)-quantile(day,.1)}];
    }));
    console.log('Complex dark/muted neon .70:',stats);
    for(const family of ['green','blue','purple','warm','dark','muted']){
      assert.ok(stats[family].gain>=20,family+' must have noticeable fluorescence');
      assert.ok(stats[family].boosted>.67,family+' effect must cover the color family, not only bright spots');
      assert.ok(stats[family].dark<95,family+' cannot emit on its own in dark preview');
      assert.ok(stats[family].range>=8,family+' tonal variation must remain visible');
    }
    assert.ok(Math.abs(stats.neutral.gain)<=6&&stats.neutral.boosted<.12,'neutral linework preserved');
    if(process.env.SCREEN_PREVIEW_CAPTURE_DIR){
      const dir=process.env.SCREEN_PREVIEW_CAPTURE_DIR;fs.mkdirSync(dir,{recursive:true});
      fs.writeFileSync(path.join(dir,'neon-complex-ordinary.png'),ordinary.bytes);fs.writeFileSync(path.join(dir,'neon-complex-daylight.png'),daylight.bytes);fs.writeFileSync(path.join(dir,'neon-complex-dark.png'),dark.bytes);
    }
    await assign(null);const restored=await capture('front');assert.deepEqual(restored.bytes,ordinary.bytes,'complex source restored exactly');
    assert.equal(restored.mem.textures,ordinary.mem.textures,'complex fluorescent mask released');
    await page.evaluate(({layers,catalog})=>{window.fixtureLayers=layers;const p=window.previewHarness;p.setPrintEffects(catalog,{technique:'ДТФ'});p.setLayers(layers);},{layers:prior,catalog});
    await assign(null);assert.deepEqual((await capture('front')).bytes,baseline.front.bytes,'complex fixture restored baseline');
  }
  // --- End complex dark/muted fluorescent regression ---
  // --- End daylight fluorescent regression ---
  // --- Retroreflective and interactive torch regression ---
  if(process.env.SCREEN_PREVIEW_FAILURE_ONLY!=='1'&&process.env.SCREEN_PREVIEW_GLOW_ONLY!=='1'&&process.env.SCREEN_PREVIEW_NEON_ONLY!=='1'){
    const previousLayers=await page.evaluate(()=>structuredClone(window.fixtureLayers));
    await page.evaluate(async()=>{const p=window.previewHarness,{getImage}=await import('/src/api.ts');window.fixtureLayers=window.fixtureLayers.map((l,i)=>i===0?{...l,file:'phosphor.svg'}:{...l,visible:false});p.setLayers(window.fixtureLayers);const deadline=performance.now()+8000;while(!getImage('phosphor.svg')&&performance.now()<deadline)await new Promise(r=>setTimeout(r,40));if(!getImage('phosphor.svg'))throw new Error('Reflective fixture not loaded');});
    const raw=await capture('front');await assign(['reflective',null,null,null]);const effect=await capture('front');
    sameSilhouette(raw,effect,'reflective daylight');console.log('Reflective daylight changed pixels:',visualDifference(raw,effect,'reflective daylight'));
    if(process.env.SCREEN_PREVIEW_CAPTURE_DIR){const dir=process.env.SCREEN_PREVIEW_CAPTURE_DIR;fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'reflective-day.png'),effect.bytes);}
    // Black studio (no lamp/environment light at all) proves it is reflection,
    // not white paint that emits light by itself.
    await page.evaluate(()=>window.previewHarness.setLighting({...window.fixtureLighting,keyIntensity:0,fillIntensity:0,rimIntensity:0,ambientIntensity:0,environmentIntensity:0}));
    const unlit=await capture('front');await assign(null);const unlitNormal=await capture('front');assert.deepEqual(unlit.bytes,unlitNormal.bytes,'reflective pigment cannot emit without incident light');
    await page.evaluate(()=>window.previewHarness.setLighting(window.fixtureLighting));await assign(['reflective',null,null,null]);
    assert.deepEqual((await capture('front')).bytes,effect.bytes,'ordinary light restored');
    const exportBefore=await page.evaluate(()=>window.previewHarness.snapshot());
    await page.evaluate(()=>window.previewHarness.setEffectFlashlightPreview(true));
    const center=await capture('front');sameSilhouette(raw,center,'center torch');assert.ok(center.bloom,'selective optical glare allocated');
    assert.equal(await page.evaluate(()=>window.previewHarness.flashlight.light.visible),true);
    const saveShot=async(name)=>{if(process.env.SCREEN_PREVIEW_CAPTURE_DIR)await page.locator('#p').screenshot({path:path.join(process.env.SCREEN_PREVIEW_CAPTURE_DIR,name+'.png')});};
    await saveShot('reflective-torch-center');
    const w=720,h=700,category=(r,g,b)=>{const max=Math.max(r,g,b),min=Math.min(r,g,b);if(min>175&&max-min<35)return 'white';if(min>60&&max<170&&max-min<25)return 'gray';if(r>125&&r-g>60&&r-b>60)return 'red';return '';};
    const scanned=[];for(let y=h*.25|0;y<h*.75;y++){
      const row={white:[],gray:[],red:[]};for(let x=w*.25|0;x<w*.75;x++){const i=(y*w+x)*4,k=category(...raw.pixels.subarray(i,i+3));if(k)row[k].push(x);}
      if(Object.values(row).some(a=>a.length<8))continue;const g=row.gray,r=row.red;const left=g[0]<r[0]?g:r,right=left===g?r:g;const x0=left.at(-1),x1=right[0];if(x1-x0<8)continue;
      scanned.push({y,white:row.white[Math.floor(row.white.length/2)],gray:g[Math.floor(g.length/2)],red:r[Math.floor(r.length/2)],black:Math.round((x0+x1)/2)});
    }
    assert.ok(scanned.length>10,'visible reflective tone stripes');const stripe=scanned[Math.floor(scanned.length/2)];
    const averagePatch=(snap,x,y)=>{const rgb=[0,0,0];let n=0;for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){const i=((y+dy)*w+x+dx)*4;for(let c=0;c<3;c++)rgb[c]+=snap.pixels[i+c];n++;}return rgb.map(k=>Math.round(k/n));};
    const brightness=rgb=>Math.round(.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]);
    await page.evaluate(()=>{const p=window.previewHarness;p.bloomAvailable=false;p.releaseReflectiveBloom();});
    const returns={};for(const k of ['white','gray','red','black']){await page.mouse.move(stripe[k],stripe.y);const snap=await capture('front');sameSilhouette(raw,snap,k+' torch core');returns[k]=averagePatch(snap,stripe[k],stripe.y);}
    await page.evaluate(()=>{const p=window.previewHarness;p.bloomAvailable=true;});
    for(const k of ['white','black']){await page.mouse.move(stripe[k],stripe.y);await capture('front');await saveShot('reflective-torch-'+k);}
    console.log('Centered torch return from source colors (RGB):',returns);
    assert.ok(brightness(returns.white)>brightness(returns.gray)+18&&brightness(returns.gray)>brightness(returns.black)+30&&brightness(returns.black)<35,'white strongest, gray medium, black nearly none');
    assert.ok(brightness(returns.white)>brightness(returns.red)+15,'colored dark pigment return reduced');
    assert.ok(Math.max(...returns.white)-Math.min(...returns.white)<20,'reflected white not phosphor green');
    // Same geometry, actual moving illumination on unprinted textile (not a
    // cursor-sized overlay that only changes the artwork).
    const centerX=w/2,ys=[];for(let y=0;y<h;y++)if(raw.pixels[(y*w+centerX)*4+3]>245)ys.push(y);
    const upper=Math.round(ys[0]+(ys.at(-1)-ys[0])*.19),lower=Math.round(ys[0]+(ys.at(-1)-ys[0])*.8);
    await page.mouse.move(centerX,upper);const up=await capture('front');await saveShot('reflective-torch-upper');
    await page.mouse.move(centerX,lower);const down=await capture('front');await saveShot('reflective-torch-lower');
    sameSilhouette(raw,up,'torch relocated upper');sameSilhouette(raw,down,'torch relocated lower');
    assert.ok(brightness(averagePatch(up,centerX,upper))>brightness(averagePatch(down,centerX,upper))+4,'cloth follows upper beam');
    assert.ok(brightness(averagePatch(down,centerX,lower))>brightness(averagePatch(up,centerX,lower))+4,'cloth follows lower beam');
    // Keyboard controls set the same pointer beam; snapshot bypasses it and the
    // CSS backdrop, and the next interactive frame restores it.
    await page.locator('#p canvas').focus();await page.keyboard.press('Home');await page.keyboard.press('ArrowLeft');
    assert.equal(await page.evaluate(()=>document.querySelector('#p').style.getPropertyValue('--cml-flashlight-x')),'45%');
    assert.equal(await page.evaluate(()=>window.previewHarness.snapshot()),exportBefore,'flashlight never leaks into saved preview');
    await page.evaluate(()=>window.previewHarness.setEffectFlashlightPreview(false));const normalAfterTorch=await capture('front');assert.deepEqual(normalAfterTorch.bytes,effect.bytes,'normal lighting restored after torch');assert.equal(normalAfterTorch.bloom,false,'optical targets released after torch');assert.equal(normalAfterTorch.mem.textures,effect.mem.textures,'optical GPU textures released');
    assert.equal(await page.evaluate(()=>document.querySelector('#p').classList.contains('preview-effect-flashlight')),false);
    // Repeat the spot/ordinary shader variants: no stale effect uniforms.
    await page.evaluate(()=>window.previewHarness.setEffectFlashlightPreview(true));assert.deepEqual((await capture('front')).bytes,center.bytes,'camera-centred torch restored');
    await page.evaluate(()=>window.previewHarness.setEffectFlashlightPreview(false));
    // Detailed opaque black artwork with fine white linework, halftone gray
    // buildings, saturated red moon and lettering: compare precisely the same
    // lighting/ink/pose with and without the selective optical pass.
    await page.evaluate(async()=>{const p=window.previewHarness,{getImage}=await import('/src/api.ts');window.fixtureLayers=window.fixtureLayers.map((l,i)=>i===0?{...l,file:'reflective-city.svg',width:320,height:260}:l);p.setLayers(window.fixtureLayers);const deadline=performance.now()+8000;while(!getImage('reflective-city.svg')&&performance.now()<deadline)await new Promise(r=>setTimeout(r,40));if(!getImage('reflective-city.svg'))throw new Error('Detailed reflective fixture not loaded');});
    const detailedDay=await capture('front');
    await page.evaluate(()=>{const p=window.previewHarness;p.setEffectFlashlightPreview(true);p.bloomAvailable=false;});
    const coreOnly=await capture('front');await saveShot('reflective-detail-core');
    await page.evaluate(()=>{const p=window.previewHarness;p.bloomAvailable=true;});
    const withHalo=await capture('front');await saveShot('reflective-detail-bloom');
    sameSilhouette(detailedDay,withHalo,'detailed optical halo');assert.ok(withHalo.bloom,'detailed glare pass active');
    const luma=(pixels,i)=>.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];
    // Integral bright core mask lets us measure optical spill onto adjacent
    // original dark artwork/fabric, distinctly from simply whitening the print.
    const integral=new Uint32Array((w+1)*(h+1));for(let y=0;y<h;y++){let row=0;for(let x=0;x<w;x++){const i=(y*w+x)*4;row+=coreOnly.pixels[i+3]>245&&luma(coreOnly.pixels,i)>180?1:0;integral[(y+1)*(w+1)+x+1]=integral[y*(w+1)+x+1]+row;}}
    const near=(x,y,r)=>{const a=Math.max(0,x-r),b=Math.max(0,y-r),c=Math.min(w,x+r+1),d=Math.min(h,y+r+1);return integral[d*(w+1)+c]-integral[b*(w+1)+c]-integral[d*(w+1)+a]+integral[b*(w+1)+a]>0;};
    let spill=0,far=0,spillMax=0;for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*w+x)*4;if(coreOnly.pixels[i+3]<245)continue;const before=luma(coreOnly.pixels,i),delta=luma(withHalo.pixels,i)-before;if(before<36&&delta>8&&near(x,y,18)){spill++;spillMax=Math.max(spillMax,delta);}if(delta>6&&!near(x,y,45))far++;}
    console.log('Detailed optical glare:',{darkAdjacentBrightened:spill,maxLumaIncrease:Math.round(spillMax),farChanged:far,extraTextures:withHalo.mem.textures-coreOnly.mem.textures});
    assert.ok(spill>150&&spillMax>18,'real optical halo outside bright reflective marks');assert.ok(far<100,'no global wash across unrelated fabric');
    // White ordinary DTF artwork must not seed this pass, even with the torch
    // test switched on directly; only real reflective masks are accepted.
    await assign(null);const ordinaryTorch=await capture('front');assert.equal(ordinaryTorch.bloom,false,'DTF cannot allocate the optical mask');
    await page.evaluate(()=>{window.previewHarness.bloomAvailable=false;});assert.deepEqual((await capture('front')).bytes,ordinaryTorch.bytes,'white DTF unaffected by optical availability');
    await page.evaluate(()=>{window.previewHarness.bloomAvailable=true;});await assign(['reflective',null,null,null]);await capture('front');
    // Simulated post-process-only failure must keep the actual illuminated
    // reflector and flashlight mode, not the broad effect-shader fallback.
    await page.evaluate(()=>{window.previewHarness.reflectiveBloom.render=()=>{throw new Error('simulated optical target failure');};});
    const noOpticsFallback=await capture('front');assert.deepEqual(noOpticsFallback.bytes,coreOnly.bytes,'failed optical pass retains real reflective core');
    assert.deepEqual(await page.evaluate(()=>({flash:window.previewHarness.flashlight.active,effects:window.previewHarness.effectsPreviewAvailable,bloom:window.previewHarness.bloomAvailable})),{flash:true,effects:true,bloom:false});
    await page.evaluate(()=>{const p=window.previewHarness;p.bloomAvailable=true;p.setEffectFlashlightPreview(false);});
    await page.evaluate(layers=>{window.fixtureLayers=layers;window.previewHarness.setLayers(layers);},previousLayers);await assign(null);assert.deepEqual((await capture('front')).bytes,baseline.front.bytes,'ordinary design restored after torch');
    console.log('Retroreflective daylight, source colors, local cloth beam, keyboard, snapshot isolation and restoration: passed.');
  }
  assert.equal(errors.length,0,errors.join('\n'));assert.equal(warnings.filter(w=>w.includes('Спецэффекты 3D недоступны')).length,0,'unexpected effect fallback');
  if(process.env.SCREEN_PREVIEW_FAILURE_ONLY!=='1'&&process.env.SCREEN_PREVIEW_REFLECTIVE_ONLY!=='1'&&process.env.SCREEN_PREVIEW_NEON_ONLY!=='1')console.log(process.env.SCREEN_PREVIEW_GLOW_ONLY==='1'?'Phosphor source-tone test: passed.':'Mixed screen effects, DTF restores, texture release, rapid drag and light-program variants: passed.');
  if(process.env.SCREEN_PREVIEW_REFLECTIVE_ONLY==='1'){await page.evaluate(()=>window.previewHarness.dispose());}else{
  // Simulate the driver's custom-fragment error callback by default (safe across
  // drivers). Optionally compile an intentionally invalid GLSL program on a
  // disposable test browser: SCREEN_PREVIEW_REAL_SHADER_FAILURE=1.
  await assign(['reflective',null,null,null]);
  await page.evaluate(real=>{
    const p=window.previewHarness;p.flushTextureUpdates();window.fallbackNotice=0;p.onEffectPreviewUnavailable=()=>{window.fallbackNotice++;};
    p.setEffectDarkPreview(true);
    if(real){const zone=p.printZones.find(z=>z.pieceId===window.fixtureLayers[0].pieceId);const mat=zone.mat,compile=mat.onBeforeCompile;mat.onBeforeCompile=(shader,renderer)=>{compile.call(mat,shader,renderer);shader.fragmentShader+='\n#error cml-test-driver-failure\n';};mat.customProgramCacheKey=()=>String(mat.id)+'-forced-error';mat.needsUpdate=true;}
    else p.renderer.debug.onShaderError({getProgramInfoLog:()=> 'simulated custom program failure',getShaderInfoLog:()=>'',getShaderSource:()=> 'uniform bool cmlEffectActive;'}, {},{},{});
    p.renderFrame();
  },process.env.SCREEN_PREVIEW_REAL_SHADER_FAILURE==='1');
  const fallback=await capture('front');sameSilhouette(baseline.front,fallback,'shader-failure fallback');assert.deepEqual(fallback.bytes,baseline.front.bytes,'ordinary model and source art on failed shader');
  assert.deepEqual(await page.evaluate(()=>({available:window.previewHarness.effectsPreviewAvailable,dark:window.previewHarness.effectDarkPreview,warning:!document.querySelector('.preview-effects-status').hidden,notice:window.fallbackNotice})),{available:false,dark:false,warning:true,notice:1});
  assert.ok(warnings.some(w=>w.includes('Спецэффекты 3D недоступны')),'driver failure reported');
  await page.evaluate(()=>window.previewHarness.dispose());console.log('Custom shader failure recovery: full silhouette, original artwork, warning and dark-preview reset passed.');
  }
  }
  }
  }
}finally{await browser?.close();await server.close();}
