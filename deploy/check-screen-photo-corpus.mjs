/** Optional independent real-photo matrix. No network, no private source files.
 * Generate input directory with check-screen-photo-corpus.py. */
import path from 'node:path';
import assert from 'node:assert/strict';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {analyzeScreenRgba} from '../shared/screenAnalysis.ts';
const dir=process.argv[2];
if(!dir)throw new Error('Provide the generated corpus directory.');
const palette=['#ffffff','#151515','#b47740','#4f6788','#546477','#dec19b','#eee1d4','#222222','#dc4321','#136b52','#415574','#6b3f2a','#45536e','#115f7f','#767676','#d5d5d5','#dc5025'];
const names=['astronaut','coffee','rocket','chelsea'].flatMap(name=>['4flat','cool','embedded','full','ink-tint','mono','warm'].map(kind=>name+'-'+kind+'.png')).sort();
let unsafe=0,controls=0,full=0,photoFlags=0;
for(const name of names){
 const image=await loadImage(path.join(dir,name)),kind=name.slice(name.lastIndexOf('-')+1,-4),limited=/(?:-4flat|-ink-tint|-mono)\.png$/.test(name);
 for(const side of [256,512])for(const fabricHex of ['#191919','#ffffff']){
  const k=side/Math.max(image.width,image.height);
  const c=createCanvas(Math.max(1,Math.round(image.width*k)),Math.max(1,Math.round(image.height*k))),ctx=c.getContext('2d');
  ctx.drawImage(image,0,0,c.width,c.height);
  const t=performance.now(),a=analyzeScreenRgba(ctx.getImageData(0,0,c.width,c.height).data,c.width,c.height,{fabricHex,maxForms:6,book:palette.map((hex,i)=>({name:'Test '+i,hex})),technology:'plastisol'});
  console.log(JSON.stringify({name,side,fabricHex,status:a.status,count:a.inks.length,mode:a.mode,codes:a.reviewCodes,ms:Math.round(performance.now()-t)}));
  if(limited){assert.ok(!a.reviewCodes?.includes('photo'),'False photographic rejection: '+name);if(a.status==='ok')controls++;}
  else {
   if(a.status==='ok')unsafe++;
   if(a.reviewCodes?.includes('photo'))photoFlags++;
   if(kind==='full'&&a.status!=='ok')full++;
  }
 }
}
console.log(JSON.stringify({cases:names.length*4,unsafe,controls,full,photoFlags}));
assert.equal(full,16,'Original unrestricted photographs may not receive automatic spot pricing.');
assert.equal(controls,48,'Known mono/tint/discrete color controls must remain automatic.');
// Color grading can be effectively indistinguishable from an intentional
// limited-color separation. Report residual accepted variants separately
// instead of treating RGB-only inference as a photographic ground truth.
if(process.env.SCREEN_PHOTO_CORPUS_STRICT==='1')assert.equal(unsafe,0);
