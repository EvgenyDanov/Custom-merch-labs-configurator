import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {analyzeScreenRgbaV2,diagnoseScreenRgbaV2,type V2InferenceMemo,type V2RegionalStage} from '../../shared/screenAnalysisV2';
import type {V2Regions} from '../../shared/screenV2Regions';
import type {ScreenAnalysisOptions} from '../../shared/screenAnalysis';

const digest=(bytes:Uint8Array|Uint8ClampedArray|string)=>createHash('sha256').update(typeof bytes==='string'?bytes:Buffer.from(bytes)).digest('hex');
const options:ScreenAnalysisOptions={fabricHex:'#191919',technology:'plastisol',maxForms:6,book:[]};
function observedMemo(){
 let regions:V2Regions|undefined,stage:V2RegionalStage|undefined,regionBuilds=0,stageBuilds=0;
 const memo:V2InferenceMemo={regions:build=>{if(!regions){regions=build();regionBuilds++;}return regions;},regional:build=>{if(!stage){stage=build();stageBuilds++;}return stage;},density:build=>build()};
 return {memo,get regions(){return regions;},get stage(){return stage;},get regionBuilds(){return regionBuilds;},get stageBuilds(){return stageBuilds;}};
}

test('nonphoto overflow keeps a complete memoized regional stage across capacity changes',()=>{
 const w=384,h=256,d=new Uint8ClampedArray(w*h*4);
 // The many exact, broad independent fields force regional overflow but
 // have no continuously varying photographic surface.
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=4*(y*w+x),k=Math.floor(x/48)+8*Math.floor(y/48);d.set([20+k%7*32,24+Math.floor(k/7)%7*32,28+(k*13)%7*32,255],i);}
 const previous=digest(d),seen=observedMemo(),a=analyzeScreenRgbaV2(d,w,h,options,seen.memo);
 assert.ok(seen.regions?.overflow);assert.ok(!a.reviewCodes?.includes('photo'));
 assert.equal(seen.stageBuilds,1);assert.ok(seen.stage?.reconstruction);
 assert.deepEqual(a,diagnoseScreenRgbaV2(d,w,h,options,undefined,undefined,false).analysis);
 const wider={...options,maxForms:12};
 assert.deepEqual(analyzeScreenRgbaV2(d,w,h,wider,seen.memo),diagnoseScreenRgbaV2(d,w,h,wider,undefined,undefined,false).analysis);
 assert.equal(seen.stageBuilds,1);assert.equal(seen.regionBuilds,1);assert.equal(digest(d),previous);
});

// Optional public layered-separation sample raster (not included in Git).
// Set to a locally prepared source-only Firefighter sample PNG, max 768 px.
// This is an independent photo-veto regression, not a physical ink recipe.
const photo=process.env.SCREEN_PERF_PRIVATE_PHOTO;
test('overflow photo quote is byte-identical to full diagnostics and never memoizes a partial model',{skip:!photo},async()=>{
 const bytes=fs.readFileSync(photo!);assert.ok(bytes.length>0&&bytes.length<=20*1024*1024);
 const img=await loadImage(bytes);assert.ok(img.width*img.height<=4_000_000);
 const k=Math.min(1,512/Math.max(img.width,img.height)),w=Math.round(img.width*k),h=Math.round(img.height*k);
 const canvas=createCanvas(w,h),ctx=canvas.getContext('2d');ctx.imageSmoothingQuality='high';ctx.drawImage(img,0,0,w,h);
 const d=ctx.getImageData(0,0,w,h).data,previous=digest(d),seen=observedMemo();
 const result=analyzeScreenRgbaV2(d,w,h,options,seen.memo);
 assert.ok(result.reviewCodes?.includes('photo'));assert.ok(seen.regions?.overflow);assert.equal(seen.regionBuilds,1);
 assert.equal(seen.stageBuilds,0,'ordinary photo price must not cache incomplete regional proof');
 const diagnostic=diagnoseScreenRgbaV2(d,w,h,options,undefined,seen.memo,false);
 assert.equal(seen.stageBuilds,1);assert.ok(diagnostic.reconstruction&&diagnostic.regional&&seen.stage?.reconstruction);
 assert.equal(JSON.stringify(result),JSON.stringify(diagnostic.analysis));assert.equal(digest(d),previous);
});

/** Mathematical stencil equivalence regression: old per-pair rays versus
 * the deterministic packed-bit owner stencil. Test all source border
 * shapes, including one-row/column and a center-only witness. */
test('9x9 source stencil excludes its center, opposite ray masks retain the same first qualifying pair',()=>{
 let seed=8123;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)|0;return seed>>>0;};let count=0;
 for(const w of [1,2,3,7,9,13,22])for(const h of [1,2,3,7,9,14])for(let variant=0;variant<3;variant++){
  const owner=Int8Array.from({length:w*h},(_,i)=>variant===0?(i===Math.floor(w*h/2)?23:-1):variant===1?-1:rand()%26-2);
  const get=(x:number,y:number)=>x>=0&&x<w&&y>=0&&y<h?owner[y*w+x]:-1;
  const horizontal=new Uint32Array(w*h).fill(0xffffffff);
  const row=(p:number)=>{if(horizontal[p]!==0xffffffff)return horizontal[p];const x=p%w;let seen=0;for(let dx=Math.max(-4,-x);dx<=Math.min(4,w-1-x);dx++){const a=owner[p+dx];if(a>=0)seen|=1<<a;}return horizontal[p]=seen;};
  const dirs=[[1,0],[0,1],[1,1],[1,-1]],pairs:[number,number][]=[];
  for(let a=0;a<24;a++)for(let b=a+1;b<24;b++)pairs.push([a,b]);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   let old=0,newMask=0;for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++)if(dx||dy){const z=get(x+dx,y+dy);if(z>=0)old|=1<<z;}
   const p=y*w+x;for(let dy=Math.max(-4,-y);dy<=Math.min(4,h-1-y);dy++)if(dy)newMask|=row(p+dy*w);
   for(let dx=Math.max(-4,-x);dx<=Math.min(4,w-1-x);dx++)if(dx){const z=owner[p+dx];if(z>=0)newMask|=1<<z;}
   assert.equal(newMask,old);
   for(const candidates of [pairs,pairs.slice().reverse()]){
    let oldPair:[number,number]|undefined;
    outer:for(const [a,b] of candidates)for(const [dx,dy] of dirs){let pa=false,na=false,pb=false,nb=false;
     for(let step=1;step<=4;step++){const pos=get(x+dx*step,y+dy*step),neg=get(x-dx*step,y-dy*step);pa||=pos===a;na||=neg===a;pb||=pos===b;nb||=neg===b;if(pa&&nb||pb&&na){oldPair=[a,b];break outer;}}
    }
    const rays=dirs.map(([dx,dy])=>{let pos=0,neg=0;for(let step=1;step<=4;step++){const a=get(x+dx*step,y+dy*step),b=get(x-dx*step,y-dy*step);if(a>=0)pos|=1<<a;if(b>=0)neg|=1<<b;}return [pos,neg];});
    const newPair=candidates.find(([a,b])=>(newMask&(1<<a))&&(newMask&(1<<b))&&rays.some(([pos,neg])=>((pos&(1<<a))&&(neg&(1<<b)))||((pos&(1<<b))&&(neg&(1<<a)))));
    assert.deepEqual(newPair,oldPair);count++;
   }
  }
 }
 assert.equal(count,12312);
});
