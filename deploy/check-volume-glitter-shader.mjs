/** Real WebGL shader smoke test (requires Playwright alongside the checkout).
 * All artwork is a synthetic procedural two-color wrap; no user data. */
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const cwd=fileURLToPath(new URL('../',import.meta.url)),req=createRequire(import.meta.url);
const {build}=req('esbuild'),{chromium}=req(process.env.SCREEN_PREVIEW_PLAYWRIGHT||'playwright');
const result=await build({stdin:{contents:`import * as THREE from 'three';
import {VolumeGlitterMaterial} from './web/src/volumeGlitter';
window.checkGlitter=(size=300)=>{
const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setSize(size,size);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.LinearToneMapping;renderer.toneMappingExposure=.73;
const errors=[];renderer.debug.onShaderError=(gl,p,v,f)=>errors.push([gl.getProgramInfoLog(p),gl.getShaderInfoLog(v),gl.getShaderInfoLog(f)].join('\\n'));
const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(36,1,.1,1000);camera.position.set(0,0,122);camera.lookAt(0,0,0);
const textureCanvas=document.createElement('canvas');textureCanvas.width=128;textureCanvas.height=128;const ctx=textureCanvas.getContext('2d');ctx.fillStyle='#d9ad39';ctx.fillRect(0,0,128,128);ctx.fillStyle='#10205e';ctx.fillRect(0,35,128,55);const texture=new THREE.CanvasTexture(textureCanvas);texture.colorSpace=THREE.SRGBColorSpace;
const mat=new THREE.MeshPhysicalMaterial({color:'#fff',map:texture,roughness:.48});const cyl=new THREE.Mesh(new THREE.CylinderGeometry(23,23,56,96,1,true),mat);scene.add(cyl);
const l1=new THREE.DirectionalLight('#fff4ea',1.8),l2=new THREE.DirectionalLight('#e8f0ff',.6),ambient=new THREE.HemisphereLight('#fff','#bfc2ca',.65);l1.position.set(50,65,112);l2.position.set(-80,10,75);scene.add(l1,l2,ambient);
const capture=()=>{renderer.render(scene,camera);const p=new Uint8Array(size*size*4);const gl=renderer.getContext();gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,p);return p;};
const diff=(a,b)=>{let n=0,dark=0,strong=0,strongDark=0,brightDark=0,navy=0,sum=0,max=0;for(let i=0;i<a.length;i+=4){if(a[i+3]===0||b[i+3]===0)continue;const d=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));const isNavy=a[i]<80&&a[i+2]>a[i]+12;if(isNavy)navy++;if(d>2){n++;sum+=d;max=Math.max(max,d);if(d>25)strong++;if(isNavy){dark++;if(d>25)strongDark++;if(d>80)brightDark++;}}}return {n,dark,strong,strongDark,brightDark,navy,max,mean:n?sum/n:0};};
const base=capture(),c=new VolumeGlitterMaterial(mat);c.setColor('#d9ad39');const gold=capture(),repeat=capture();
l1.intensity=0;l2.intensity=0;const lightsOff=capture();c.dispose();const offBase=capture();l1.intensity=1.8;l2.intensity=.6;const restored=capture();
const deltaMask=(a,b,threshold=10)=>{const mask=new Uint8Array(a.length/4);for(let i=0;i<a.length;i+=4){mask[i/4]=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>threshold?1:0;}return mask;};
l1.position.set(-75,25,100);l2.position.set(90,20,60);const sideBase=capture(),c2=new VolumeGlitterMaterial(mat);c2.setColor('#d9ad39');const sideGlitter=capture();c2.dispose();
const frontMask=deltaMask(base,gold),sideMask=deltaMask(sideBase,sideGlitter);let changed=0;for(let i=0;i<frontMask.length;i++)if(frontMask[i]!==sideMask[i])changed++;
const frontBright=deltaMask(base,gold,80),sideBright=deltaMask(sideBase,sideGlitter,80);let brightChanged=0;for(let i=0;i<frontBright.length;i++)if(frontBright[i]!==sideBright[i])brightChanged++;
const stats={glitter:diff(base,gold),repeat:diff(gold,repeat),lightsOff:diff(lightsOff,offBase),restore:diff(base,restored),rotatedLampGlittersChanged:changed,rotatedBrightGlittersChanged:brightChanged,errors};
mat.dispose();texture.dispose();cyl.geometry.dispose();renderer.dispose();return stats;};`,resolveDir:cwd,loader:'ts'},bundle:true,format:'iife',write:false,platform:'browser'});
const browser=await chromium.launch({executablePath:process.env.SCREEN_PREVIEW_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  const page=await browser.newPage(),errors=[];page.on('pageerror',err=>errors.push(err.message));
  await page.setContent('<html><body></body></html>');await page.addScriptTag({content:result.outputFiles[0].text});
  const stats=await page.evaluate(()=>window.checkGlitter());
  const mobile=await page.evaluate(()=>window.checkGlitter(160));
  assert.deepEqual(errors,[]);assert.deepEqual(stats.errors,[]);
  assert.ok(stats.glitter.n>20,'the coating must visibly catch studio light');
  assert.ok(stats.glitter.strongDark>500&&stats.glitter.brightDark>100,'distinct bright glints remain visible over printed navy artwork');
  assert.ok(stats.glitter.brightDark/stats.glitter.navy<.15,'isolated glints do not bleach the navy print');
  assert.ok(stats.rotatedBrightGlittersChanged>100,'intense highlights themselves change as lamps rotate');
  assert.ok(stats.rotatedLampGlittersChanged>20,'different lamp direction changes which fixed flakes glint');
  assert.equal(stats.repeat.n,0,'at rest the flakes do not animate');
  assert.equal(stats.lightsOff.n,0,'without directional light the gloss does not emit');
  assert.equal(stats.restore.n,0,'restoring the ordinary material reproduces its original render');
  assert.deepEqual(mobile.errors,[]);
  assert.ok(mobile.glitter.strongDark>100&&mobile.glitter.brightDark>20&&mobile.rotatedBrightGlittersChanged>20,'small preview retains distinct light-dependent sparkle');
  assert.ok(mobile.glitter.brightDark/mobile.glitter.navy<.15,'small preview does not bleach art');
  assert.equal(mobile.repeat.n,0);assert.equal(mobile.restore.n,0);
  console.log('PASS volume glitter WebGL shader:',JSON.stringify({desktop:stats,mobile}));
} finally {await browser.close();}
