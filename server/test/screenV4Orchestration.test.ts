import {test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseScreenRgbaV4Experimental} from '../../shared/screenAnalysisV4Experimental';
import {blindOptions} from './screenV2BlindCorpus';
const pigment=[[204,83,49],[27,78,188]];
function density(side:number,block:number){const d=new Uint8ClampedArray(side*side*4),levels=[255,225,199,171,141,100];for(let y=0;y<side;y++)for(let x=0;x<side;x++){const a=levels[(Math.floor(x/block)+2*Math.floor(y/block))%6],c=pigment[x<side/2?0:1];d.set([...c.map(v=>Math.round(v*(.15+.85*a/255))),a],4*(y*side+x));}return d;}
test('V4 keeps exact protected spots and white/base semantics',()=>{
 const d=new Uint8ClampedArray(32*32*4);for(let y=0;y<32;y++)for(let x=0;x<32;x++)d.set(x<16?[255,255,255,255]:[190,40,30,255],4*(y*32+x));const o={...blindOptions,fabricHex:'#191919'};const a=diagnoseScreenRgbaV4Experimental(d,32,32,o);assert.equal(a.analysis.inks.length,2);assert.equal(a.analysis.inks[0].role,'underbase');assert.equal(a.analysis.inks[0].whiteArtwork?.sourceHex,'#ffffff');assert.equal(a.decision,'baseline');
});
test('V4 can positively certify the V3 density direction on independently replayed input',()=>{
 for(const block of [4,8]){const data=density(256,block),before=data.slice(),a=diagnoseScreenRgbaV4Experimental(data,256,256,{...blindOptions,fabricHex:'#ffffff'});assert.deepEqual(data,before);assert.equal(a.decision,'density-certified',JSON.stringify({d:a.decision,trials:a.trials}));assert.equal(a.analysis.inks.length,2);assert.equal(a.analysis.formCountsUnconfirmed,undefined);}
});
test('V4 does not certify a two-ink density model that drops a coherent low-opacity third color',()=>{
 const data=density(256,4);for(let y=23;y<113;y++)for(let x=25;x<33;x++)data.set([26,230,30,15],4*(y*256+x));const a=diagnoseScreenRgbaV4Experimental(data,256,256,{...blindOptions,fabricHex:'#ffffff'});assert.notEqual(a.decision,'density-certified');
});
test('Invalid input fails closed without scanning an invalid buffer',()=>{const d=diagnoseScreenRgbaV4Experimental(null as unknown as Uint8Array,100,100,blindOptions);assert.equal(d.analysis.status,'manual');assert.ok(d.analysis.reviewCodes?.includes('invalid'));});
test('Native supplemental wire cannot be silently ignored by a confirmed low-resolution estimate',async()=>{
 const {createV4RegisteredPrimary}=await import('../../shared/screenV4HighRes');const width=256,height=192,hi=new Uint8ClampedArray(width*height*4);const fill=(x0:number,y0:number,w:number,h:number,c:number[])=>{for(let y=y0;y<y0+h;y++)for(let x=x0;x<x0+w;x++)hi.set(c,4*(y*width+x));};fill(20,20,90,120,[45,62,146,255]);fill(115,75,90,7,[20,21,23,255]);fill(115,78,4,1,[218,38,34,255]);const sample={data:hi,width,height,name:'native'},p=createV4RegisteredPrimary(sample,64)!;const a=diagnoseScreenRgbaV4Experimental(p.data,p.width,p.height,blindOptions,{comparisonSamples:[sample]});assert.ok(a.analysis.inks.some(x=>x.sourceHex==='#da2622')||a.analysis.formCountsUnconfirmed);assert.notEqual(a.analysis.inks.length===2&&a.analysis.status==='ok',true);
});
test('Registered wrapper accepts genuine native images smaller than 512 without manufactured upsampling',async()=>{const {diagnoseScreenRgbaV4Registered}=await import('../../shared/screenAnalysisV4Experimental');const data=new Uint8ClampedArray(16*16*4);for(let i=0;i<16*16;i++)data.set([200,40,30,255],i*4);const a=diagnoseScreenRgbaV4Registered({data,width:16,height:16,name:'native'},blindOptions);assert.equal(a.analysis.inks.length,1);assert.ok(!a.analysis.reviewCodes?.includes('invalid'));});
test('Raw V4 alpha-family can reconcile a coarser partial V3 decomposition with complete per-pixel proof',()=>{
 const data=new Uint8ClampedArray(256*256*4),colors=[[204,83,49],[27,78,188],[47,178,65]],levels=[255,225,199,171,141,100];for(let y=0;y<256;y++)for(let x=0;x<256;x++){const a=levels[(Math.floor(x/8)+2*Math.floor(y/8))%6],c=colors[Math.floor(x*3/256)],t=1-.67*(1-a/255);data.set([...c.map(v=>Math.round(t*v)),a],4*(y*256+x));}const a=diagnoseScreenRgbaV4Experimental(data,256,256,{...blindOptions,fabricHex:'#ffffff'});assert.equal(a.decision,'density-certified',JSON.stringify({d:a.decision,trials:a.trials.map(t=>[t.method,t.sourceRgb,t.accepted])}));assert.equal(a.analysis.inks.length,3);assert.ok(!a.analysis.formCountsUnconfirmed);
});
test('Raw family can correct an unconfirmed lower-than-true reference count without capping to earlier estimate',()=>{
 const data=new Uint8ClampedArray(256*256*4),colors=[[204,83,49],[27,78,188]],levels=[255,225,199,171,141,100];for(let y=0;y<256;y++)for(let x=0;x<256;x++){const a=levels[(Math.floor(x/2)+2*Math.floor(y/2))%6],c=colors[Math.floor(x*2/256)],t=1-.56*(1-a/255);data.set([...c.map(v=>Math.round(t*v)),a],4*(y*256+x));}const a=diagnoseScreenRgbaV4Experimental(data,256,256,{...blindOptions,fabricHex:'#ffffff'});assert.equal(a.analysis.inks.length,2);assert.ok(!a.analysis.formCountsUnconfirmed);assert.equal(a.decision,'density-certified');
});
test('Limited pilot keeps positively certified density and the exact previous fallback for ordinary unsupported work',async()=>{
 const {diagnoseScreenRgbaV4LeanExperimental}=await import('../../shared/screenAnalysisV4Experimental');const data=density(256,4),o={...blindOptions,fabricHex:'#ffffff'};const a=diagnoseScreenRgbaV4Experimental(data,256,256,o),b=diagnoseScreenRgbaV4LeanExperimental(data,256,256,o);assert.deepEqual(a.analysis,b.analysis);
 const ordinary=new Uint8ClampedArray(128*128*4);for(let y=0;y<128;y++)for(let x=0;x<128;x++)ordinary.set([Math.round(140+x*.3),40,30,255],4*(y*128+x));const c=diagnoseScreenRgbaV4LeanExperimental(ordinary,128,128,o);assert.ok(c.analysis.inks.length);if(c.decision==='baseline')assert.deepEqual(c.baseline,c.analysis);
});
