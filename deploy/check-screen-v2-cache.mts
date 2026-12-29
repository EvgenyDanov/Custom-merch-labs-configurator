/** Offline warm/cold worker benchmark on local authorized fixtures. No production data. */
import assert from 'node:assert/strict';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import fs from 'node:fs';
import path from 'node:path';
import {analyzeScreenRgbaV2} from '../shared/screenAnalysisV2';
import type {ScreenAnalysisOptions} from '../shared/screenAnalysis';
import {ScreenProxyInference} from '../server/lib/screenProxyInference';
const dir=process.argv[2];if(!dir)throw Error('Provide local fixture directory');
const book=[];for(const r of [0,64,128,192,255])for(const g of [0,64,128,192,255])for(const b of [0,64,128,192,255]){const hex='#'+[r,g,b].map(n=>n.toString(16).padStart(2,'0')).join('');book.push({name:hex,hex});}
const opts:ScreenAnalysisOptions={maxForms:6,book,fabricHex:'#ffffff',technology:'plastisol'};
const variants:ScreenAnalysisOptions[]=[opts,{...opts,fabricHex:'#191919'},{...opts,fabricHex:'#405a80'},{...opts,maxForms:8},opts,{...opts,fabricHex:'#191919'}];
const quantile=(a:number[],q:number)=>[...a].sort((a,b)=>a-b)[Math.ceil(a.length*q)-1];
const all:{cold:number;memo:number;type:string}[]=[];
for(const name of fs.readdirSync(dir).filter(x=>/\.(png|jpe?g)$/i.test(x)).sort()){
  const image=await loadImage(path.join(dir,name)),k=512/Math.max(image.width,image.height),canvas=createCanvas(Math.max(1,Math.round(image.width*k)),Math.max(1,Math.round(image.height*k))),ctx=canvas.getContext('2d');
  ctx.drawImage(image,0,0,canvas.width,canvas.height);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data,cache=new ScreenProxyInference();
  for(let i=0;i<variants.length;i++){
    const o=variants[i],t=performance.now(),a=analyzeScreenRgbaV2(data,canvas.width,canvas.height,o),cold=performance.now()-t;
    const start=performance.now(),b=cache.analyze(data,canvas.width,canvas.height,o),memo=performance.now()-start;
    assert.deepEqual(b,a,name);
    const row={name,type:i===0?'cold':i<4?'changed-option':'identical',cold:Math.round(cold*10)/10,memo:Math.round(memo*10)/10};all.push(row);console.log(JSON.stringify(row));
  }
}
for(const type of ['cold','changed-option','identical']){const rows=all.filter(r=>r.type===type);if(rows.length)console.error(JSON.stringify({type,n:rows.length,coldP50:quantile(rows.map(r=>r.cold),.5),coldP95:quantile(rows.map(r=>r.cold),.95),memoP50:quantile(rows.map(r=>r.memo),.5),memoP95:quantile(rows.map(r=>r.memo),.95)}));}
