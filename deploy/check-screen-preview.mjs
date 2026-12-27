/** Optional real-WebGL regression (no production DB/server or additional dependency).
 * npm ci; install playwright in a separate tools folder if needed; then:
 * SCREEN_PREVIEW_PLAYWRIGHT=/path/to/node_modules/playwright \
 * SCREEN_PREVIEW_CHROMIUM=/path/to/chromium node --import tsx deploy/check-screen-preview.mjs
 * With locally available playwright, both environment variables may be omitted.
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
const glbPath=path.join(root,'examples','test-tshirt-clo.glb');
const pieces=parsePatternSvg(fs.readFileSync(path.join(root,'examples','test-tshirt-clo-300dpi.svg'),'utf8'),{mmPerUnit:25.4/300}).pieces.map((p,i)=>({...p,id:`p${i+1}`,side:'other',glbKey:`k${i}`}));
const bindings=matchMeshesToPieces(readGlbGeometry(fs.readFileSync(glbPath)),pieces).bindings;
const product={id:'preview-fixture',name:'Preview regression',version:1,status:'published',patternId:'p',colors:[],sizes:[{name:'M',scale:1}],fabric:'Хлопок',techniques:['ДТФ'],pieces,glbUrl:'/test-model.glb',glbBindings:bindings,createdAt:'',updatedAt:'',textile:{kind:'cotton',size:15,strength:48}};
const transparent='<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><path d="M0 0 H240 V180 H0Z M38 38H202V142H38Z" fill="#d5d5d5" fill-rule="evenodd"/><circle cx="120" cy="90" r="24" fill="#dd251b"/><path d="M0 0H44V36H0Z" fill="#1d9b21"/><path d="M196 144h44v36h-44Z" fill="#151b26"/></svg>';
const phosphor='<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><path d="M0 0H60V180H0Z" fill="#ffffff"/><path d="M60 0H120V180H60Z" fill="#808080"/><path d="M120 0H180V180H120Z" fill="#000000"/><path d="M180 0H240V180H180Z" fill="#ff0000"/></svg>';
// Generated generic colors used to exercise hue families; not Pantone values.
const neonColors=['#eeeeee','#808080','#000000','#a63386','#48963c','#b96725','#2696aa','#385bb2'];
const neon='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180">'+neonColors.map((c,i)=>`<rect x="${i*40}" width="40" height="180" fill="${c}"/>`).join('')+'</svg>';
const opaque='<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><path d="M0 0 H240 V180 H0Z" fill="#050505"/><path d="M20 20 H220 V160 H20Z M38 38H202V142H38Z" fill="#e33125" fill-rule="evenodd"/><circle cx="120" cy="90" r="30" fill="#b9c9dd"/></svg>';
const server=await createServer({configFile:path.join(root,'web','vite.config.ts'),server:{host:'localhost',port:0,strictPort:true,hmr:false,ws:false,watch:null},clearScreen:false});
let browser;
try{
  await server.listen();const port=server.httpServer.address().port;console.log('Preview test server',port,(await fetch(`http://localhost:${port}/src/preview3d.ts`)).status);
  browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage',...(process.env.SCREEN_PREVIEW_HARDWARE==='1'?[]:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])]});
  const page=await browser.newPage({viewport:{width:720,height:700}});
  let errors=[],warnings=[];page.on('pageerror',err=>errors.push(String(err)));page.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.log('Browser error:',m.text().slice(0,2000));}if(m.type()==='warning')warnings.push(m.text());});
  await page.route('**/effect-test.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><body style="background:#20242a;margin:0"><div id="p" style="position:relative;width:720px;height:700px"></div></body>'}));
  // Dev CSS transforms import the HMR client. This isolated browser test does
  // not use a WebSocket; implement only the CSS/hot-context hooks, no app code.
  await page.route('**/@vite/client*',r=>r.fulfill({contentType:'text/javascript',body:`export function updateStyle(id,css){let s=document.querySelector('style[data-test-vite-id="'+CSS.escape(id)+'"]');if(!s){s=document.createElement('style');s.dataset.testViteId=id;document.head.append(s);}s.textContent=css;} export function removeStyle(){} export function createHotContext(){return {accept(){},dispose(){},prune(){},on(){},send(){},invalidate(){},data:{}};} export function injectQuery(u){return u;}`}));
  await page.route('**/test-model.glb',r=>r.fulfill({path:glbPath,contentType:'model/gltf-binary'}));
  await page.route('**/uploads/transparent.svg',r=>r.fulfill({contentType:'image/svg+xml',body:transparent}));
  await page.route('**/uploads/phosphor.svg',r=>r.fulfill({contentType:'image/svg+xml',body:phosphor}));
  await page.route('**/uploads/neon.svg',r=>r.fulfill({contentType:'image/svg+xml',body:neon}));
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
    const {png,mem}=await page.evaluate(({side,dark})=>{const p=window.previewHarness;p.face(side);p.renderFrame(dark);return {png:p.renderer.domElement.toDataURL('image/png'),mem:{...p.renderer.info.memory}};},{side,dark});
    const bytes=Buffer.from(png.split(',')[1],'base64'),im=await loadImage(bytes),canvas=createCanvas(im.width,im.height),ctx=canvas.getContext('2d');ctx.drawImage(im,0,0);
    return {bytes,pixels:ctx.getImageData(0,0,im.width,im.height).data,mem};
  }
  function sameSilhouette(a,b,label){
    assert.equal(a.pixels.length,b.pixels.length,label);
    let diff=0;for(let i=3;i<a.pixels.length;i+=4)if(a.pixels[i]!==b.pixels[i])diff++;
    assert.ok(diff<=2,`${label}: silhouette changed at ${diff} pixels`);
    assert.equal(b.mem.geometries,a.mem.geometries,`${label}: geometry changed`);
  }
  function visualDifference(a,b,label){let n=0;for(let i=0;i<a.pixels.length;i+=4)if(a.pixels[i+3]>0&&b.pixels[i+3]>0&&Math.max(...[0,1,2].map(j=>Math.abs(a.pixels[i+j]-b.pixels[i+j])))>12)n++;assert.ok(n>30,`${label}: effect absent (${n} pixels)`);return n;}
  const baseline={front:await capture('front'),back:await capture('back')};
  const darkBaseline={front:await capture('front',true),back:await capture('back',true)};
  const assign=effects=>page.evaluate(effects=>window.assignFixtureEffects(effects),effects);
  const mix=['reflective','glow','puff','foil'];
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
    const center=await capture('front');sameSilhouette(raw,center,'center torch');assert.equal(center.mem.geometries,raw.mem.geometries);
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
    const returns={};for(const k of ['white','gray','red','black']){await page.mouse.move(stripe[k],stripe.y);const snap=await capture('front');sameSilhouette(raw,snap,k+' torch');returns[k]=averagePatch(snap,stripe[k],stripe.y);if(k==='white'||k==='black')await saveShot('reflective-torch-'+k);}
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
    await page.evaluate(()=>window.previewHarness.setEffectFlashlightPreview(false));assert.deepEqual((await capture('front')).bytes,effect.bytes,'normal lighting restored after torch');
    assert.equal(await page.evaluate(()=>document.querySelector('#p').classList.contains('preview-effect-flashlight')),false);
    // Repeat the spot/ordinary shader variants: no stale effect uniforms.
    await page.evaluate(()=>window.previewHarness.setEffectFlashlightPreview(true));assert.deepEqual((await capture('front')).bytes,center.bytes,'camera-centred torch restored');
    await page.evaluate(()=>window.previewHarness.setEffectFlashlightPreview(false));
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
}finally{await browser?.close();await server.close();}
