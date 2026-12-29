/** Independent synthetic anti-examples. Diagnostic-only; no real source files. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {inspectOfflineSourceLocalLines,nativeChord} from './screen-source-local-line-proof.mts';
const W=1536,H=1024;
function fixture(id:string){const cv=createCanvas(W,H),cx=cv.getContext('2d');cx.fillStyle='#11111b';cx.fillRect(0,0,W,H);cx.fillStyle='#5c97a5';cx.fillRect(104,100,1328,824);cx.fillStyle='#43565c';cx.fillRect(104,650,1328,274);cx.fillStyle='#110909';for(let j=0;j<20;j++)cx.fillRect(215+j*56,170,5,460);
 if(id==='chord-wire'){cx.fillStyle='#37535b';cx.fillRect(360,190,2,350);}
 if(id==='red-wire'){cx.fillStyle='#e8253d';cx.fillRect(360,190,2,350);}
 if(id==='tiny-accent'){cx.fillStyle='#f0da39';cx.fillRect(360,190,4,4);}
 if(id==='nearby-separate'){cx.fillStyle='#48626a';cx.fillRect(220,670,300,220);}
 if(id==='subpixel-pair'){cx.fillStyle='#efe6b7';cx.fillRect(100,100,1320,500);cx.fillStyle='#5c97a5';cx.fillRect(101,650,420,210);cx.fillStyle='#110909';cx.fillRect(700,650,420,210);for(let x=213;x<1400;x+=60){cx.fillStyle='#5c97a5';cx.fillRect(x,170,2,350);cx.fillStyle='#110909';cx.fillRect(x+2,170,2,350);}}
 return id==='jpeg'?cv.toBuffer('image/jpeg',85):cv.toBuffer('image/png');}
for(const id of ['blend-stripes','chord-wire','red-wire','tiny-accent','nearby-separate','jpeg','subpixel-pair'])test(`source-local lines preserve unresolved and independently colored geometry: ${id}`,async t=>{
 const src=fixture(id),before=Buffer.from(src),result=await inspectOfflineSourceLocalLines(id,src,'#191919','plastisol');
 t.diagnostic(JSON.stringify(result));assert.deepEqual(src,before);assert.ok(!result.verification?.accepted);assert.ok(!result.query?.some(q=>q.reason==='proved'));
 assert.ok(result.prior);if(id==='blend-stripes'||id==='red-wire')assert.ok(result.query?.some(q=>q.candidate==='#110909'&&q.reason==='native-exact-rgb'));
});
test('oversize source rejected without rendering',async()=>assert.equal((await inspectOfflineSourceLocalLines('limit',Buffer.alloc(20*1024*1024+1),'#191919','plastisol')).reason,'source-byte-budget'));

test('fixed linear-light source mixture independently reproduces rounded synthetic channels',()=>{
 const a=[17,63,109],b=[215,141,32],t=.27;
 const linear=(v:number)=>v<=10.31475?v/3294.6:((v+14.025)/269.025)**2.4;
 const encode=(v:number)=>Math.round(v<=.0031308?v*3294.6:269.025*v**(1/2.4)-14.025);
 const q=a.map((v,i)=>encode((1-t)*linear(v)+t*linear(b[i]))),f=nativeChord(q,a,b);
 assert.ok(f&&f.err<=1);assert.ok(Math.abs(f.t-t)<.01);
 assert.ok(!nativeChord([255,0,255],a,b)||nativeChord([255,0,255],a,b)!.err>3);
});
